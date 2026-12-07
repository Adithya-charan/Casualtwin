"""Tests for dataset generation and the LightGBM + SHAP baseline."""

from __future__ import annotations

import numpy as np
import pandas as pd
import pytest

from causaltwin.baseline import (
    BaselineModel,
    build_supervised,
    recommend,
    sensor_features,
    train_baseline,
)
from causaltwin.simulator import ACTIONABLE, SPEC_BY_NAME, generate_dataset, random_fault_plans
from causaltwin.simulator.scenarios import HISTORICAL_FAULT_MIX
from causaltwin.simulator.spec import EVENT, TARGET


def test_random_fault_plans_respect_weights_and_bounds() -> None:
    rng = np.random.default_rng(0)
    plans = [
        p
        for _ in range(200)
        for p in random_fault_plans(
            rng, 1000, max_faults=2, kind_weights={"load_spike": 1.0, "lubricant_leak": 0.0}
        )
    ]
    assert plans
    assert {p.kind for p in plans} == {"load_spike"}
    assert all(100 <= p.start_t < 750 and 0.4 <= p.severity <= 1.0 for p in plans)


def test_historical_mix_has_rare_coolant_faults() -> None:
    assert HISTORICAL_FAULT_MIX["coolant_degradation"] < 0.15
    assert sum(HISTORICAL_FAULT_MIX.values()) == pytest.approx(1.0)


def test_generate_dataset_shape_and_determinism() -> None:
    a = generate_dataset(3, 200, seed=5)
    b = generate_dataset(3, 200, seed=5)
    assert a.data.equals(b.data)
    assert set(a.data["episode"]) == {0, 1, 2}
    assert len(a.data) == 600
    assert (a.data.groupby("episode")["t"].min() == 0).all()
    assert set(a.plans) == {0, 1, 2}


def test_build_supervised_labels_the_next_horizon_window() -> None:
    n, horizon = 20, 5
    events = np.zeros(n)
    events[10] = 1.0
    frame = pd.DataFrame(
        {"episode": 0, "t": np.arange(n), "temperature": np.arange(n, dtype=float)}
    )
    frame[TARGET] = 0.1
    frame[EVENT] = events
    x, y, ep = build_supervised(frame, horizon)
    assert len(x) == len(y) == n - horizon
    assert list(x.columns) == ["temperature"]
    # row t is positive iff an event falls in (t, t + horizon]  ->  t = 5..9
    assert list(np.flatnonzero(y.to_numpy())) == [5, 6, 7, 8, 9]
    assert (ep == 0).all()


def test_sensor_features_exclude_outcomes() -> None:
    feats = sensor_features(["episode", "t", "temperature", TARGET, EVENT, "vibration"])
    assert feats == ["temperature", "vibration"]


@pytest.fixture(scope="module")
def small_baseline() -> tuple[BaselineModel, pd.DataFrame]:
    data = generate_dataset(10, 700, seed=3, kind_weights=HISTORICAL_FAULT_MIX).data
    return train_baseline(data, seed=0), data


def test_train_baseline_reports_sane_metrics(
    small_baseline: tuple[BaselineModel, pd.DataFrame],
) -> None:
    model, data = small_baseline
    assert set(model.features) == set(sensor_features(list(data.columns)))
    assert 0.0 < model.metrics["positive_rate"] < 0.5
    assert model.metrics["auc"] > 0.6 or np.isnan(model.metrics["auc"])
    assert model.metrics["n_test_rows"] > 0
    assert set(model.healthy_reference) == set(model.features)


def test_shap_importance_and_recommendation(
    small_baseline: tuple[BaselineModel, pd.DataFrame],
) -> None:
    model, data = small_baseline
    background = data[model.features]
    importance = model.global_importance(background)
    assert list(importance.values) == sorted(importance.values, reverse=True)
    assert (importance >= 0).all()

    rec = recommend(model, data.iloc[-1], background, max_delta_pct=20.0)
    assert rec.variable in ACTIONABLE
    assert abs(rec.delta_pct) <= 20.0
    assert rec.top_feature == rec.importance[0][0]
    assert set(rec.local_shap) == set(model.features)
    assert SPEC_BY_NAME[rec.variable].label in rec.rationale
