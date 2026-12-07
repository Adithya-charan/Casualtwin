"""Discovered causal graph: lagged edges with strength, significance and confidence."""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass, field, replace
from typing import Any

EdgeKey = tuple[str, str, int]  # (source, target, lag): source(t - lag) -> target(t)


@dataclass(frozen=True)
class Edge:
    """A lagged causal edge ``source(t - lag) -> target(t)``.

    ``strength`` is a signed standardised effect (partial correlation); ``agreement`` the share of
    discovery methods that found the edge; ``stability`` the bootstrap frequency (None until
    computed). ``confidence`` prefers stability, as the specification defines it.
    """

    source: str
    target: str
    lag: int
    strength: float = 0.0
    p_value: float = 1.0
    methods: tuple[str, ...] = ()
    agreement: float = 0.0
    stability: float | None = None

    @property
    def key(self) -> EdgeKey:
        """Identity of the edge, independent of its scores."""
        return (self.source, self.target, self.lag)

    @property
    def is_autocorrelation(self) -> bool:
        """True for a variable's dependence on its own past."""
        return self.source == self.target

    @property
    def confidence(self) -> float:
        """Bootstrap stability when available, else method agreement."""
        return self.agreement if self.stability is None else self.stability

    def to_dict(self) -> dict[str, Any]:
        """JSON-serialisable form (used by the API)."""
        return {
            "source": self.source,
            "target": self.target,
            "lag": self.lag,
            "strength": round(self.strength, 4),
            "p_value": self.p_value,
            "methods": list(self.methods),
            "agreement": round(self.agreement, 4),
            "stability": None if self.stability is None else round(self.stability, 4),
            "confidence": round(self.confidence, 4),
            "autocorrelation": self.is_autocorrelation,
        }


@dataclass
class GraphDiff:
    """What changed between two graphs (drives live ``graph_diff`` events)."""

    added: list[Edge] = field(default_factory=list)
    removed: list[Edge] = field(default_factory=list)
    strengthened: list[tuple[Edge, Edge]] = field(default_factory=list)
    weakened: list[tuple[Edge, Edge]] = field(default_factory=list)

    @property
    def empty(self) -> bool:
        """Whether nothing changed."""
        return not (self.added or self.removed or self.strengthened or self.weakened)

    def to_dict(self) -> dict[str, Any]:
        """JSON-serialisable form."""
        return {
            "added": [e.to_dict() for e in self.added],
            "removed": [e.to_dict() for e in self.removed],
            "strengthened": [{"old": a.to_dict(), "new": b.to_dict()} for a, b in self.strengthened],
            "weakened": [{"old": a.to_dict(), "new": b.to_dict()} for a, b in self.weakened],
        }


@dataclass(frozen=True)
class CausalGraph:
    """A set of lagged edges over named variables."""

    nodes: tuple[str, ...]
    edges: tuple[Edge, ...]
    method: str = "unknown"
    tau_max: int = 5
    n_samples: int = 0

    def cross_edges(self) -> tuple[Edge, ...]:
        """Edges between different variables (autocorrelation excluded)."""
        return tuple(e for e in self.edges if not e.is_autocorrelation)

    def keys(self, include_autocorrelation: bool = False) -> set[EdgeKey]:
        """Edge identities, by default only cross-variable edges."""
        pool = self.edges if include_autocorrelation else self.cross_edges()
        return {e.key for e in pool}

    def parents(self, node: str, include_autocorrelation: bool = True) -> list[Edge]:
        """Edges into ``node``."""
        return [
            e
            for e in self.edges
            if e.target == node and (include_autocorrelation or not e.is_autocorrelation)
        ]

    def children(self, node: str) -> list[Edge]:
        """Cross-variable edges out of ``node``."""
        return [e for e in self.cross_edges() if e.source == node]

    def get(self, source: str, target: str, lag: int | None = None) -> Edge | None:
        """The strongest edge ``source -> target`` (optionally at a given lag)."""
        found = [
            e
            for e in self.edges
            if e.source == source and e.target == target and (lag is None or e.lag == lag)
        ]
        return max(found, key=lambda e: abs(e.strength), default=None)

    def with_edges(self, edges: Iterable[Edge], method: str | None = None) -> CausalGraph:
        """A copy with replaced edges (and optionally method name)."""
        return replace(self, edges=tuple(edges), method=method or self.method)

    def to_dict(self) -> dict[str, Any]:
        """JSON-serialisable form (the ``GET /graph`` payload)."""
        return {
            "method": self.method,
            "tau_max": self.tau_max,
            "n_samples": self.n_samples,
            "nodes": list(self.nodes),
            "edges": [e.to_dict() for e in self.edges],
        }


def diff_graphs(old: CausalGraph, new: CausalGraph, tolerance: float = 0.05) -> GraphDiff:
    """Edges added / removed / noticeably strengthened or weakened (cross-variable only)."""
    before = {e.key: e for e in old.cross_edges()}
    after = {e.key: e for e in new.cross_edges()}
    diff = GraphDiff()
    for key, edge in after.items():
        if key not in before:
            diff.added.append(edge)
            continue
        delta = abs(edge.strength) - abs(before[key].strength)
        if delta > tolerance:
            diff.strengthened.append((before[key], edge))
        elif delta < -tolerance:
            diff.weakened.append((before[key], edge))
    diff.removed.extend(edge for key, edge in before.items() if key not in after)
    return diff
