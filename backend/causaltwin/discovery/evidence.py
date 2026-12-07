"""Causal Uncertainty Radar: how much evidence stands behind each learned edge.

Every edge is classified ``high`` / ``medium`` / ``low`` from its bootstrap stability and its
conditional-independence p-value, and carries its sample size and lag uncertainty. The radar also
lists the identification assumptions that no statistic can verify (unobserved confounders,
stationarity, correct functional form), because a high-evidence edge is still only *observational*
evidence of a causal link.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from causaltwin.discovery.graph import CausalGraph, Edge

HIGH_STABILITY, HIGH_P = 0.8, 1e-3
MEDIUM_STABILITY, MEDIUM_P = 0.5, 1e-2
MIN_SAMPLES = 600

ASSUMPTIONS = (
    "Causal sufficiency: no unobserved variable drives two measured sensors at once. A hidden confounder can create an edge that is not causal.",
    "Stationarity: the mechanisms are assumed constant inside the analysed window; a fault that changes a mechanism violates this.",
    "Functional form: edge strength is a partial correlation; strongly nonlinear effects may be missed or under-stated.",
    "Lag resolution: the sampling interval limits how finely lags can be told apart.",
    "Edge direction between simultaneous effects is fixed by time order (past causes future) and by operator constraints, not learned.",
)


@dataclass
class EdgeEvidence:
    """Evidence summary for one lagged edge."""

    edge: Edge
    evidence: str  # high | medium | low
    sample_size: int
    lag_alternatives: list[int]  # other lags of the same variable pair that are also supported
    reasons: list[str]

    def to_dict(self) -> dict[str, Any]:
        """JSON-friendly form."""
        d = self.edge.to_dict()
        d.update(
            evidence=self.evidence,
            sample_size=self.sample_size,
            lag_uncertain=bool(self.lag_alternatives),
            lag_alternatives=self.lag_alternatives,
            reasons=self.reasons,
        )
        return d


def classify(edge: Edge, siblings: list[Edge], n_samples: int) -> EdgeEvidence:
    """Evidence class of ``edge`` given its same-pair siblings and the sample size."""
    reasons: list[str] = []
    conf, p = edge.confidence, edge.p_value
    if edge.stability is None:
        reasons.append("no bootstrap stability was computed (method agreement used instead)")
    if n_samples < MIN_SAMPLES:
        reasons.append(f"only {n_samples} samples; at least {MIN_SAMPLES} are needed for a reliable class")
    alts = sorted(e.lag for e in siblings if e.lag != edge.lag and e.confidence >= MEDIUM_STABILITY)
    if alts:
        reasons.append(f"the same pair is also supported at lag {', '.join(map(str, alts))}")
    if n_samples < MIN_SAMPLES:
        cls = "low"
    elif conf >= HIGH_STABILITY and p < HIGH_P and not alts:
        cls = "high"
    elif conf >= MEDIUM_STABILITY and p < MEDIUM_P:
        cls = "medium"
    else:
        cls = "low"
    if cls == "low" and conf < MEDIUM_STABILITY:
        reasons.append(f"bootstrap stability {conf:.2f} is below {MEDIUM_STABILITY}")
    if cls != "high" and p >= MEDIUM_P:
        reasons.append(f"p-value {p:.3g} is weak")
    return EdgeEvidence(edge, cls, n_samples, alts, reasons)


def radar(graph: CausalGraph, n_samples: int, truth: set[tuple[str, str, int]] | None = None) -> dict[str, Any]:
    """The full radar payload: per-edge evidence, class counts, assumptions and a verdict."""
    cross = [e for e in graph.cross_edges() if e.source != e.target]
    by_pair: dict[tuple[str, str], list[Edge]] = {}
    for e in cross:
        by_pair.setdefault((e.source, e.target), []).append(e)
    rows = [classify(e, [s for s in by_pair[(e.source, e.target)] if s is not e], n_samples) for e in cross]
    counts = {c: sum(r.evidence == c for r in rows) for c in ("high", "medium", "low")}
    out_rows = []
    for r in sorted(rows, key=lambda r: ({"high": 0, "medium": 1, "low": 2}[r.evidence], -r.edge.confidence)):
        d = r.to_dict()
        if truth is not None:  # evaluation only: never used to decide the class
            d["in_ground_truth"] = r.edge.key in truth
        out_rows.append(d)
    if not rows:
        verdict = "insufficient_evidence"
        message = "No causal relationship is supported by the data; with this sample size nothing can be claimed."
    elif n_samples < MIN_SAMPLES:
        verdict = "insufficient_evidence"
        message = f"Only {n_samples} samples are available; every edge is reported as low evidence."
    else:
        verdict = "ok"
        message = f"{counts['high']} edges with high evidence, {counts['medium']} medium, {counts['low']} low."
    return {
        "verdict": verdict,
        "message": message,
        "sample_size": n_samples,
        "counts": counts,
        "edges": out_rows,
        "assumptions": list(ASSUMPTIONS),
        "note": "Evidence classes describe statistical support for an edge, not proof of causation.",
    }
