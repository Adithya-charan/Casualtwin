"""Hypothesis Court: parsing, verdicts on known links and the simulator experiment."""

from __future__ import annotations

from typing import Any

import pytest

from causaltwin.hypothesis.court import Hypothesis, judge, parse_text, run_experiment
from causaltwin.memory.library import build_reference
from causaltwin.recommender.robust import build_variants
from causaltwin.simulator import FactorySimulator


def test_parser(twin: Any) -> None:
    h = parse_text("Coolant pressure causes motor current within 3 steps", twin.names)
    assert h == Hypothesis("coolant_pressure", "motor_current", 3)
    assert parse_text("temperature drives failure", twin.names) == Hypothesis("temperature", "failure_prob", 5)
    assert parse_text("the machine feels odd", twin.names) is None


def test_validation(twin: Any) -> None:
    for bad in (Hypothesis("failure_prob", "temperature"), Hypothesis("rpm", "rpm"), Hypothesis("nope", "rpm"), Hypothesis("rpm", "temperature", 99)):
        with pytest.raises(ValueError):
            bad.validate(twin.names)


def test_true_link_supported_and_reverse_not(twin: Any) -> None:
    variants = build_variants(twin, max_variants=3)
    sd = build_reference(twin).sd
    good = judge(twin, Hypothesis("coolant_pressure", "motor_current"), variants, sd)
    assert good["verdict"] == "supported" and len(good["evidence"]) == 5
    reverse = judge(twin, Hypothesis("motor_current", "coolant_pressure"), variants, sd)
    assert reverse["verdict"] != "supported"


def test_experiment_sees_real_effect(twin: Any) -> None:
    sim = FactorySimulator(seed=3)
    sim.run(100)
    sd = build_reference(twin).sd
    j = list(twin.names).index("motor_current")
    out = run_experiment(sim, Hypothesis("coolant_pressure", "motor_current"), -10.0, float(sd[j]), n_rollouts=100)
    assert out["label"] == "Verified (simulator)" and out["effect_seen"] and out["conclusive"]
    healthy = run_experiment(sim, Hypothesis("coolant_pressure", "failure_prob"), -3.0, 0.1, n_rollouts=50)
    assert not healthy["conclusive"]
