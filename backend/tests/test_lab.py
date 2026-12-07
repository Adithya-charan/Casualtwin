"""Causal Experiment Laboratory: information-based experiment selection and safe execution."""

from __future__ import annotations

import warnings

import pytest

from causaltwin.experiments.lab import analyse, execute
from causaltwin.simulator import FactorySimulator

warnings.filterwarnings("ignore")


def _observed(kind: str, seed: int = 21) -> tuple[FactorySimulator, dict[str, float]]:
    sim = FactorySimulator(seed=seed)
    sim.inject_fault(kind, 100, 0.9)
    frame = sim.run(260)
    return sim, frame.tail(20).mean().to_dict()


def test_rejects_bad_input() -> None:
    _, obs = _observed("load_spike")
    with pytest.raises(ValueError):
        analyse(obs, hypotheses=("nonsense", "load_spike"))
    with pytest.raises(ValueError):
        analyse(obs, hypotheses=("load_spike",))
    with pytest.raises(ValueError):
        analyse(obs, sensors=("not_a_sensor",))


@pytest.mark.slow
def test_ambiguous_case_prefers_informative_experiment() -> None:
    _, obs = _observed("load_spike")
    a = analyse(obs, sensors=("temperature",), seed=0)
    by = {e.name: e for e in a.experiments}
    assert abs(sum(a.posterior.values()) - 1.0) < 1e-6
    temp = next(e for e in a.experiments if e.var == "temperature")
    assert temp.eig == pytest.approx(0.0, abs=1e-6)  # changing the symptom says nothing
    assert temp.recommendation == "rejected"
    best = max((e for e in a.experiments if e.safety == "safe"), key=lambda e: e.eig)
    assert best.eig > temp.eig and best.name in by


@pytest.mark.slow
def test_unsafe_experiment_cannot_run_and_run_updates_posterior() -> None:
    sim, obs = _observed("load_spike")
    a = analyse(obs, sensors=("temperature",), seed=0)
    unsafe = [e for e in a.experiments if e.recommendation == "rejected" and e.safety == "unsafe"]
    for e in unsafe:
        with pytest.raises(PermissionError):
            execute(a, sim, e.name)
    with pytest.raises(LookupError):
        execute(a, sim, "do(nothing)")
    safe = max((e for e in a.experiments if e.safety == "safe"), key=lambda e: e.eig)
    out = execute(a, sim, safe.name)
    assert out["experiment"] == safe.name
    assert abs(sum(out["posterior_after"].values()) - 1.0) < 1e-3
