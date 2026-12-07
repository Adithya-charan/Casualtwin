"""Direct/indirect effect report and assumptions on what-if results."""

from __future__ import annotations

import numpy as np

from causaltwin.scm.model import Intervention
from causaltwin.twin import TwinModel
from causaltwin.whatif.effects import routes_from


def test_whatif_reports_effects_with_routes_and_assumptions(twin: TwinModel, broken_history: np.ndarray) -> None:
    res = twin.whatif(broken_history, (Intervention("coolant_pressure", 15.0),), horizon=40)
    d = res.to_dict()
    assert d["prediction_type"] == "interventional" and d["assumptions"]
    by = {e["var"]: e for e in d["effects"]}
    assert "motor_current" in by and "failure_prob" in by
    assert by["motor_current"]["total_effect"] < 0  # more pressure, less overload current
    assert by["failure_prob"]["total_effect"] < 0
    assert by["failure_prob"]["kind"] in {"indirect", "mixed"}
    assert by["failure_prob"]["routes"] and by["failure_prob"]["routes"][0]["delay"] >= 2
    assert by["motor_current"]["low"] <= by["motor_current"]["total_effect"] <= by["motor_current"]["high"] + 1e-9


def test_trap_intervention_has_negligible_failure_effect(twin: TwinModel, broken_history: np.ndarray) -> None:
    res = twin.whatif(broken_history, (Intervention("temperature", -15.0),), horizon=40)
    by = {e.var: e for e in res.effects}
    assert abs(by["failure_prob"].total_effect) < 0.05


def test_routes_are_acyclic_and_lag_sums(twin: TwinModel) -> None:
    for end, routes in routes_from(twin.graph, "coolant_pressure").items():
        for r in routes:
            assert r.variables[-1] == end and len(set(r.variables)) == len(r.variables)
            assert r.delay == sum(r.lags)
