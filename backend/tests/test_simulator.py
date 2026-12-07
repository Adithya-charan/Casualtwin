"""Tests for the factory simulator, its ground-truth DAG, faults and interventions."""

from __future__ import annotations

import json
from collections.abc import Callable
from pathlib import Path

import numpy as np
import pytest

from causaltwin.simulator import (
    EDGES,
    FAULT_KINDS,
    SPEC_BY_NAME,
    VARIABLE_NAMES,
    EdgeSpec,
    FactorySimulator,
    correlation_traps,
    ground_truth,
    true_causes,
)
from causaltwin.simulator.faults import Fault
from causaltwin.simulator.mechanisms import MECHANISMS
from causaltwin.simulator.spec import EVENT, HORIZON_STEPS, TARGET
from causaltwin.simulator.truth import ancestors, write_ground_truth

# ---------------------------------------------------------------------------- DAG consistency


def _traced_parents(var: str) -> set[tuple[str, int]]:
    """Which (variable, lag) pairs the equation of ``var`` actually reads."""
    seen: set[tuple[str, int]] = set()

    def g(name: str, lag: int) -> np.ndarray:
        seen.add((name, lag))
        return np.array([SPEC_BY_NAME[name].nominal])

    MECHANISMS[var](g, 0.0)
    return seen


@pytest.mark.parametrize("var", VARIABLE_NAMES)
def test_equations_use_exactly_the_declared_parents(var: str) -> None:
    declared = {(e.source, e.lag) for e in EDGES if e.target == var}
    assert _traced_parents(var) == declared


@pytest.mark.parametrize("edge", EDGES, ids=lambda e: f"{e.source}->{e.target}@{e.lag}")
def test_declared_edge_sign_matches_equation(edge: EdgeSpec) -> None:
    def make_getter(bumped: bool) -> Callable[[str, int], np.ndarray]:
        def g(name: str, lag: int) -> np.ndarray:
            value = SPEC_BY_NAME[name].nominal
            if bumped and (name, lag) == (edge.source, edge.lag):
                value = value * 1.05 + 1e-3  # a small positive nudge
            return np.array([value])

        return g

    base = np.asarray(MECHANISMS[edge.target](make_getter(False), 0.0))
    bumped = np.asarray(MECHANISMS[edge.target](make_getter(True), 0.0))
    assert np.sign(float(bumped[0] - base[0])) == edge.sign


def test_dag_has_only_lagged_edges_and_is_acyclic() -> None:
    assert all(1 <= e.lag <= 5 for e in EDGES)
    for v in VARIABLE_NAMES:
        assert v not in ancestors(v), f"cycle through {v}"


def test_ground_truth_story() -> None:
    causes = true_causes(TARGET)
    assert "coolant_pressure" in causes and "motor_current" in causes
    assert not {"temperature", "vibration", "acoustic_noise", "power_draw", "coolant_flow"} & causes
    assert correlation_traps() == {
        "temperature",
        "vibration",
        "acoustic_noise",
        "power_draw",
        "coolant_flow",
    }


def test_ground_truth_json_roundtrip(tmp_path: Path) -> None:
    path = write_ground_truth(tmp_path / "truth.json")
    loaded = json.loads(path.read_text(encoding="utf-8"))
    assert loaded == json.loads(json.dumps(ground_truth()))
    assert loaded["root_cause"] == "coolant_pressure"
    assert len(loaded["nodes"]) == len(VARIABLE_NAMES) == 14
    assert {n["name"] for n in loaded["nodes"] if n["actionable"]} == {
        "coolant_pressure",
        "coolant_flow",
        "load",
        "rpm",
        "lubricant_level",
        "temperature",
        "vibration",
    }


# ---------------------------------------------------------------------------- engine basics


def test_same_seed_is_reproducible_and_different_seed_differs() -> None:
    a = FactorySimulator(seed=3).run(200)
    b = FactorySimulator(seed=3).run(200)
    c = FactorySimulator(seed=4).run(200)
    assert a.equals(b)
    assert not a.equals(c)


def test_frame_layout_and_hidden_confounder() -> None:
    visible = FactorySimulator(seed=1).run(50)
    hidden = FactorySimulator(seed=1, hide_confounder=True).run(50)
    assert list(visible.columns) == ["t", *VARIABLE_NAMES]
    assert "ambient_temp" not in hidden.columns
    assert visible["t"].iloc[0] == 0 and len(visible) == 50
    assert set(visible[EVENT].unique()) <= {0.0, 1.0}
    assert visible[TARGET].between(0, 1).all()


def test_healthy_machine_has_low_failure_risk() -> None:
    data = FactorySimulator(seed=2).run(1500)
    assert data[TARGET].mean() < 0.02
    assert abs(data["coolant_pressure"].mean() - 4.0) < 0.15


def test_step_streams_one_frame_at_a_time() -> None:
    sim = FactorySimulator(seed=5)
    frame = sim.step()
    assert set(frame) == set(VARIABLE_NAMES)
    assert sim.t == 1 and len(sim.dataframe()) == 1


def test_measurement_noise_only_on_observed_sensors() -> None:
    sim = FactorySimulator(seed=1)
    sim.run(300)
    observed, true = sim.dataframe(), sim.true_dataframe()
    assert (observed["motor_current"] - true["motor_current"]).std() > 0.5
    np.testing.assert_allclose(observed[TARGET], true[TARGET])


