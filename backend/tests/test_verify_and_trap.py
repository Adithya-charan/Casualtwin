"""Tests for verification, the oracle yardstick and the end-to-end correlation-trap proof."""

from __future__ import annotations

import pytest

from causaltwin.evaluation import (
    Action,
    best_fix,
    compare,
    ineffective_variables,
    oracle_sweep,
    verify,
)
from causaltwin.evaluation.correlation_trap import (
    DEMO_SEED,
    baseline_picks,
    evaluate_incident,
    format_picks,
    mix_with_coolant_share,
    train_historical_baseline,
)
from causaltwin.simulator import ACTIONABLE, FactorySimulator, correlation_traps
from causaltwin.simulator.scenarios import HISTORICAL_FAULT_MIX


def _faulty(seed: int = 1, steps: int = 380) -> FactorySimulator:
    sim = FactorySimulator(seed=seed)
    sim.inject_fault("coolant_degradation", start_t=300, severity=0.8)
    sim.run(steps)
    return sim


def test_action_cost_uses_per_variable_cost() -> None:
    assert Action("coolant_pressure", 7).cost == pytest.approx(7.0)
    assert Action("temperature", -5).cost == pytest.approx(20.0)  # 4.0 per % x 5


def test_verify_is_deterministic_and_does_not_touch_the_simulator() -> None:
    sim = _faulty()
    t, state = sim.t, sim.current_state()
    a = verify(sim, [Action("coolant_pressure", 8)], n_rollouts=100)
    b = verify(sim, [Action("coolant_pressure", 8)], n_rollouts=100)
    assert a.failure_probability == b.failure_probability
    assert sim.t == t and sim.current_state() == state


def test_compare_shares_noise_across_scenarios() -> None:
    sim = _faulty()
    out = compare(
        sim,
        {"none": [], "also none": [], "cp": [Action("coolant_pressure", 10)]},
        n_rollouts=100,
    )
    assert out["none"].failure_probability == out["also none"].failure_probability
    assert out["cp"].failure_probability < out["none"].failure_probability
    assert out["cp"].final_state["coolant_pressure"] > out["none"].final_state["coolant_pressure"]


def test_oracle_finds_the_root_cause_and_flags_the_traps() -> None:
    sim = _faulty()
    table = oracle_sweep(sim, deltas=(-20, -10, 10, 20), n_rollouts=100)
    assert len(table) == len(ACTIONABLE) * 4
    best = best_fix(table, threshold=0.5)
    assert best is not None and best["var"] == "coolant_pressure" and best["delta_pct"] > 0
    inert = set(ineffective_variables(table))
    assert {"temperature", "vibration", "coolant_flow"} <= inert
    assert "coolant_pressure" not in inert


def test_mix_with_coolant_share_normalises() -> None:
    mix = mix_with_coolant_share(0.25)
    assert mix["coolant_degradation"] == pytest.approx(0.25)
    assert sum(mix.values()) == pytest.approx(1.0)
    assert set(mix) == set(HISTORICAL_FAULT_MIX)


def test_baseline_picks_reports_the_population_statistic() -> None:
    picks = baseline_picks([1, 2], n_episodes=8, n_steps=600, workers=1)
    assert list(picks["seed"]) == [1, 2]
    assert {"top_overall", "top_actionable", "hit_trap", "picked_root_cause", "auc"} <= set(
        picks.columns
    )
    assert set(picks["top_actionable"]) <= set(ACTIONABLE)
    assert not (picks["hit_trap"] & picks["picked_root_cause"]).any()
    text = format_picks(picks)
    assert "fell for a correlation trap" in text and "found the root cause" in text


@pytest.mark.slow
def test_correlation_trap_end_to_end() -> None:
    """Simulate -> train baseline -> baseline fix vs true fix -> verify in the simulator.

    Uses the *selected* demo baseline (``DEMO_SEED``); see ``baseline_picks`` for how often a
    SHAP baseline really falls for the trap.
    """
    baseline, background = train_historical_baseline(seed=DEMO_SEED, n_episodes=30, n_steps=1000)
    assert baseline.metrics["auc"] > 0.9  # a good predictor, not a strawman
    res = evaluate_incident(baseline, background, seed=500, severity=0.8)

    none = res.outcomes["No action"]
    base = res.outcomes["SHAP baseline"]
    fix = res.outcomes["Causal (oracle) fix"]

    # The conventional model chases a symptom ...
    assert res.baseline_rec.variable in correlation_traps()
    # ... which does nothing: identical noise, identical outcome.
    assert base.failure_probability == pytest.approx(none.failure_probability, abs=1e-9)
    # The true root cause is found and the same budget prevents the failure.
    assert res.oracle_action is not None and res.oracle_action.var == "coolant_pressure"
    assert fix.failure_probability < 0.3 < none.failure_probability
    assert {"temperature", "vibration"} <= set(res.ineffective)
