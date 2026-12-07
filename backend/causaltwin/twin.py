"""The CausalTwin facade: learn a causal model from data, then answer questions with it.

``TwinModel.train`` runs discovery (with bootstrap edge stability and optional operator
constraints), fits the structural causal model plus bootstrap refits for confidence intervals, and
records the healthy operating reference. The resulting object recommends fixes, answers what-if
questions, builds post-mortems and time-to-act analyses.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

import numpy as np
import pandas as pd
from numpy.typing import NDArray

from causaltwin.discovery.bootstrap import bootstrap_stability, with_stability
from causaltwin.discovery.constraints import Constraints, factory_operator_constraints
from causaltwin.discovery.data import DiscoveryData, prepare
from causaltwin.discovery.graph import CausalGraph
from causaltwin.discovery.own_pc import OwnPCConfig, discover_own_pc
from causaltwin.explain.attribution import PostMortem, attribute_failure, healthy_reference
from causaltwin.recommender.search import RecommendResult, recommend
from causaltwin.safety import DEFAULT_LIMITS, SafetyLimits, review_result
from causaltwin.scm.model import Plan, ScmConfig, StructuralCausalModel
from causaltwin.scm.uncertainty import bootstrap_models
from causaltwin.simulator.spec import TARGET
from causaltwin.whatif.engine import WhatIfResult, run_whatif
from causaltwin.whatif.timing import Timing, time_to_act

Array = NDArray[np.float64]
#: Number of recent rows handed to the model as history (>= max lag, plus smoothing warm-up).
HISTORY_ROWS = 40
#: Autocorrelation-aware tests (Bartlett effective sample size) with FDR levels chosen for high
#: precision: spurious edges mislead what-if answers more than a few missed weak edges do.
DEFAULT_DISCOVERY = OwnPCConfig(pc_alpha=0.2, mci_alpha=0.05, effective_n=True)
#: The structural model is fitted only on edges at least this stable under bootstrap resampling.
MIN_EDGE_CONFIDENCE = 0.5


def prune_unstable(graph: CausalGraph, min_confidence: float) -> CausalGraph:
    """Keep autocorrelation edges and cross edges whose confidence is at least ``min_confidence``.

    Without bootstrap stability the confidence is method agreement, which is 1 for a single method,
    so an un-bootstrapped graph is returned unchanged.
    """
    keep = [e for e in graph.edges if e.is_autocorrelation or e.confidence >= min_confidence]
    return graph.with_edges(keep)


@dataclass
class TwinModel:
    """A trained causal digital twin."""

    data: DiscoveryData
    graph: CausalGraph
    scm: StructuralCausalModel
    models: list[StructuralCausalModel]
    constraints: Constraints
    healthy: dict[str, float]
    scm_config: ScmConfig = field(default_factory=ScmConfig)

    @property
    def names(self) -> tuple[str, ...]:
        """Variable order used for histories."""
        return self.data.names

    @classmethod
    def train(
        cls,
        data: DiscoveryData | pd.DataFrame,
        constraints: Constraints | None = None,
        discovery: OwnPCConfig | None = None,
        scm_config: ScmConfig | None = None,
        n_graph_boot: int = 20,
        n_scm_boot: int = 8,
        seed: int = 0,
        workers: int = 1,
    ) -> TwinModel:
        """Discover the causal graph from ``data`` and fit the structural model on it."""
        dd = prepare(data) if isinstance(data, pd.DataFrame) else data
        cons = factory_operator_constraints() if constraints is None else constraints
        cfg = discovery or DEFAULT_DISCOVERY
        graph = discover_own_pc(dd, cfg, cons)
        if n_graph_boot > 0:
            stab = bootstrap_stability(
                dd, n_boot=n_graph_boot, config=cfg, constraints=cons, seed=seed, workers=workers
            )
            graph = with_stability(graph, stab)
        return cls.from_graph(dd, graph, cons, scm_config, n_scm_boot, seed)

    @classmethod
    def from_graph(
        cls,
        data: DiscoveryData,
        graph: CausalGraph,
        constraints: Constraints,
        scm_config: ScmConfig | None = None,
        n_scm_boot: int = 8,
        seed: int = 0,
    ) -> TwinModel:
        """Fit the structural model on an already-discovered ``graph``."""
        cfg = scm_config or ScmConfig()
        fit_graph = prune_unstable(graph, MIN_EDGE_CONFIDENCE)
        scm = StructuralCausalModel.fit(data, fit_graph, cfg)
        models = bootstrap_models(data, fit_graph, n_scm_boot, cfg, seed) if n_scm_boot > 0 else []
        return cls(data, graph, scm, models, constraints, healthy_reference(data), cfg)

    # ------------------------------------------------------------------------- inputs
    def history(self, frame: pd.DataFrame | Array) -> Array:
        """Last :data:`HISTORY_ROWS` observations as an array in model variable order."""
        if isinstance(frame, pd.DataFrame):
            arr = frame[list(self.names)].to_numpy(dtype=float)
        else:
            arr = np.asarray(frame, dtype=float)
        arr = arr[-HISTORY_ROWS:]
        if np.isnan(arr).any():  # dropped readings: hold the last reading (short outages only)
            arr = pd.DataFrame(arr).ffill(limit=10).to_numpy(dtype=float)
            if np.isnan(arr).any():
                raise ValueError("too many missing sensor readings in the recent window to analyse")
        return arr

    # ------------------------------------------------------------------------- queries
    def recommend(
        self,
        history: Array,
        threshold: float = 0.3,
        top_k: int = 3,
        refute: bool = True,
        combined: bool = True,
        limits: SafetyLimits | None = None,
        guard: bool = True,
    ) -> RecommendResult:
        """Smallest safe interventions that bring P(failure) below ``threshold``.

        The monitored risk (last three ``failure_prob`` readings) anchors the model: see
        :func:`causaltwin.recommender.search.recommend`. Unless ``guard`` is False every candidate is
        reviewed by the Safety Guardian (``limits``, default :data:`DEFAULT_LIMITS`) and executable
        ones are ranked first; rejected ones stay listed with their reasons.
        """
        observed = (
            float(history[-3:, self.names.index(TARGET)].mean()) if TARGET in self.names else None
        )
        result = recommend(
            self.scm, history, self.graph, self.models, self.data,
            threshold=threshold, top_k=top_k + 4 if guard else top_k, refute=refute, combined=combined,
            observed_risk=observed,
        )
        if guard:
            result = review_result(self.scm, history, result, limits or DEFAULT_LIMITS, keep=top_k)
        return result

    def whatif(self, history: Array, plan: Plan, horizon: int = 50) -> WhatIfResult:
        """Predicted effect of ``plan`` over ``horizon`` steps."""
        return run_whatif(self.scm, history, plan, horizon=horizon, models=self.models, graph=self.graph)

    def postmortem(self, history: Array) -> PostMortem:
        """Blame breakdown across upstream causes for the current risk."""
        return attribute_failure(self.scm, history, self.graph, self.healthy)

    def timing(
        self, history: Array, var: str, direction: int, threshold: float = 0.3
    ) -> Timing:
        """Time-to-failure and the shrinking window in which changing ``var`` still works."""
        return time_to_act(self.scm, history, var, direction, threshold)

    def summary(self) -> dict[str, Any]:
        """Compact description for the API."""
        return {
            "n_samples": self.data.n_samples,
            "n_edges": len(self.graph.cross_edges()),
            "variables": list(self.names),
            "constraints": self.constraints.to_dict(),
        }
