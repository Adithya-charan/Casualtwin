"""Root-cause post-mortem: how much of a failure risk is each upstream cause responsible for?

We attribute the risk with an exact Shapley decomposition over candidate root causes. The value
of a coalition ``S`` is the risk reduction obtained by restoring every variable in ``S`` to its
healthy reference level (``do(X = healthy)``) in the structural model. Shapley values are
efficient (they sum to the value of fixing everything), so the shares add up to 100%.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from itertools import combinations
from math import factorial
from typing import Any

import numpy as np
from numpy.typing import NDArray

from causaltwin.discovery.data import DiscoveryData
from causaltwin.discovery.graph import CausalGraph, Edge
from causaltwin.recommender.search import causal_path
from causaltwin.scm.model import Intervention, Plan, StructuralCausalModel
from causaltwin.simulator.spec import SPEC_BY_NAME

Array = NDArray[np.float64]
#: Candidate root causes: states that no other modelled variable drives (plus bearing wear).
CAUSE_CANDIDATES = (
    "coolant_pressure", "load", "rpm", "lubricant_level", "bearing_wear", "ambient_temp",
)


def healthy_reference(data: DiscoveryData, head: int = 100) -> dict[str, float]:
    """Median of each variable over the first ``head`` steps of every episode (normal operation)."""
    heads = np.vstack([ep[:head] for ep in data.episodes])
    return {n: float(np.median(heads[:, j])) for j, n in enumerate(data.names)}


@dataclass(frozen=True)
class Blame:
    """One cause's share of the failure risk."""

    var: str
    share: float  # 0..1, shares sum to 1 over the reported causes
    observed: float
    healthy: float

    def to_dict(self) -> dict[str, Any]:
        """JSON-friendly form."""
        return {
            "var": self.var,
            "label": SPEC_BY_NAME[self.var].label,
            "share": round(self.share, 4),
            "observed": round(self.observed, 4),
            "healthy": round(self.healthy, 4),
        }


@dataclass
class PostMortem:
    """Blame breakdown for one failure (or high-risk) episode."""

    risk: float
    risk_if_all_fixed: float
    blame: list[Blame]
    chain: list[Edge] = field(default_factory=list)  # causal chain from the top cause to failure

    def to_dict(self) -> dict[str, Any]:
        """JSON-friendly form."""
        return {
            "risk": round(self.risk, 4),
            "risk_if_all_fixed": round(self.risk_if_all_fixed, 4),
            "blame": [b.to_dict() for b in self.blame],
            "chain": [e.to_dict() for e in self.chain],
        }


def attribute_failure(
    scm: StructuralCausalModel,
    history: Array,
    graph: CausalGraph,
    healthy: dict[str, float],
    candidates: tuple[str, ...] = CAUSE_CANDIDATES,
    n_samples: int = 60,
    min_share: float = 0.01,
) -> PostMortem:
    """Shapley attribution of the predicted failure risk over upstream causes."""
    cands = [
        c
        for c in candidates
        if c in scm.names and c in healthy and causal_path(graph, c) and scm.reference(history, c)
    ]
    k = len(cands)
    ref = {c: scm.reference(history, c) for c in cands}
    plans: list[Plan] = []
    for mask in range(1 << k):
        plans.append(
            tuple(
                Intervention(c, 100.0 * (healthy[c] / ref[c] - 1.0))
                for i, c in enumerate(cands)
                if mask >> i & 1
            )
        )
    risk = scm.risk(history, plans, n_samples=n_samples, seed=11)
    value = risk[0] - risk  # value[mask] = risk reduction from restoring that coalition
    shapley = np.zeros(k)
    for i in range(k):
        others = [j for j in range(k) if j != i]
        for size in range(k):
            weight = factorial(size) * factorial(k - size - 1) / factorial(k)
            for combo in combinations(others, size):
                mask = sum(1 << j for j in combo)
                shapley[i] += weight * (value[mask | (1 << i)] - value[mask])
    positive = np.clip(shapley, 0.0, None)
    total = float(positive.sum())
    blame: list[Blame] = []
    if total > 1e-9:
        for i, c in enumerate(cands):
            share = float(positive[i] / total)
            if share >= min_share:
                blame.append(Blame(c, share, ref[c], healthy[c]))
        blame.sort(key=lambda b: -b.share)
    chain = causal_path(graph, blame[0].var) if blame else []
    return PostMortem(float(risk[0]), float(risk[-1]), blame, chain)
