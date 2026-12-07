"""Dynamic discovery: re-run on a sliding window and emit graph diffs."""

from __future__ import annotations

from collections import deque
from collections.abc import Mapping, Sequence
from dataclasses import dataclass

import numpy as np

from causaltwin.discovery.constraints import NO_CONSTRAINTS, Constraints
from causaltwin.discovery.data import DiscoveryData
from causaltwin.discovery.graph import CausalGraph, GraphDiff, diff_graphs
from causaltwin.discovery.own_pc import OwnPCConfig, discover_own_pc


@dataclass
class UpdateResult:
    """Outcome of one scheduled re-discovery."""

    graph: CausalGraph
    diff: GraphDiff
    step: int


class DynamicDiscovery:
    """Keeps a rolling window of observations and refreshes the graph every ``stride`` steps."""

    def __init__(
        self,
        names: Sequence[str],
        window: int = 1500,
        stride: int = 100,
        min_samples: int = 500,
        config: OwnPCConfig | None = None,
        constraints: Constraints = NO_CONSTRAINTS,
    ) -> None:
        self.names = tuple(names)
        self.window = window
        self.stride = stride
        self.min_samples = min_samples
        self.config = config or OwnPCConfig(pc_alpha=0.05, mci_alpha=0.001)
        self.constraints = constraints
        self.graph: CausalGraph | None = None
        self._rows: deque[list[float]] = deque(maxlen=window)
        self._seen = 0

    @property
    def n_samples(self) -> int:
        """Observations currently in the window."""
        return len(self._rows)

    @property
    def ready(self) -> bool:
        """Whether there is enough data for a reliable graph."""
        return len(self._rows) >= self.min_samples

    def push(self, row: Mapping[str, float]) -> UpdateResult | None:
        """Add one observation; returns an :class:`UpdateResult` when a refresh is due."""
        self._rows.append([float(row[n]) for n in self.names])
        self._seen += 1
        if self.ready and (self.graph is None or self._seen % self.stride == 0):
            return self.refresh()
        return None

    def refresh(self) -> UpdateResult:
        """Re-run discovery on the current window now and diff against the previous graph."""
        data = DiscoveryData((np.array(self._rows, dtype=float),), self.names)
        new = discover_own_pc(data, self.config, self.constraints)
        old = self.graph
        self.graph = new
        diff = diff_graphs(old, new) if old is not None else GraphDiff(added=list(new.cross_edges()))
        return UpdateResult(new, diff, self._seen)
