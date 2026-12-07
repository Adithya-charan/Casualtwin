"""Safety Guardian: decisions, executability, alternatives, limits validation."""

from __future__ import annotations

import numpy as np
import pytest

from causaltwin.safety import SafetyLimits, review_recommendation, throughput
from causaltwin.scm.model import Intervention
from causaltwin.twin import TwinModel


def test_throughput_is_speed_times_load() -> None:
    assert throughput(1500.0, 1.0) == pytest.approx(1.0)
    assert throughput(1350.0, 1.0) == pytest.approx(0.9)


def test_limits_reject_unknown_keys_and_roundtrip() -> None:
    with pytest.raises(ValueError):
        SafetyLimits.from_dict({"min_throughput": 0.9, "warp_speed": 1})
    assert SafetyLimits.from_dict({"min_throughput": 0.8}).to_dict()["min_throughput"] == 0.8


def test_every_recommendation_carries_a_guardian_report(twin: TwinModel, broken_history: np.ndarray) -> None:
    res = twin.recommend(broken_history, threshold=0.3, top_k=3, refute=False, combined=False)
    assert res.recommendations
    for r in res.recommendations:
        assert r.safety is not None
        assert r.safety.decision.value in {"APPROVED", "WARNING", "REJECTED", "HUMAN_REVIEW"}
        assert r.executable == (r.safety.decision.value in {"APPROVED", "WARNING"})
        d = r.to_dict()
        assert d["safety"]["decision"] == r.safety.decision.value and "executable" in d


def test_throughput_floor_rejects_a_slowdown_and_it_is_not_executable(twin: TwinModel, broken_history: np.ndarray) -> None:
    risky = (Intervention("load", -20.0),)
    res = twin.recommend(broken_history, threshold=0.3, top_k=4, refute=False, combined=False, guard=False)
    rec = next((r for r in res.recommendations if r.plan and r.plan[0].var == "load"), None)
    if rec is None:  # make a recommendation object for the plan under test
        rec = res.recommendations[0]
        rec.plan = risky
    strict = review_recommendation(twin.scm, broken_history, rec, 0.3, SafetyLimits(min_throughput=0.95))
    assert strict.decision.value == "REJECTED"
    assert "throughput" in strict.violated
    lax = review_recommendation(twin.scm, broken_history, rec, 0.3, SafetyLimits(min_throughput=0.5, max_action_pct=100, max_cost=1000, max_side_effect_pct=1000, min_confidence=0.0))
    assert lax.decision.value != "REJECTED"


def test_rejected_candidates_are_never_executable_and_alternatives_point_to_executable_ones(twin: TwinModel, broken_history: np.ndarray) -> None:
    res = twin.recommend(broken_history, threshold=0.3, top_k=3, refute=False, combined=False, limits=SafetyLimits(min_throughput=0.97, max_vibration=0.5))
    by_id = {r.rec_id: r for r in res.recommendations}
    for r in res.recommendations:
        if r.safety.decision.value in {"REJECTED", "HUMAN_REVIEW"}:
            assert not r.executable
        for alt in r.safety.alternatives:
            assert by_id[alt].executable


def test_when_nothing_is_executable_the_verdict_is_not_feasible(twin: TwinModel, broken_history: np.ndarray) -> None:
    res = twin.recommend(broken_history, threshold=0.3, top_k=3, refute=False, combined=False, limits=SafetyLimits(max_temperature=1.0, max_motor_current=1.0, max_power_kw=1.0, max_vibration=0.01))
    assert res.verdict != "feasible"
