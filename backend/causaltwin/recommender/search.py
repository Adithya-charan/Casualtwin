"""Minimal-intervention search: the cheapest change (or pair of changes) that brings risk down.

The search is a batched sweep of the structural causal model over the +/-1..20% grid of every
actionable variable (and, for combined fixes, pairs of coarser changes). The objective is

    minimise  cost(plan)    subject to   P(failure | do(plan)) < threshold   and the plan is safe

and every variable whose best achievable improvement is negligible is reported as *ineffective*
("changing Z produces negligible improvement"). The few plans that survive are then enriched with
bootstrap confidence intervals, side effects, the causal path and refutation tests.
"""

from __future__ import annotations

from collections import deque
from dataclasses import dataclass, field
from itertools import combinations
from typing import Any

import numpy as np
from numpy.typing import NDArray

from causaltwin.discovery.data import DiscoveryData
from causaltwin.discovery.graph import CausalGraph, Edge
from causaltwin.recommender.constraints import SideEffect, side_effects, unsafe_plans
from causaltwin.scm.model import Intervention, Plan, StructuralCausalModel
from causaltwin.scm.uncertainty import Band, Refutation, band, refute_effect, risk_matrix
from causaltwin.simulator.spec import ACTIONABLE, HORIZON_STEPS, SPEC_BY_NAME, TARGET

Array = NDArray[np.float64]
GRID: tuple[int, ...] = tuple(d for d in range(-20, 21) if d != 0)
#: A fix that lowers risk by less than this (absolute probability) is "ineffective".
NEGLIGIBLE = 0.03
#: Edges below this bootstrap stability make a recommendation low-confidence.
MIN_EDGE_STABILITY = 0.6


def plan_cost(plan: Plan) -> float:
    """Operator cost of a plan: per-variable cost per percent times the size of the change."""
    return sum(SPEC_BY_NAME[iv.var].cost_per_pct * abs(iv.delta_pct) for iv in plan)


def describe(plan: Plan) -> str:
    """Short human-readable label, e.g. ``coolant_pressure +7% & load -3%``."""
    return " & ".join(f"{iv.var} {round(iv.delta_pct, 1):+g}%" for iv in plan) or "no action"


@dataclass
class Recommendation:
    """One ranked recommendation with everything the dashboard and explainer need."""

    rec_id: str
    plan: Plan
    cost: float
    risk_before: float
    risk_after: Band
    reduction: Band
    meets_threshold: bool
    kind: str  # "single" | "combined"
    safe: bool
    side_effects: list[SideEffect]
    causal_path: list[Edge]
    refutations: list[Refutation] = field(default_factory=list)
    confidence: float = 0.0
    low_confidence: list[str] = field(default_factory=list)
    #: Safety Guardian report (set by :func:`causaltwin.safety.review_result`); ``None`` = not reviewed.
    safety: Any = None
    #: False when the guardian rejected the plan or asked for human review: never offer it as an action.
    executable: bool = True

    @property
    def refutation_status(self) -> str:
        """``passed`` / ``failed`` / ``not_run``."""
        if not self.refutations:
            return "not_run"
        return "passed" if all(r.passed for r in self.refutations) else "failed"

    def to_dict(self) -> dict[str, Any]:
        """JSON-friendly form (used by the API and the facts builder)."""
        return {
            "rec_id": self.rec_id,
            "label": describe(self.plan),
            "actions": [
                {"var": iv.var, "delta_pct": iv.delta_pct, "delay": iv.delay} for iv in self.plan
            ],
            "kind": self.kind,
            "cost": round(self.cost, 3),
            "risk_before": round(self.risk_before, 4),
            "risk_after": self.risk_after.to_dict(),
            "reduction": self.reduction.to_dict(),
            "meets_threshold": self.meets_threshold,
            "safe": self.safe,
            "side_effects": [s.to_dict() for s in self.side_effects[:5]],
            "causal_path": [e.to_dict() for e in self.causal_path],
            "refutations": [r.to_dict() for r in self.refutations],
            "refutation_status": self.refutation_status,
            "confidence": round(self.confidence, 3),
            "low_confidence": self.low_confidence,
            "executable": self.executable,
            "safety": self.safety.to_dict() if self.safety is not None else None,
        }


