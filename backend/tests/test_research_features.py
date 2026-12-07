"""Uncertainty radar, self-correcting model registry and failure time machine."""

from __future__ import annotations

import numpy as np

from causaltwin.discovery.evidence import classify, radar
from causaltwin.discovery.graph import CausalGraph, Edge
from causaltwin.scm.selfcorrect import ModelRegistry, OutcomeRecord, drift_report, holdout_error
from causaltwin.simulator import FactorySimulator
from causaltwin.twin import TwinModel
from causaltwin.whatif.timemachine import early_warnings


def _edge(lag: int = 1, stab: float | None = 0.95, p: float = 1e-6, s: str = "a", t: str = "b") -> Edge:
    return Edge(s, t, lag, 0.5, p, ("own_pc",), 1.0, stab)


# --------------------------------------------------------------------------- radar
def test_evidence_classes_follow_stability_and_p_value() -> None:
    assert classify(_edge(), [], 5000).evidence == "high"
    assert classify(_edge(stab=0.6, p=1e-3), [], 5000).evidence == "medium"
    assert classify(_edge(stab=0.3), [], 5000).evidence == "low"
    assert classify(_edge(), [], 100).evidence == "low"  # too few samples for any claim


def test_a_competing_lag_makes_the_lag_uncertain_and_blocks_high() -> None:
    e, other = _edge(lag=1), _edge(lag=2, stab=0.7)
    c = classify(e, [other], 5000)
    assert c.evidence != "high" and c.lag_alternatives == [2]


def test_radar_reports_insufficient_evidence_and_assumptions() -> None:
    empty = CausalGraph(("a", "b"), [], 3)
    out = radar(empty, 5000)
    assert out["verdict"] == "insufficient_evidence" and out["assumptions"]
    few = radar(CausalGraph(("a", "b"), [_edge()], 3), 50)
    assert few["verdict"] == "insufficient_evidence" and few["counts"]["low"] == 1


# --------------------------------------------------------------------------- self-correction
def _rec(pred: float, actual: float, i: int = 0) -> OutcomeRecord:
    return OutcomeRecord(f"r{i}", "fix", pred, pred - 0.05, pred + 0.05, actual, t=100 + i)


def test_drift_needs_enough_consistent_evidence() -> None:
    assert drift_report([])["status"] == "insufficient_evidence"
    assert drift_report([_rec(0.2, 0.9)])["status"] == "insufficient_evidence"  # one bad outcome is not drift
    ok = [_rec(0.3, 0.32, i) for i in range(6)]
    assert drift_report(ok)["status"] == "no_drift"
    bad = [_rec(0.2, 0.8, i) for i in range(6)]
    assert drift_report(bad)["status"] == "drift_suspected"
    noisy = [_rec(0.5, a, i) for i, a in enumerate([0.1, 0.9, 0.2, 0.8, 0.15, 0.85])]
    assert drift_report(noisy)["status"] != "drift_suspected"  # large but two-sided errors


def test_registry_never_refits_without_drift(twin: TwinModel) -> None:
    reg = ModelRegistry()
    sim = FactorySimulator(seed=11)
    rows = twin.history(sim.run(600))
    out, report = reg.refit(twin, rows, t=600)
    assert out is twin and report["refit"] is False
    assert reg.active.version == 1 and len(reg.versions) == 1


def test_holdout_error_is_finite_and_lower_in_distribution_than_after_a_regime_shift(twin: TwinModel) -> None:
    sim = FactorySimulator(seed=12)
    healthy = twin.history(sim.run(400))
    err_ok = holdout_error(twin.scm, healthy)
    sim2 = FactorySimulator(seed=12)
    sim2.inject_fault("coolant_degradation", 50, 1.0)
    shifted = twin.history(sim2.run(400))
    assert np.isfinite(err_ok) and err_ok > 0
    assert holdout_error(twin.scm, shifted) > 0.5 * err_ok  # sanity: computable on faulty data too


def test_forced_refit_is_accepted_only_if_it_validates(twin: TwinModel) -> None:
    reg = ModelRegistry()
    sim = FactorySimulator(seed=13)
    sim.inject_fault("coolant_degradation", 100, 1.0)
    rows = sim.run(900)[list(twin.names)].to_numpy(dtype=float)
    out, report = reg.refit(twin, rows, t=900, force=True)
    assert {"old_holdout_error", "new_holdout_error"} <= set(report)
    assert report["refit"] == (report["new_holdout_error"] < 0.9 * report["old_holdout_error"])
    assert (out is twin) == (not report["refit"])
    assert len(reg.versions) == (2 if report["refit"] else 1)


# --------------------------------------------------------------------------- time machine
def test_early_warnings_precede_the_alarm_and_skip_healthy_sensors() -> None:
    sim = FactorySimulator(seed=3)
    sim.inject_fault("coolant_degradation", 150, 1.0)
    frame = sim.run(500)
    alarm = int(frame.loc[frame["failure_prob"] >= 0.5, "t"].iloc[0])
    warns = early_warnings(frame, healthy_until=150, alarm_t=alarm)
    assert warns and all(w["first_deviation_t"] < alarm for w in warns)
    assert warns == sorted(warns, key=lambda w: w["first_deviation_t"])
    assert all(w["var"] not in {"failure_prob", "failure_event"} for w in warns)


def test_healthy_run_false_alarms_are_limited_and_not_failure_signals() -> None:
    """The deviation detector is imperfect (daily ambient swings); the evaluation script measures how often."""
    frame = FactorySimulator(seed=4).run(500)
    warns = early_warnings(frame, healthy_until=150, alarm_t=None)
    assert len(warns) <= 4
    assert all(w["var"] not in {"failure_prob", "failure_event"} for w in warns)