# ---------------------------------------------------------------------------- faults


def test_coolant_degradation_drops_pressure_and_raises_risk() -> None:
    sim = FactorySimulator(seed=1)
    sim.inject_fault("coolant_degradation", start_t=300, severity=0.8)
    data = sim.run(600)
    before, after = data[data.t < 300], data[(data.t > 400) & (data.t < 600)]
    assert after["coolant_pressure"].mean() < before["coolant_pressure"].mean() - 0.5
    assert after["motor_current"].mean() > before["motor_current"].mean() + 4
    assert after["temperature"].mean() > before["temperature"].mean() + 5
    assert after[TARGET].mean() > 0.5 > before[TARGET].mean()
    assert sim.events_frame().iloc[0]["event"] == "fault_injected"


@pytest.mark.parametrize("kind", sorted(FAULT_KINDS))
def test_every_fault_kind_disturbs_its_variable(kind: str) -> None:
    spec = FAULT_KINDS[kind]
    start = 200
    sim = FactorySimulator(seed=7)
    sim.inject_fault(kind, start_t=start, severity=1.0)
    data = sim.run(500)
    # look shortly after the ramp has finished (and before a finite-duration fault ends)
    window = data[(data.t > start + spec.ramp_steps + 20) & (data.t < start + spec.ramp_steps + 50)]
    shift = window[spec.variable].mean() - data[data.t < start][spec.variable].mean()
    assert np.sign(shift) == np.sign(spec.magnitude)


def test_fault_validation_and_ramp() -> None:
    with pytest.raises(ValueError):
        Fault("not_a_fault", 0, 0.5)
    with pytest.raises(ValueError):
        Fault("load_spike", 0, 1.5)
    fault = Fault("load_spike", 10, 1.0)
    assert fault.offset(9) == 0.0
    assert 0 < fault.offset(10) < fault.offset(14) == FAULT_KINDS["load_spike"].magnitude
    assert fault.offset(10 + 80) == 0.0  # the spike ends


# ---------------------------------------------------------------------------- interventions


def _faulty_sim(seed: int = 1, steps: int = 420) -> FactorySimulator:
    sim = FactorySimulator(seed=seed)
    sim.inject_fault("coolant_degradation", start_t=300, severity=0.8)
    sim.run(steps)
    return sim


def _risk(sim: FactorySimulator, var: str | None = None, delta: float = 0.0) -> float:
    fork = sim.fork(seed=99, n_rollouts=200)
    if var:
        fork.apply_intervention(var, delta)
    return fork.rollout(HORIZON_STEPS).failure_probability()


def test_fixing_the_root_cause_reduces_failure_risk() -> None:
    sim = _faulty_sim()
    assert _risk(sim, "coolant_pressure", +10) < _risk(sim) - 0.2


@pytest.mark.parametrize(
    ("var", "delta"), [("temperature", -20), ("vibration", -20), ("coolant_flow", 20)]
)
def test_intervening_on_correlation_traps_changes_nothing(var: str, delta: float) -> None:
    sim = _faulty_sim()
    assert _risk(sim, var, delta) == pytest.approx(_risk(sim), abs=1e-12)


def test_effect_follows_the_declared_lag() -> None:
    """do(coolant_pressure) reaches motor_current after exactly its lag of 2 steps."""
    sim = _faulty_sim()
    plain = sim.fork(seed=5, n_rollouts=8).rollout(6).series("motor_current")
    fork = sim.fork(seed=5, n_rollouts=8)
    fork.apply_intervention("coolant_pressure", +20)
    changed = fork.rollout(6).series("motor_current")
    np.testing.assert_allclose(changed[:2], plain[:2])
    assert np.all(changed[2] < plain[2] - 0.5)


def test_non_actionable_variable_needs_force() -> None:
    sim = _faulty_sim()
    with pytest.raises(ValueError, match="not actionable"):
        sim.apply_intervention("bearing_wear", -10)
    sim.apply_intervention("bearing_wear", -10, force=True)
    with pytest.raises(KeyError):
        sim.apply_intervention("nonexistent", 5)


def test_fork_is_isolated_and_noise_is_shared() -> None:
    sim = _faulty_sim()
    t_before, state_before = sim.t, sim.current_state()
    a = sim.fork(seed=11, n_rollouts=4).rollout(20)
    b = sim.fork(seed=11, n_rollouts=4).rollout(20)
    np.testing.assert_array_equal(a.trajectory, b.trajectory)
    assert sim.t == t_before and sim.current_state() == state_before
    assert not sim.interventions
    with pytest.raises(ValueError):
        sim.fork(seed=1, n_rollouts=2).fork(seed=1)


def test_analytic_failure_probability_matches_sampled_events() -> None:
    sim = _faulty_sim()
    res = sim.fork(seed=3, n_rollouts=3000).rollout(HORIZON_STEPS)
    assert abs(res.failure_probability() - res.failure_rate()) < 0.04


def test_intervention_holds_value_relative_to_recent_state() -> None:
    sim = _faulty_sim()
    reference = float(sim.true_dataframe()["coolant_pressure"].tail(5).mean())
    fork = sim.fork(seed=1, n_rollouts=3)
    fork.apply_intervention("coolant_pressure", +10)
    series = fork.rollout(10).series("coolant_pressure")
    assert np.allclose(series, series[0])  # held constant
    assert series[0, 0] == pytest.approx(reference * 1.10, rel=1e-9)