@dataclass(frozen=True)
class Ineffective:
    """A lever whose best achievable improvement within the grid is negligible."""

    var: str
    best_delta_pct: float
    best_reduction: float
    risk_after: float

    def to_dict(self) -> dict[str, Any]:
        """JSON-friendly form."""
        return {
            "var": self.var,
            "label": SPEC_BY_NAME[self.var].label,
            "best_delta_pct": self.best_delta_pct,
            "best_reduction": round(self.best_reduction, 4),
            "risk_after": round(self.risk_after, 4),
        }


@dataclass
class RecommendResult:
    """Output of :func:`recommend`."""

    risk_now: Band
    threshold: float
    recommendations: list[Recommendation]
    ineffective: list[Ineffective]
    n_evaluated: int
    horizon: int = HORIZON_STEPS
    limits: dict[str, Any] | None = None  # safety limits the guardian applied

    @property
    def verdict(self) -> str:
        """``no_action_needed`` | ``feasible`` | ``human_review_required`` | ``no_safe_intervention``.

        ``feasible``: an executable (guardian-approved, in-range) plan brings the predicted risk
        below the threshold. ``human_review_required``: a plan meets the threshold but the evidence
        is too thin to approve automatically. ``no_safe_intervention``: nothing safe meets it
        (partial mitigations may still be listed).
        """
        if self.risk_now.value < self.threshold:
            return "no_action_needed"
        meets = [r for r in self.recommendations if r.meets_threshold and r.safe]
        if any(r.executable for r in meets):
            return "feasible"
        if any(r.safety is not None and r.safety.decision.value == "HUMAN_REVIEW" for r in meets):
            return "human_review_required"
        return "no_safe_intervention"

    @property
    def message(self) -> str:
        """Plain-language statement of :attr:`verdict`."""
        v = self.verdict
        if v == "no_safe_intervention":
            return "No safe intervention satisfies the requested failure-risk threshold."
        if v == "human_review_required":
            return "A candidate meets the threshold but cannot be approved automatically: human review is required."
        if v == "no_action_needed":
            return "Predicted failure risk is already below the threshold."
        return "A safe intervention meets the requested failure-risk threshold."

    def to_dict(self) -> dict[str, Any]:
        """JSON-friendly form."""
        return {
            "verdict": self.verdict,
            "message": self.message,
            "risk_now": self.risk_now.to_dict(),
            "threshold": self.threshold,
            "horizon": self.horizon,
            "n_evaluated": self.n_evaluated,
            "safety_limits": self.limits,
            "recommendations": [r.to_dict() for r in self.recommendations],
            "ineffective": [i.to_dict() for i in self.ineffective],
        }


# ----------------------------------------------------------------------------------- helpers
def causal_path(graph: CausalGraph, source: str, target: str = TARGET) -> list[Edge]:
    """Shortest directed path ``source -> ... -> target`` in the learned graph (hop count).

    Among parallel lagged edges between the same pair of variables the most confident one is used.
    Returns ``[]`` when the graph has no such path.
    """
    best: dict[tuple[str, str], Edge] = {}
    for e in graph.cross_edges():
        if e.source == e.target:
            continue
        k = (e.source, e.target)
        if k not in best or (e.confidence, abs(e.strength)) > (
            best[k].confidence,
            abs(best[k].strength),
        ):
            best[k] = e
    out_edges: dict[str, list[Edge]] = {}
    for e in best.values():
        out_edges.setdefault(e.source, []).append(e)
    queue: deque[str] = deque([source])
    came_from: dict[str, Edge | None] = {source: None}
    while queue:
        node = queue.popleft()
        if node == target:
            break
        for e in sorted(out_edges.get(node, []), key=lambda x: -x.confidence):
            if e.target not in came_from:
                came_from[e.target] = e
                queue.append(e.target)
    if target not in came_from:
        return []
    path: list[Edge] = []
    node = target
    while came_from[node] is not None:
        edge = came_from[node]
        assert edge is not None
        path.append(edge)
        node = edge.source
    return path[::-1]


def _grid_plans(var: str, deltas: tuple[int, ...]) -> list[Plan]:
    return [(Intervention(var, float(d)),) for d in deltas]


