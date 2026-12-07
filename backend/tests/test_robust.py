"""Robust-across-graphs recommendations."""

from __future__ import annotations

from dataclasses import replace
from typing import Any

import pytest

from causaltwin.evaluation.recommend_eval import make_alarming_machine
from causaltwin.recommender.robust import build_variants, robust_recommend
from causaltwin.simulator import FactorySimulator


@pytest.fixture(scope="module")
def uncertain_twin(twin: Any) -> Any:
    """The shared twin with every cross edge marked 60% stable (the test twin is not bootstrapped)."""
    edges = [e if e.is_autocorrelation else replace(e, stability=0.6) for e in twin.graph.edges]
    return replace(twin, graph=twin.graph.with_edges(edges))


@pytest.fixture(scope="module")
def variants(uncertain_twin: Any) -> list[Any]:
    return build_variants(uncertain_twin, max_variants=4)


def test_variants_start_with_primary_and_differ(uncertain_twin: Any, variants: list[Any]) -> None:
    assert variants[0].name == "primary" and variants[0].scm is uncertain_twin.scm
    assert len(variants) >= 2
    assert len({v.name for v in variants}) == len(variants)


def test_robust_plan_clears_threshold_in_all_variants(twin: Any, variants: list[Any]) -> None:
    sim = make_alarming_machine(11, "coolant_degradation", 0.8)
    assert sim is not None
    hist = twin.history(sim.dataframe())
    std = twin.recommend(hist, 0.3, 1, refute=False)
    plan = std.recommendations[0].plan if std.recommendations else None
    out = robust_recommend(twin, hist, variants, 0.3, standard_plan=plan)
    assert out["label"] == "Predicted (model)" and out["n_variants"] == len(variants)
    r = out["robust"]
    if r is not None and not out["no_plan_robust_everywhere"]:
        assert r["meets_threshold_in_all"] and r["robustness"] == 1.0
    if out["standard"] is not None:
        assert 0.0 <= out["standard"]["robustness"] <= 1.0


def test_healthy_machine_gets_no_robust_change(twin: Any) -> None:
    sim = FactorySimulator(seed=11)
    sim.run(120)
    out = robust_recommend(twin, twin.history(sim.dataframe()), build_variants(twin), 0.9)
    assert out["no_action_needed"] and out["robust"] is None and not out["no_plan_robust_everywhere"]
