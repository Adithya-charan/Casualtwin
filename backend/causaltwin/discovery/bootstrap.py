"""Block-bootstrap edge stability: how often does each edge reappear on resampled data?"""

from __future__ import annotations

from collections import Counter
from concurrent.futures import ProcessPoolExecutor

import numpy as np

from causaltwin.discovery.constraints import NO_CONSTRAINTS, Constraints
from causaltwin.discovery.data import DiscoveryData
from causaltwin.discovery.graph import CausalGraph, Edge, EdgeKey
from causaltwin.discovery.own_pc import OwnPCConfig, discover_own_pc


def _one_resample(
    args: tuple[DiscoveryData, int, OwnPCConfig, Constraints, int],
) -> set[EdgeKey]:
    data, block_len, config, constraints, seed = args
    rng = np.random.default_rng(seed)
    pool = data.blocks(block_len)
    if not pool:
        raise ValueError("block_len is longer than every episode")
    picks = rng.integers(0, len(pool), size=len(pool))
    graph = discover_own_pc(data.with_episodes([pool[i] for i in picks]), config, constraints)
    return graph.keys(include_autocorrelation=True)


def bootstrap_stability(
    data: DiscoveryData,
    n_boot: int = 50,
    block_len: int = 120,
    config: OwnPCConfig | None = None,
    constraints: Constraints = NO_CONSTRAINTS,
    seed: int = 0,
    workers: int = 1,
) -> dict[EdgeKey, float]:
    """Frequency (0..1) with which each edge is found over ``n_boot`` block resamples.

    Whole blocks are resampled (each block is treated as its own segment) so the short-range
    autocorrelation that the lag structure depends on is preserved.
    """
    cfg = config or OwnPCConfig()
    jobs = [(data, block_len, cfg, constraints, seed * 100_003 + b) for b in range(n_boot)]
    if workers > 1:
        with ProcessPoolExecutor(workers) as pool:
            runs = list(pool.map(_one_resample, jobs))
    else:
        runs = [_one_resample(j) for j in jobs]
    counts: Counter[EdgeKey] = Counter()
    for keys in runs:
        counts.update(keys)
    return {key: n / n_boot for key, n in counts.items()}


def with_stability(graph: CausalGraph, stability: dict[EdgeKey, float]) -> CausalGraph:
    """Attach bootstrap stability to every edge of ``graph`` (0 if never re-found)."""
    edges = [
        Edge(
            e.source,
            e.target,
            e.lag,
            e.strength,
            e.p_value,
            e.methods,
            e.agreement,
            stability.get(e.key, 0.0),
        )
        for e in graph.edges
    ]
    return graph.with_edges(edges)
