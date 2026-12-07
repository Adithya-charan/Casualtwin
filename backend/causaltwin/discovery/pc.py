"""Time-series PC via causal-learn on a lag-expanded matrix (second opinion)."""

from __future__ import annotations

import warnings

import numpy as np

from causaltwin.discovery.constraints import NO_CONSTRAINTS, Constraints
from causaltwin.discovery.data import DiscoveryData, lagged_matrix
from causaltwin.discovery.graph import CausalGraph, Edge

METHOD = "pc"


def discover_pc(
    data: DiscoveryData,
    tau_max: int = 5,
    alpha: float = 0.01,
    max_k: int = 3,
    constraints: Constraints = NO_CONSTRAINTS,
) -> CausalGraph:
    """Run causal-learn PC (Fisher-z) on lag-expanded data with a temporal-tier constraint.

    Nodes are ``variable@lag``. A tier per lag forbids any edge from the future to the past, so
    every adjacency ``v@lag -- w@0`` with ``lag >= 1`` is read as the lagged edge
    ``v(t - lag) -> w(t)``. Only links ending in the present are kept; the rest are time-shifted
    copies of the same relationships.
    """
    from causallearn.graph.GraphNode import GraphNode
    from causallearn.search.ConstraintBased.PC import pc
    from causallearn.utils.PCUtils.BackgroundKnowledge import BackgroundKnowledge

    names = data.names
    v = len(names)
    mat = lagged_matrix(data, tau_max)
    labels = [f"{names[c % v]}@{c // v}" for c in range(mat.shape[1])]
    knowledge = BackgroundKnowledge()
    for c, label in enumerate(labels):
        knowledge.add_node_to_tier(GraphNode(label), tau_max - c // v)  # past = earlier tier
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        result = pc(
            mat,
            alpha=alpha,
            indep_test="fisherz",
            stable=True,
            uc_rule=0,
            uc_priority=2,
            background_knowledge=knowledge,
            verbose=False,
            show_progress=False,
            node_names=labels,
            max_k=max_k,
        )
    adj = np.asarray(result.G.graph)
    edges: list[Edge] = []
    corr = np.atleast_2d(np.corrcoef(mat, rowvar=False))
    for target in range(v):  # columns 0..v-1 are the present (lag 0)
        for c in range(v, mat.shape[1]):
            if adj[c, target] == 0 and adj[target, c] == 0:
                continue
            source, lag = names[c % v], c // v
            if constraints.is_forbidden(source, names[target], lag):
                continue
            edges.append(
                Edge(
                    source,
                    names[target],
                    lag,
                    strength=float(corr[c, target]),
                    p_value=alpha,
                    methods=(METHOD,),
                    agreement=1.0,
                )
            )
    return CausalGraph(
        nodes=names,
        edges=tuple(constraints.apply(edges)),
        method=METHOD,
        tau_max=tau_max,
        n_samples=len(mat),
    )