def _pair_plans(a: str, b: str, deltas: tuple[int, ...]) -> list[Plan]:
    return [
        (Intervention(a, float(da)), Intervention(b, float(db)))
        for da in deltas
        for db in deltas
    ]


def _cheapest_feasible(
    plans: list[Plan], risk: Array, unsafe: Array, threshold: float
) -> int | None:
    """Index of the cheapest safe plan below the threshold (ties: lower risk)."""
    best: tuple[float, float, int] | None = None
    for i, plan in enumerate(plans):
        if unsafe[i] or risk[i] >= threshold:
            continue
        key = (plan_cost(plan), float(risk[i]), i)
        if best is None or key < best:
            best = key
    return None if best is None else best[2]


def _confidence(path: list[Edge], refutations: list[Refutation], band_: Band, risk_before: float) -> tuple[float, list[str]]:
    """Combine edge stability, refutation outcomes and CI width into a 0..1 score + flags."""
    flags: list[str] = []
    stab = min((e.confidence for e in path), default=0.0)
    if not path:
        flags.append("no causal path from the intervention to failure risk in the learned graph")
    elif stab < MIN_EDGE_STABILITY:
        weakest = min(path, key=lambda e: e.confidence)
        flags.append(
            f"weakest causal link {weakest.source} -> {weakest.target} has stability "
            f"{round(100 * stab)}% (below {round(100 * MIN_EDGE_STABILITY)}%)"
        )
    passed = [r.passed for r in refutations]
    for r in refutations:
        if not r.passed:
            flags.append(f"refutation '{r.name}' failed")
    refute_score = (sum(passed) / len(passed)) if passed else 0.5
    width = band_.high - band_.low
    ci_score = float(np.clip(1.0 - width / max(risk_before, 0.2), 0.0, 1.0))
    score = 0.4 * min(1.0, stab) + 0.35 * refute_score + 0.25 * ci_score
    return float(score), flags


