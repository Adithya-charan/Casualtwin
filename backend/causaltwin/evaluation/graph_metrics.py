"""Graph-discovery metrics against the simulator's ground-truth DAG."""

from __future__ import annotations

from collections.abc import Collection, Iterable
from dataclasses import dataclass
from typing import Any

from causaltwin.discovery.graph import CausalGraph, EdgeKey
from causaltwin.simulator.spec import EDGES


def truth_keys(names: Collection[str] | None = None) -> set[EdgeKey]:
    """Ground-truth ``(source, target, lag)`` edges, restricted to ``names`` when given."""
    keep = set(names) if names is not None else None
    return {
        (e.source, e.target, e.lag)
        for e in EDGES
        if keep is None or (e.source in keep and e.target in keep)
    }


def skeleton(keys: Iterable[EdgeKey]) -> set[tuple[str, str]]:
    """Edges with the lag dropped (is there a link ``source -> target`` at all?)."""
    return {(s, t) for s, t, _ in keys}


@dataclass(frozen=True)
class GraphScore:
    """Precision / recall / F1 / structural Hamming distance of a predicted edge set."""

    precision: float
    recall: float
    f1: float
    shd: int
    tp: int
    fp: int
    fn: int

    def to_dict(self) -> dict[str, Any]:
        """JSON-serialisable form."""
        return {
            "precision": round(self.precision, 4),
            "recall": round(self.recall, 4),
            "f1": round(self.f1, 4),
            "shd": self.shd,
            "tp": self.tp,
            "fp": self.fp,
            "fn": self.fn,
        }


def score_edges(pred: Collection[Any], truth: Collection[Any]) -> GraphScore:
    """Score two edge sets. SHD counts every missing plus every extra edge."""
    pred_set, truth_set = set(pred), set(truth)
    tp = len(pred_set & truth_set)
    fp = len(pred_set - truth_set)
    fn = len(truth_set - pred_set)
    precision = tp / (tp + fp) if tp + fp else 0.0
    recall = tp / (tp + fn) if tp + fn else 0.0
    f1 = 2 * precision * recall / (precision + recall) if precision + recall else 0.0
    return GraphScore(precision, recall, f1, fp + fn, tp, fp, fn)


def score_graph(graph: CausalGraph, level: str = "lagged") -> GraphScore:
    """Score a discovered graph; ``level`` is ``lagged`` (exact lag) or ``skeleton`` (any lag)."""
    truth = truth_keys(graph.nodes)
    pred = graph.keys()
    if level == "skeleton":
        return score_edges(skeleton(pred), skeleton(truth))
    return score_edges(pred, truth)


def edge_agreement(a: CausalGraph, b: CausalGraph) -> float:
    """Jaccard agreement of two graphs' cross-variable edge sets (``own_pc`` vs PCMCI+)."""
    ka, kb = a.keys(), b.keys()
    union = ka | kb
    return len(ka & kb) / len(union) if union else 1.0
