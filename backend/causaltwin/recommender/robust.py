"""Robust-across-graphs recommendations.

The learned graph is itself uncertain: some edges appear in only a share of bootstrap resamples. A
fix that works only if every uncertain edge is real is fragile. This module refits the structural
model under *graph variants* (each uncertain edge dropped, or a borderline edge added, plus
"all uncertain edges dropped") and picks the cheapest safe plan that brings predicted risk below the
threshold under **every** variant. Its robustness score is the share of variants in which a plan
clears the threshold. All numbers are model predictions (*Predicted (model)*).
"""

from __future__ import annotations

from dataclasses import dataclass
from itertools import combinations
from typing import Any

import numpy as np
from numpy.typing import NDArray

from causaltwin.recommender.search import GRID, describe, plan_cost
from causaltwin.safety import DEFAULT_LIMITS, SafetyLimits, hard_violations
from causaltwin.scm.model import Intervention, Plan, StructuralCausalModel
from causaltwin.simulator.spec import ACTIONABLE, TARGET

Array = NDArray[np.float64]
#: Edges with stability below this are "uncertain" (dropped in a variant).
UNCERTAIN_BELOW = 0.95
#: Pruned edges at least this stable are tried as additions.
ADD_ABOVE = 0.3
MAX_VARIANTS = 10


@dataclass
class GraphVariant:
    """One plausible graph and the structural model fitted on it."""

    name: str
    description: str
    scm: StructuralCausalModel


def build_variants(twin: Any, max_variants: int = MAX_VARIANTS) -> list[GraphVariant]:
    """Refit the structural model under alternative graphs (the primary model is variant 0)."""
    from causaltwin.twin import MIN_EDGE_CONFIDENCE, prune_unstable

    fit_graph = prune_unstable(twin.graph, MIN_EDGE_CONFIDENCE)
    fitted = {e.key for e in fit_graph.edges}
    cross = [e for e in twin.graph.edges if not e.is_autocorrelation]
    out = [GraphVariant("primary", "the deployed graph", twin.scm)]
    drops = sorted((e for e in cross if e.key in fitted and e.confidence < UNCERTAIN_BELOW), key=lambda e: e.confidence)
    adds = sorted((e for e in cross if e.key not in fitted and e.confidence >= ADD_ABOVE), key=lambda e: -e.confidence)
    plans: list[tuple[str, str, list[Any]]] = []
    for e in drops:
        keep = [x for x in fit_graph.edges if x.key != e.key]
        plans.append((f"without {e.source}->{e.target} (lag {e.lag})", f"edge present in {round(100 * e.confidence)}% of resamples is removed", keep))
    for e in adds:
        plans.append((f"with {e.source}->{e.target} (lag {e.lag})", f"edge found in only {round(100 * e.confidence)}% of resamples is added", [*fit_graph.edges, e]))
    if len(drops) > 1:
        gone = {e.key for e in drops}
        plans.append(("without all uncertain edges", "every edge below 95% stability is removed", [x for x in fit_graph.edges if x.key not in gone]))
    for name, desc, edges in plans[: max(0, max_variants - 1)]:
        scm = StructuralCausalModel.fit(twin.data, fit_graph.with_edges(edges), twin.scm_config)
        out.append(GraphVariant(name, desc, scm))
    return out


def _plan_view(plan: Plan | None, risks: Array, limits: Array, threshold: float, variants: list[GraphVariant]) -> dict[str, Any] | None:
    if plan is None:
        return None
    ok = risks < limits
    return {
        "plan": [{"var": iv.var, "delta_pct": iv.delta_pct} for iv in plan],
        "label": describe(plan),
        "cost": round(plan_cost(plan), 2),
        "robustness": round(float(ok.mean()), 3),
        "worst_risk": round(float(risks.max()), 3),
        "median_risk": round(float(np.median(risks)), 3),
        "meets_threshold_in_all": bool(ok.all()),
        "risk_by_variant": [{"variant": v.name, "risk": round(float(r), 3), "meets": bool(k)} for v, r, k in zip(variants, risks, ok, strict=True)],
    }