# ------------------------------------------------------------------------------------- search
def recommend(
    scm: StructuralCausalModel,
    history: Array,
    graph: CausalGraph,
    models: list[StructuralCausalModel] | None = None,
    data: DiscoveryData | None = None,
    threshold: float = 0.3,
    top_k: int = 3,
    actionable: tuple[str, ...] = ACTIONABLE,
    deltas: tuple[int, ...] = GRID,
    combined: bool = True,
    refute: bool = True,
    n_samples: int = 40,
    observed_risk: float | None = None,
) -> RecommendResult:
    """Search for the smallest interventions that bring P(failure) below ``threshold``.

    ``models`` are bootstrap refits (for confidence intervals); ``data`` is needed for the
    refutation tests. Either may be omitted to skip the corresponding output.

    ``observed_risk`` is the monitored failure probability right now. If the model predicts a
    lower risk than the monitor reports, the gap is treated as model error and every plan must
    clear the threshold *by that margin* (and the recommendation is flagged low-confidence).
    """
    acts = [v for v in actionable if v in scm.names]
    singles: list[Plan] = [p for v in acts for p in _grid_plans(v, deltas)]
    plans: list[Plan] = [(), *singles]
    roll = scm.simulate(history, plans, n_samples=n_samples, seed=1)
    risk = roll.failure_probability()
    unsafe = unsafe_plans(roll)
    base = float(risk[0])
    n_eval = len(plans)
    gap = max(0.0, observed_risk - base) if observed_risk is not None else 0.0
    limit = threshold - gap  # plans must have predicted risk below this

    # -- single-variable sweep: effectiveness and cheapest feasible change per variable
    ineffective: list[Ineffective] = []
    best_reduction: dict[str, float] = {}
    candidates: list[tuple[Plan, float]] = []
    for v in acts:
        idx = [i for i, p in enumerate(plans) if p and p[0].var == v]
        red = base - risk[idx]
        j = int(np.argmax(red))
        best_reduction[v] = float(red[j])
        if red[j] < NEGLIGIBLE:
            ineffective.append(
                Ineffective(v, plans[idx[j]][0].delta_pct, float(red[j]), float(risk[idx[j]]))
            )
            continue
        sub_plans = [plans[i] for i in idx]
        pick = _cheapest_feasible(sub_plans, risk[idx], unsafe[idx].astype(float), limit)
        if pick is None:
            # cannot reach the threshold alone: keep the best *safe* mitigation
            ok = [k for k, i in enumerate(idx) if not unsafe[i]]
            if ok:
                pick = min(ok, key=lambda k: risk[idx[k]])
        if pick is not None:
            candidates.append((sub_plans[pick], float(risk[idx[pick]])))

    # -- combined fixes: cheaper multi-variable alternatives among the effective levers
    effective = sorted((v for v in acts if best_reduction[v] >= NEGLIGIBLE), key=lambda v: -best_reduction[v])[:3]
    if combined and len(effective) >= 2:
        pair_deltas = tuple(d for d in deltas if d % 2 == 0)
        pair_plans: list[Plan] = []
        for a, b in combinations(effective, 2):
            pair_plans.extend(_pair_plans(a, b, pair_deltas))
        proll = scm.simulate(history, [(), *pair_plans], n_samples=n_samples, seed=1)
        prisk = proll.failure_probability()[1:]
        punsafe = unsafe_plans(proll)[1:]
        n_eval += len(pair_plans)
        feasible_singles = [c for c in candidates if c[1] < limit]
        best_single_cost = min((plan_cost(p) for p, _ in feasible_singles), default=np.inf)
        for a, b in combinations(effective, 2):
            idx = [i for i, p in enumerate(pair_plans) if {p[0].var, p[1].var} == {a, b}]
            sub = [pair_plans[i] for i in idx]
            pick = _cheapest_feasible(sub, prisk[idx], punsafe[idx].astype(float), limit)
            if pick is not None and plan_cost(sub[pick]) <= 0.9 * best_single_cost:
                candidates.append((sub[pick], float(prisk[idx[pick]])))

    feasible = sorted((c for c in candidates if c[1] < limit), key=lambda c: (plan_cost(c[0]), c[1]))
    partial = sorted((c for c in candidates if c[1] >= limit), key=lambda c: c[1])
    chosen = (feasible + partial)[:top_k]

    # -- enrich the survivors
    mods = models or []
    recs: list[Recommendation] = []
    for rank, (plan, _r_after) in enumerate(chosen, start=1):
        detail = scm.simulate(history, [(), plan], n_samples=100, seed=2)
        effects = side_effects(detail, 1)
        point_after = float(detail.failure_probability()[1])
        point_before = float(detail.failure_probability()[0])
        if mods:
            matrix = risk_matrix(mods, history, [(), plan], n_samples=40, seed=3)
            after_band = band(point_after, matrix[:, 1])
            red_band = band(point_before - point_after, matrix[:, 0] - matrix[:, 1])
        else:
            after_band = Band(point_after, point_after, point_after)
            red_band = Band(point_before - point_after, point_before - point_after, point_before - point_after)
        # the causal path of the most impactful treated variable
        path = max((causal_path(graph, iv.var) for iv in plan), key=len, default=[])
        refs: list[Refutation] = []
        if refute and data is not None:
            refs = refute_effect(data, graph, history, plan, scm.config, seed=rank)
        conf, flags = _confidence(path, refs, after_band, point_before)
        if gap > 0.15:
            flags.append(
                f"the model predicts {round(100 * base)}% failure risk but the monitor reports "
                f"{round(100 * (observed_risk or 0.0))}%; targets were tightened by "
                f"{round(100 * gap)} points"
            )
            conf *= 0.6
        recs.append(
            Recommendation(
                rec_id=f"rec-{rank}",
                plan=plan,
                cost=plan_cost(plan),
                risk_before=point_before,
                risk_after=after_band,
                reduction=red_band,
                meets_threshold=point_after < limit,
                kind="combined" if len(plan) > 1 else "single",
                safe=not bool(unsafe_plans(detail)[1]),
                side_effects=effects,
                causal_path=path,
                refutations=refs,
                confidence=conf,
                low_confidence=flags,
            )
        )
    risk_now = (
        band(base, risk_matrix(mods, history, [()], n_samples=40, seed=3)[:, 0]) if mods else Band(base, base, base)
    )
    ineffective.sort(key=lambda i: i.best_reduction)
    return RecommendResult(risk_now, threshold, recs, ineffective, n_eval)
