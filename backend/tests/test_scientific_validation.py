"""Scientific validation: correlation traps, confounding, missing data and negative cases.

These tests check *claims about causality* against mathematics and against the simulator's known
structural equations, not just that code runs.
"""

from __future__ import annotations

import numpy as np
import pandas as pd
import pytest

from causaltwin.discovery.data import DiscoveryData, clean_segments, lagged_matrix, prepare
from causaltwin.discovery.own_pc import OwnPCConfig, discover_own_pc
from causaltwin.recommender.search import recommend
from causaltwin.simulator import FactorySimulator, correlation_traps, generate_dataset
from causaltwin.simulator.spec import TARGET
from causaltwin.simulator.state import STATES, operating_state
from causaltwin.twin import TwinModel


def _partial_corr(x: pd.DataFrame, a: str, b: str, given: list[str]) -> float:
    z = np.c_[np.ones(len(x)), x[given].to_numpy()]
    ra = x[a] - z @ np.linalg.lstsq(z, x[a], rcond=None)[0]
    rb = x[b] - z @ np.linalg.lstsq(z, x[b], rcond=None)[0]
    return float(np.corrcoef(ra, rb)[0, 1])


@pytest.fixture(scope="module")
def faulty_frame() -> pd.DataFrame:
    ds = generate_dataset(12, 400, seed=3, kinds=["coolant_degradation", "load_spike"])
    return ds.data


# ------------------------------------------------------------------ correlation trap
def test_temperature_is_a_declared_trap() -> None:
    assert "temperature" in correlation_traps()


def test_trap_is_strongly_correlated_with_failure(faulty_frame: pd.DataFrame) -> None:
    assert faulty_frame["temperature"].corr(faulty_frame[TARGET]) > 0.8


def test_trap_association_vanishes_given_its_common_cause(faulty_frame: pd.DataFrame) -> None:
    """Temperature and failure share the cause motor_current (and wear): conditioning removes it."""
    g = faulty_frame.groupby("episode")
    x = pd.DataFrame(
        {
            "temp": faulty_frame["temperature"],
            "fail": faulty_frame[TARGET],
            "wear": faulty_frame["bearing_wear"],
            **{f"cur{k}": g["motor_current"].shift(k) for k in range(0, 4)},
        }
    ).dropna()
    raw = float(np.corrcoef(x["temp"], x["fail"])[0, 1])
    given = _partial_corr(x, "temp", "fail", ["wear", "cur0", "cur1", "cur2", "cur3"])
    assert raw > 0.8 and abs(given) < 0.15


def test_intervening_on_the_trap_does_not_change_failure_but_the_cause_does() -> None:
    def risk(var: str, delta: float) -> float:
        base = FactorySimulator(seed=2)
        base.inject_fault("coolant_degradation", 20, 0.9)
        base.run(120)
        sim = base.fork(7, 300)
        sim.apply_intervention(var, delta)
        return float(sim.rollout(50).failure_probability())

    none = risk("temperature", 0.0)
    assert abs(risk("temperature", -20.0) - none) < 0.03  # symptom: no effect
    assert none - risk("coolant_pressure", 20.0) > 0.2  # root cause: large effect


# ------------------------------------------------------------------ confounding
def test_adjusting_for_the_confounder_moves_the_estimate_toward_the_interventional_effect() -> None:
    """Hot ambient lowers pressure and raises current: the naive slope is biased."""
    d = generate_dataset(30, 500, seed=5, max_faults=0).data
    g = d.groupby("episode")
    x = pd.DataFrame(
        {
            "cur": d["motor_current"],
            "p2": g["coolant_pressure"].shift(2),
            "amb1": g["ambient_temp"].shift(1),
            "amb2": g["ambient_temp"].shift(2),
            "load1": g["load"].shift(1),
            "rpm1": g["rpm"].shift(1),
        }
    ).dropna()

    def slope(cols: list[str]) -> float:
        z = np.c_[np.ones(len(x)), x[cols].to_numpy()]
        return float(np.linalg.lstsq(z, x["cur"], rcond=None)[0][1])

    effects = []
    for seed in range(12):
        base = FactorySimulator(seed=seed)
        base.run(100)
        a, b = base.fork(1, 200), base.fork(1, 200)
        b.apply_intervention("coolant_pressure", -10.0)
        ra, rb = a.rollout(30), b.rollout(30)
        dp = (rb.mean_series("coolant_pressure") - ra.mean_series("coolant_pressure"))[-1]
        dc = (rb.mean_series("motor_current") - ra.mean_series("motor_current"))[-1]
        effects.append(dc / dp)
    truth = float(np.mean(effects))
    naive = slope(["p2"])
    adjusted = slope(["p2", "amb1", "amb2", "load1", "rpm1"])
    assert abs(adjusted - truth) < abs(naive - truth)


