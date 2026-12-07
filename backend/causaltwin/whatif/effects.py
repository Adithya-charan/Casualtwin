"""Direct / indirect effect report for a what-if plan.

Magnitudes come from the structural model's simulation (intervened minus baseline under shared
noise); the *routes* come from the learned causal graph. A variable is ``direct`` when the
intervened variable has a learned edge into it and no longer route exists, ``indirect`` when it is
reached only through mediators, and ``mixed`` when both exist. No per-route attribution is
claimed: when several routes converge the total effect is reported once (no double counting).
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

import numpy as np
from numpy.typing import NDArray

from causaltwin.discovery.graph import CausalGraph, Edge
from causaltwin.scm.model import Plan, Rollout

Array = NDArray[np.float64]
MAX_HOPS = 4
MAX_PATHS = 3
MIN_CONFIDENCE = 0.5


@dataclass
class CausalRoute:
    """One directed route through the learned graph with its total lag."""

    variables: list[str]
    lags: list[int]

    @property
    def delay(self) -> int:
        """Total propagation delay in steps along the route."""
        return int(sum(self.lags))

    @property
    def hops(self) -> int:
        """Number of edges."""
        return len(self.lags)


@dataclass
class VariableEffect:
    """Effect of the plan on one variable."""

    var: str
    total_effect: float  # mean(intervened) - mean(baseline) at the end of the horizon
    low: float  # 10th percentile over noise samples
    high: float  # 90th percentile
    peak_effect: float
    time_to_effect: int | None  # first step at which |effect| reaches 25 % of its peak
    kind: str  # direct | indirect | mixed | unconnected
    routes: list[CausalRoute] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        """JSON-friendly form."""
        return {
            "var": self.var,
            "total_effect": round(self.total_effect, 5),
            "low": round(self.low, 5),
            "high": round(self.high, 5),
            "peak_effect": round(self.peak_effect, 5),
            "time_to_effect": self.time_to_effect,
            "kind": self.kind,
            "routes": [
                {"path": r.variables, "lags": r.lags, "delay": r.delay, "hops": r.hops}
                for r in self.routes
            ],
        }


def _best_edges(graph: CausalGraph) -> dict[tuple[str, str], Edge]:
    best: dict[tuple[str, str], Edge] = {}
    for e in graph.cross_edges():
        if e.source == e.target or e.confidence < MIN_CONFIDENCE:
            continue
        k = (e.source, e.target)
        if k not in best or e.confidence > best[k].confidence:
            best[k] = e
    return best


def routes_from(graph: CausalGraph, source: str, max_hops: int = MAX_HOPS) -> dict[str, list[CausalRoute]]:
    """All simple directed routes (<= ``max_hops``) from ``source``, grouped by endpoint."""
    best = _best_edges(graph)
    nxt: dict[str, list[Edge]] = {}
    for (s, _t), e in best.items():
        nxt.setdefault(s, []).append(e)
    out: dict[str, list[CausalRoute]] = {}

    def walk(path: list[str], lags: list[int]) -> None:
        if len(lags) >= max_hops:
            return
        for e in nxt.get(path[-1], []):
            if e.target in path:
                continue
            p, lg = [*path, e.target], [*lags, e.lag]
            out.setdefault(e.target, []).append(CausalRoute(p, lg))
            walk(p, lg)

    walk([source], [])
    for v in out:
        out[v].sort(key=lambda r: (r.hops, r.delay))
    return out


def effect_report(roll: Rollout, plan: Plan, graph: CausalGraph, plan_index: int = 1) -> list[VariableEffect]:
    """Per-variable effects of plan ``plan_index`` relative to plan 0 (no action)."""
    if not plan:
        return []
    treated = {iv.var for iv in plan}
    reach: dict[str, list[CausalRoute]] = {}
    for var in treated:
        for end, rs in routes_from(graph, var).items():
            reach.setdefault(end, []).extend(rs)
    effects: list[VariableEffect] = []
    for var in roll.names:
        if var in treated:
            continue
        series = roll.series(var)  # (horizon, plans, samples)
        diff = series[:, plan_index, :] - series[:, 0, :]
        mean = diff.mean(axis=1)
        end_effect = float(mean[-1])
        lo, hi = (float(x) for x in np.quantile(diff[-1], [0.1, 0.9]))
        peak_i = int(np.argmax(np.abs(mean)))
        peak = float(mean[peak_i])
        first: int | None = None
        if abs(peak) > 0:
            hit = np.nonzero(np.abs(mean) >= 0.25 * abs(peak))[0]
            first = int(hit[0]) + 1 if len(hit) else None
        rs = sorted(reach.get(var, []), key=lambda r: (r.hops, r.delay))
        if not rs:
            kind = "unconnected"
        elif all(r.hops == 1 for r in rs):
            kind = "direct"
        elif any(r.hops == 1 for r in rs):
            kind = "mixed"
        else:
            kind = "indirect"
        effects.append(VariableEffect(var, end_effect, lo, hi, peak, first, kind, rs[:MAX_PATHS]))
    effects.sort(key=lambda e: -abs(e.peak_effect))
    return effects
