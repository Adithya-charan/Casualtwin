"""Ensemble of discovery methods: edge score = agreement across methods."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass, field

import numpy as np

from causaltwin.discovery.bootstrap import bootstrap_stability, with_stability
from causaltwin.discovery.constraints import NO_CONSTRAINTS, Constraints
from causaltwin.discovery.data import DiscoveryData
from causaltwin.discovery.graph import CausalGraph, Edge
from causaltwin.discovery.own_pc import OwnPCConfig, discover_own_pc

ALL_METHODS = ("own_pc", "pcmci_plus", "pc")


def combine(graphs: Sequence[CausalGraph], min_votes: int | None = None) -> CausalGraph:
    """Merge graphs: keep edges found by at least ``min_votes`` methods (default: majority).

    ``agreement`` is votes / number of methods; ``strength`` the mean of the methods' strengths.
    """
    if not graphs:
        raise ValueError("need at least one graph")
    n = len(graphs)
    needed = n // 2 + 1 if min_votes is None else min_votes
    pooled: dict[tuple[str, str, int], list[Edge]] = {}
    for g in graphs:
        for e in g.edges:
            pooled.setdefault(e.key, []).append(e)
    edges = []
    for (src, tgt, lag), found in pooled.items():
        autocorr = src == tgt
        if len(found) < needed and not autocorr:
            continue
        edges.append(
            Edge(
                src,
                tgt,
                lag,
                strength=float(np.mean([e.strength for e in found])),
                p_value=float(max(e.p_value for e in found)),
                methods=tuple(sorted({m for e in found for m in e.methods})),
                agreement=len(found) / n,
            )
        )
    first = graphs[0]
    return CausalGraph(
        nodes=first.nodes,
        edges=tuple(sorted(edges, key=lambda e: (e.target, e.source, e.lag))),
        method="ensemble" if n > 1 else first.method,
        tau_max=first.tau_max,
        n_samples=max(g.n_samples for g in graphs),
    )


@dataclass
class DiscoveryResult:
    """All graphs produced by one discovery run."""

    ensemble: CausalGraph
    by_method: dict[str, CausalGraph] = field(default_factory=dict)


def run_discovery(
    data: DiscoveryData,
    methods: Sequence[str] = ("own_pc",),
    tau_max: int = 5,
    n_boot: int = 0,
    constraints: Constraints = NO_CONSTRAINTS,
    own_config: OwnPCConfig | None = None,
    seed: int = 0,
    workers: int = 1,
) -> DiscoveryResult:
    """Run the requested methods, ensemble them and (optionally) attach bootstrap stability.

    ``methods`` may contain ``own_pc`` (fast, default), ``pcmci_plus`` (tigramite, slow) and
    ``pc`` (causal-learn, slow). Stability always bootstraps the fast own method.
    """
    cfg = own_config or OwnPCConfig(tau_max=tau_max, pc_alpha=0.05, mci_alpha=0.001)
    by_method: dict[str, CausalGraph] = {}
    for name in methods:
        if name == "own_pc":
            by_method[name] = discover_own_pc(data, cfg, constraints)
        elif name == "pcmci_plus":
            from causaltwin.discovery.pcmci import discover_pcmci

            by_method[name] = discover_pcmci(data, tau_max=tau_max, constraints=constraints)
        elif name == "pc":
            from causaltwin.discovery.pc import discover_pc

            by_method[name] = discover_pc(
                data, tau_max=tau_max, alpha=0.001, constraints=constraints
            )
        else:
            raise ValueError(f"unknown method {name!r}; choose from {ALL_METHODS}")
    graph = combine(list(by_method.values()))
    if n_boot > 0:
        stability = bootstrap_stability(
            data, n_boot=n_boot, config=cfg, constraints=constraints, seed=seed, workers=workers
        )
        graph = with_stability(graph, stability)
    return DiscoveryResult(ensemble=graph, by_method=by_method)