# ------------------------------------------------------------------ missing data & operating state
def test_dropout_leaves_the_physics_untouched() -> None:
    clean = FactorySimulator(seed=1).run(200)
    holey = FactorySimulator(seed=1, missing_rate=0.1).run(200)
    mask = ~holey.isna().to_numpy()
    assert (~mask).any()
    assert np.allclose(clean.to_numpy()[mask], holey.to_numpy()[mask])


def test_failure_monitor_is_never_dropped() -> None:
    frame = FactorySimulator(seed=1, missing_rate=0.3).run(300)
    assert not frame[TARGET].isna().any()


def test_missing_rate_is_validated() -> None:
    with pytest.raises(ValueError):
        FactorySimulator(seed=0, missing_rate=1.5)


def test_short_gaps_are_filled_and_long_gaps_split_the_series() -> None:
    values = np.arange(40, dtype=float).reshape(-1, 1)
    values[10:13] = np.nan  # short gap
    values[20:30] = np.nan  # long gap: only the first max_gap steps are held, the rest splits the series
    segs = clean_segments(values, max_gap=5)
    assert all(not np.isnan(s).any() for s in segs)
    assert len(segs) == 2 and len(segs[0]) == 25 and len(segs[1]) == 10


def test_discovery_data_prepares_from_frames_with_dropouts() -> None:
    sim = FactorySimulator(seed=4, missing_rate=0.05)
    sim.inject_fault("coolant_degradation", 100, 0.9)
    data = prepare(sim.run(700))
    assert data.n_samples > 400
    assert not any(np.isnan(e).any() for e in data.episodes)


def test_operating_states_follow_risk_and_failures() -> None:
    assert operating_state(0.05) == "normal"
    assert operating_state(0.3) == "degraded"
    assert operating_state(0.7) == "critical"
    assert operating_state(0.1, 1.0) == "failed"
    sim = FactorySimulator(seed=3)
    sim.inject_fault("coolant_degradation", 20, 1.0)
    sim.run(250)
    seen = set(sim.operating_states())
    assert seen <= set(STATES) and "normal" in seen and seen & {"degraded", "critical", "failed"}


# ------------------------------------------------------------------ negative tests
def test_insufficient_data_is_reported_not_guessed() -> None:
    tiny = DiscoveryData((np.random.default_rng(0).normal(size=(4, 3)),), ("a", "b", "c"))
    with pytest.raises(ValueError):
        lagged_matrix(tiny, 5)


def test_constant_sensor_gets_no_edges() -> None:
    rng = np.random.default_rng(0)
    n = 600
    x = np.zeros((n, 3))
    for t in range(1, n):
        x[t, 0] = 0.7 * x[t - 1, 0] + rng.normal()
        x[t, 1] = 0.8 * x[t - 1, 0] + rng.normal(scale=0.5)
    x[:, 2] = 5.0  # stuck sensor
    graph = discover_own_pc(DiscoveryData((x,), ("a", "b", "stuck")), OwnPCConfig(tau_max=2))
    assert not any("stuck" in (e.source, e.target) for e in graph.edges)
    assert any(e.source == "a" and e.target == "b" for e in graph.edges)


def test_independent_noise_yields_no_cross_edges() -> None:
    rng = np.random.default_rng(1)
    data = DiscoveryData((rng.normal(size=(800, 4)),), ("a", "b", "c", "d"))
    graph = discover_own_pc(data, OwnPCConfig(tau_max=2))
    assert len([e for e in graph.edges if not e.autocorrelation]) <= 1


def test_unknown_fault_and_invalid_intervention_are_rejected() -> None:
    sim = FactorySimulator(seed=0)
    with pytest.raises(ValueError):
        sim.inject_fault("magic", 10, 0.5)
    with pytest.raises((LookupError, ValueError)):
        sim.apply_intervention("failure_prob", 10.0)  # not actionable


def test_recommender_says_when_no_safe_fix_meets_the_threshold(twin: TwinModel, broken_history: np.ndarray) -> None:
    res = recommend(
        twin.scm, broken_history, twin.graph, twin.models, twin.data,
        threshold=1e-6, top_k=3, refute=False, combined=False,
    )
    assert res.verdict == "no_safe_intervention"
    assert "No safe intervention" in res.message
    assert res.to_dict()["verdict"] == "no_safe_intervention"


def test_recommendations_never_marked_feasible_when_unsafe(twin: TwinModel, broken_history: np.ndarray) -> None:
    res = recommend(twin.scm, broken_history, twin.graph, twin.models, twin.data, threshold=0.3, refute=False, combined=False)
    assert res.verdict in {"feasible", "human_review_required", "no_safe_intervention", "no_action_needed"}
    if res.verdict == "feasible":
        assert any(r.safe and r.meets_threshold for r in res.recommendations)
