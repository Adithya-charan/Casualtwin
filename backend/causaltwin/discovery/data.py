"""Turn simulator/ingested frames into lag-expanded design matrices for discovery."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass

import numpy as np
import pandas as pd
from numpy.typing import NDArray

from causaltwin.simulator.spec import EVENT

FloatMatrix = NDArray[np.float64]

#: Columns that are never causal-discovery variables.
NON_VARIABLES = frozenset({"episode", "t", EVENT})


@dataclass(frozen=True)
class DiscoveryData:
    """One or more independent time-series segments over the same named variables."""

    episodes: tuple[FloatMatrix, ...]
    names: tuple[str, ...]

    @property
    def n_samples(self) -> int:
        """Total number of time steps over all segments."""
        return sum(len(e) for e in self.episodes)

    def column(self, name: str) -> int:
        """Index of ``name`` in the variable order."""
        return self.names.index(name)

    def blocks(self, length: int) -> list[FloatMatrix]:
        """Cut every episode into non-overlapping blocks of ``length`` (for block bootstrap)."""
        out: list[FloatMatrix] = []
        for ep in self.episodes:
            for start in range(0, len(ep) - length + 1, length):
                out.append(ep[start : start + length])
        return out

    def with_episodes(self, episodes: Sequence[FloatMatrix]) -> DiscoveryData:
        """Same variables, different segments."""
        return DiscoveryData(tuple(episodes), self.names)


def clean_segments(values: FloatMatrix, max_gap: int = 5) -> list[FloatMatrix]:
    """Forward-fill gaps of at most ``max_gap`` steps, then cut at any longer gap.

    No value is invented across a long outage: the series is split into independent segments
    and later lag-expansion never straddles the gap. Rows still NaN after filling are dropped.
    """
    frame = pd.DataFrame(values).ffill(limit=max_gap)
    ok = ~frame.isna().any(axis=1).to_numpy()
    arr = frame.to_numpy(dtype=float)
    segments: list[FloatMatrix] = []
    start: int | None = None
    for i, good in enumerate([*ok, False]):
        if good and start is None:
            start = i
        elif not good and start is not None:
            segments.append(arr[start:i])
            start = None
    return segments


def prepare(
    frame: pd.DataFrame,
    drop: Sequence[str] = (),
    names: Sequence[str] | None = None,
    max_gap: int = 5,
) -> DiscoveryData:
    """Split ``frame`` by its ``episode`` column (if any) into :class:`DiscoveryData`.

    Missing observations (NaN) are handled by :func:`clean_segments`.
    """
    cols = list(names) if names is not None else [
        c for c in frame.columns if c not in NON_VARIABLES and c not in drop
    ]
    if "episode" in frame.columns:
        raw = [g[cols].to_numpy(dtype=float) for _, g in frame.groupby("episode", sort=True)]
    else:
        raw = [frame[cols].to_numpy(dtype=float)]
    groups = [seg for r in raw for seg in clean_segments(r, max_gap)]
    return DiscoveryData(tuple(groups), tuple(cols))


def lagged_matrix(data: DiscoveryData, max_lag: int, standardize: bool = True) -> FloatMatrix:
    """Stack per-episode lag expansions into one ``(N, V * (max_lag + 1))`` matrix.

    Column ``lag * V + var`` holds ``var`` at ``t - lag``. Rows never straddle episode
    boundaries, so no spurious cross-episode lags exist.
    """
    v = len(data.names)
    chunks: list[FloatMatrix] = []
    for ep in data.episodes:
        t = len(ep)
        if t <= max_lag:
            continue
        cols = [ep[max_lag - lag : t - lag] for lag in range(max_lag + 1)]
        chunks.append(np.hstack(cols))
    if not chunks:
        raise ValueError("no episode is longer than max_lag")
    mat = np.vstack(chunks)
    if mat.shape[1] != v * (max_lag + 1):
        raise AssertionError("unexpected lag-matrix width")
    if standardize:
        std = mat.std(axis=0)
        std[std == 0] = 1.0
        mat = (mat - mat.mean(axis=0)) / std
    return mat
