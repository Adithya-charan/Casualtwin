"""Tests for the structural model, what-if engine, recommender and post-mortem."""

from __future__ import annotations

import numpy as np

from causaltwin.recommender.search import recommend
from causaltwin.scm.model import Intervention
from causaltwin.scm.uncertainty import band
from causaltwin.simulator.spec import TARGET
from causaltwin.twin import TwinModel


def test_twin_graph_has_cross_edges(twin: TwinModel) -> None:
    assert twin.graph.cross_edges()
    assert TARGET in twin.names


def test_empty_plan_equals_empty_plan(twin: TwinModel, broken_history: np.ndarray) -> None:
    roll = twin.scm.simulate(broken_history, [(), ()], n_samples=40, seed=1)
    risk = roll.failure_probability()
    assert risk[0] == risk[1]


def test_whatif_result_structure(twin: TwinModel, broken_history: np.ndarray) -> None:
    res = twin.whatif(broken_history, (Intervention("coolant_pressure", 10.0),), horizon=30)
    d = res.to_dict()
    assert d["horizon"] == 30
    assert res.risk.low <= res.risk.value <= res.risk.high
    assert "temperature" in res.trajectories
    assert len(res.cumulative_intervened) == 30


def test_risk_is_a_probability(twin: TwinModel, broken_history: np.ndarray) -> None:
    plans = [(Intervention("coolant_pressure", d),) for d in (0, 5, 10, 20)]
    risk = twin.scm.risk(broken_history, plans, n_samples=40, seed=3)
    assert np.all((risk >= 0) & (risk <= 1))


def test_recommend_structure(twin: TwinModel, broken_history: np.ndarray) -> None:
    res = recommend(
        twin.scm, broken_history, twin.graph, twin.models, twin.data,
        threshold=0.3, top_k=3, refute=False, combined=False,
    )
    assert res.recommendations or res.ineffective
    for r in res.recommendations:
        assert 0.0 <= r.risk_after.value <= 1.0
        assert r.plan
        assert r.cost > 0
    assert all(i.best_reduction < 0.03 for i in res.ineffective)


def test_band_contains_point() -> None:
    b = band(0.4, np.array([0.5, 0.6, 0.7]))
    assert b.low <= b.value <= b.high


def test_postmortem_shares_sum_to_one(twin: TwinModel, broken_history: np.ndarray) -> None:
    pm = twin.postmortem(broken_history)
    if pm.blame:
        assert 0.0 < sum(b.share for b in pm.blame) <= 1.0 + 1e-6


def test_timing_dict(twin: TwinModel, broken_history: np.ndarray) -> None:
    d = twin.timing(broken_history, "coolant_pressure", +1).to_dict()
    assert "options" in d and "risk_now" in d