def robust_recommend(
    twin: Any,
    history: Array,
    variants: list[GraphVariant],
    threshold: float = 0.3,
    limits: SafetyLimits = DEFAULT_LIMITS,
    standard_plan: Plan | None = None,
    n_samples: int = 40,
) -> dict[str, Any]:
    """Cheapest safe plan that clears ``threshold`` in every graph variant, plus the standard pick scored the same way."""
    acts = [v for v in ACTIONABLE if v in twin.names]
    singles: list[Plan] = [(Intervention(v, float(d)),) for v in acts for d in GRID]
    base_plans: list[Plan] = [(), *singles]
    observed = float(history[-3:, twin.names.index(TARGET)].mean()) if TARGET in twin.names else 0.0

    # pair candidates among the levers that help most on average
    first = np.stack([v.scm.risk(history, base_plans, n_samples=n_samples, seed=1) for v in variants])
    mean_red = first[:, :1].mean() - first[:, 1:].mean(axis=0)
    best_by_var: dict[str, float] = {}
    for p, r in zip(singles, mean_red, strict=True):
        best_by_var[p[0].var] = max(best_by_var.get(p[0].var, -1.0), float(r))
    top = sorted(best_by_var, key=lambda v: -best_by_var[v])[:3]
    pairs: list[Plan] = [
        (Intervention(a, float(da)), Intervention(b, float(db)))
        for a, b in combinations(top, 2) for da in GRID if da % 4 == 0 for db in GRID if db % 4 == 0
    ]
    plans = [*base_plans, *pairs]
    extra = np.stack([v.scm.risk(history, [(), *pairs], n_samples=n_samples, seed=1)[1:] for v in variants]) if pairs else np.zeros((len(variants), 0))
    risk = np.concatenate([first, extra], axis=1)  # (variants, plans)
    base = risk[:, 0]
    limit = threshold - np.maximum(0.0, observed - base)  # per-variant tightening, as in the standard search
    body = risk[:, 1:]
    plan_list = plans[1:]
    meets = np.asarray(body < limit[:, None], dtype=bool)
    feasible_all = np.asarray(meets.all(axis=0), dtype=bool).reshape(-1)
    robustness = np.asarray(meets.mean(axis=0), dtype=np.float64).reshape(-1)
    order = sorted(range(len(plan_list)), key=lambda i: (plan_cost(plan_list[i]), float(body[:, i].max())))

    def _safe(i: int) -> bool:
        plan = plan_list[i]
        if plan_cost(plan) > limits.max_cost or max(abs(iv.delta_pct) for iv in plan) > limits.max_action_pct:
            return False
        return not hard_violations(twin.scm, history, plan, limits)

    # nothing to fix: current risk already clears the target in every variant
    healthy = observed < threshold and bool((base < threshold).all())
    pick: int | None = None
    for i in [] if healthy else order:
        if feasible_all[i] and _safe(i):
            pick = i
            break
    fallback = False
    if pick is None and not healthy:  # nothing works everywhere: most robust safe plan, then cheapest
        fallback = True
        for i in sorted(range(len(plan_list)), key=lambda i: (-float(robustness[i]), plan_cost(plan_list[i]))):
            if robustness[i] > 0 and _safe(i):
                pick = i
                break
    robust_plan = plan_list[pick] if pick is not None else None
    std_risks = None
    if standard_plan is not None:
        std_risks = np.array([v.scm.risk(history, [(), standard_plan], n_samples=n_samples, seed=1)[1] for v in variants])
    view_r: dict[str, Any] | None = None
    if pick is not None:
        robust_risks = np.asarray(body[:, pick], dtype=np.float64)
        view_r = _plan_view(robust_plan, robust_risks, limit, threshold, variants)
    view_s = _plan_view(standard_plan, std_risks, limit, threshold, variants) if std_risks is not None else None
    same = bool(view_r and view_s and view_r["label"] == view_s["label"])
    if healthy:
        fallback = False
        msg = "No change needed: current failure risk is below the target in every plausible graph."
    elif view_r is None:
        msg = "No safe plan reduces risk in any plausible graph."
    elif fallback:
        msg = f"No plan works under every plausible graph; the most robust safe plan holds in {round(100 * view_r['robustness'])}% of variants."
    elif same:
        msg = "The standard recommendation is also robust: it works under every plausible graph."
    elif view_s and not view_s["meets_threshold_in_all"]:
        msg = (f"The standard pick fails in {round(100 * (1 - view_s['robustness']))}% of plausible graphs; "
               f"the robust pick ({view_r['label']}) works in all of them for cost {view_r['cost']} instead of {view_s['cost']}.")
    else:
        msg = f"Robust pick: {view_r['label']}."
    return {
        "label": "Predicted (model)",
        "mode": "robust",
        "threshold": threshold,
        "n_variants": len(variants),
        "variants": [{"name": v.name, "description": v.description, "risk_now": round(float(b), 3)} for v, b in zip(variants, base, strict=True)],
        "robust": view_r,
        "standard": view_s,
        "same_plan": same,
        "guardian_note": "The robust plan is checked against the hard operating limits, action size and cost budget. The evidence-quality review (confidence, refutation tests) is applied to standard recommendations only, so verify the plan before acting.",
        "no_plan_robust_everywhere": fallback,
        "no_action_needed": healthy,
        "message": msg,
    }
