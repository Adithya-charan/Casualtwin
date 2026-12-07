"""The latency optimisations must not change results or serve stale text."""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pandas as pd
import pytest

from causaltwin.baseline.lightgbm_shap import train_baseline
from causaltwin.explain.narrator import Narrator
from causaltwin.simulator.scenarios import generate_dataset


@pytest.fixture(scope="module")
def baseline_and_bg() -> tuple[object, pd.DataFrame]:
    ds = generate_dataset(6, 400, seed=3)
    b = train_baseline(ds.data, seed=1)
    return b, ds.data[b.features]  # type: ignore[attr-defined]


def test_global_importance_cache_matches_a_fresh_computation(baseline_and_bg: tuple[object, pd.DataFrame]) -> None:
    b, bg = baseline_and_bg
    first = b.global_importance(bg)  # type: ignore[attr-defined]
    again = b.global_importance(bg)  # type: ignore[attr-defined]  # cache hit
    pd.testing.assert_series_equal(first, again)
    again.iloc[0] = -1.0  # callers cannot corrupt the cache
    pd.testing.assert_series_equal(first, b.global_importance(bg))  # type: ignore[attr-defined]


def test_global_importance_is_recomputed_for_a_different_background(baseline_and_bg: tuple[object, pd.DataFrame]) -> None:
    b, bg = baseline_and_bg
    full = b.global_importance(bg)  # type: ignore[attr-defined]
    other = bg.iloc[:60].copy()
    got = b.global_importance(other)  # type: ignore[attr-defined]
    from causaltwin.baseline.lightgbm_shap import shap_values_matrix

    expect = pd.Series(np.abs(shap_values_matrix(b.model, other[b.features])).mean(axis=0), index=b.features)  # type: ignore[attr-defined]
    np.testing.assert_allclose(got.sort_index().to_numpy(), expect.sort_index().to_numpy())
    assert not np.allclose(got.sort_index().to_numpy(), full.sort_index().to_numpy())  # a different frame, a different answer


MODEL = Path(__file__).resolve().parents[2] / "models" / "qwen3-0.6b"
ADAPTER = Path(__file__).resolve().parents[2] / "models" / "causalexplain-lora" / "runs" / "checkpoint-40"


@pytest.mark.skipif(not (MODEL / "config.json").exists() or not ADAPTER.exists(), reason="local model files not present")
def test_loaded_model_has_the_adapter_merged_in() -> None:
    n = Narrator(MODEL, ADAPTER)
    n._load()
    names = " ".join(k for k, _ in n._model.named_parameters())
    assert "lora_" not in names  # merged, not wrapped
    assert n.device in ("cpu", "cuda")


@pytest.mark.slow
def test_narration_cache_hits_repeats_but_never_serves_changed_conditions(monkeypatch: pytest.MonkeyPatch) -> None:
    import warnings

    import causaltwin.api.service as service_mod
    from causaltwin.api.service import TwinService

    warnings.filterwarnings("ignore")
    svc = TwinService()
    svc.train()
    svc.inject_fault("coolant_degradation", 0.8)
    svc.advance(250)
    calls: list[str] = []

    def fake_narrate(facts: dict, narrator: object) -> dict:  # type: ignore[type-arg]
        calls.append("x")
        return {"text": "t", "source": "template", "model": "none", "status": "ok", "reason": "", "latency_ms": 0}

    monkeypatch.setattr(service_mod, "narrate", fake_narrate)
    svc.diagnosis(True)
    svc.diagnosis(True)
    assert len(calls) == 1  # identical conditions: served from the cache
    svc.advance(40)
    svc.diagnosis(True)
    assert len(calls) == 2  # the machine moved on: the old text must not be reused
    svc.narrator.max_new_tokens += 1
    svc.diagnosis(True)
    assert len(calls) == 3  # a different model configuration never shares an entry
