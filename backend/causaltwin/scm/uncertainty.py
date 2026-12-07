"""Effect uncertainty (bootstrap refits) and DoWhy-style refutation tests for the SCM.

* :func:`bootstrap_models` refits the SCM on block-resampled data; the spread of the predicted
  risk over those refits is the confidence interval reported for every recommendation.
* :func:`refute_effect` runs three refutations of one intervention's predicted effect, mirroring
  DoWhy's refuters: a *placebo* treatment (the effect must vanish when the treatment is decoupled
  from everything), a *random common cause* (the effect must survive an added irrelevant
  variable) and a *data subset* (the effect must survive refitting on 70% of the data).
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any

import numpy as np
from numpy.typing import NDArray

from causaltwin.discovery.data import DiscoveryData
from causaltwin.discovery.graph import CausalGraph
from causaltwin.scm.model import Plan, ScmConfig, StructuralCausalModel

Array = NDArray[np.float64]
_BLOCK = 120


def resample(
    data: DiscoveryData,
    rng: np.random.Generator,
    block_len: int = _BLOCK,
    fraction: float = 1.0,
    replace: bool = True,
) -> DiscoveryData:
    """Resample blocks of the series (so within-block time structure is preserved)."""
    blocks = data.blocks(block_len)
    n = max(1, round(fraction * len(blocks)))
    idx = rng.choice(len(blocks), size=n, replace=replace)
    return data.with_episodes([blocks[int(i)] for i in idx])


def bootstrap_models(
    data: DiscoveryData,
    graph: CausalGraph,
    n_boot: int = 8,
    config: ScmConfig | None = None,
    seed: int = 0,
) -> list[StructuralCausalModel]:
    """Refit the SCM on ``n_boot`` block-bootstrap resamples of ``data``."""
    rng = np.random.default_rng(seed)
    return [
        StructuralCausalModel.fit(resample(data, rng), graph, config) for _ in range(n_boot)
    ]


def risk_matrix(
    models: Sequence[StructuralCausalModel],
    history: Array,
    plans: Sequence[Plan],
    n_samples: int = 60,
    seed: int = 0,
) -> Array:
    """Predicted P(failure) of every plan under every model: shape ``(models, plans)``."""
    return np.stack([m.risk(history, plans, n_samples=n_samples, seed=seed) for m in models])


@dataclass(frozen=True)
class Band:
    """A point estimate with a bootstrap interval."""

    value: float
    low: float
    high: float

    def to_dict(self) -> dict[str, float]:
        """JSON-friendly form."""
        return {"value": self.value, "low": self.low, "high": self.high}


def band(point: float, samples: Array, level: float = 0.9) -> Band:
    """Percentile interval of ``samples`` around the point estimate (always contains it)."""
    lo, hi = np.quantile(samples, [(1 - level) / 2, 1 - (1 - level) / 2])
    return Band(float(point), float(min(lo, point)), float(max(hi, point)))


# ------------------------------------------------------------------------------ refutation
@dataclass(frozen=True)
class Refutation:
    """Outcome of one refutation test of an intervention's predicted risk reduction."""

    name: str
    passed: bool
    original: float
    refuted: float
    detail: str

    def to_dict(self) -> dict[str, Any]:
        """JSON-friendly form."""
        return {
            "name": self.name,
            "passed": self.passed,
            "original_effect": self.original,
            "refuted_effect": self.refuted,
            "detail": self.detail,
        }


def _effect(model: StructuralCausalModel, history: Array, plan: Plan, n_samples: int) -> float:
    """Predicted risk reduction (no action minus plan)."""
    base, treated = model.risk(history, [(), plan], n_samples=n_samples, seed=1)
    return float(base - treated)


def _roll_series(data: DiscoveryData, var: str, rng: np.random.Generator) -> DiscoveryData:
    """Decouple ``var`` from everything else by circularly shifting it within each episode."""
    j = data.column(var)
    episodes = []
    for ep in data.episodes:
        shifted = ep.copy()
        shift = int(rng.integers(len(ep) // 4, max(len(ep) // 4 + 1, 3 * len(ep) // 4)))
        shifted[:, j] = np.roll(ep[:, j], shift)
        episodes.append(shifted)
    return data.with_episodes(episodes)


def _with_random_cause(
    data: DiscoveryData, graph: CausalGraph, rng: np.random.Generator
) -> tuple[DiscoveryData, CausalGraph, dict[str, list[tuple[str, int]]]]:
    """Add an irrelevant AR(1) series ``random_cause`` as a lag-1 parent of every variable."""
    episodes = []
    for ep in data.episodes:
        shocks = rng.normal(size=len(ep))
        series = np.zeros(len(ep))
        for i in range(1, len(ep)):
            series[i] = 0.9 * series[i - 1] + shocks[i]
        episodes.append(np.hstack([ep, series[:, None]]))
    names = (*data.names, "random_cause")
    extended = DiscoveryData(tuple(episodes), names)
    new_graph = CausalGraph(names, graph.edges, graph.method, graph.tau_max, graph.n_samples)
    extra = {n: [("random_cause", 1)] for n in names}
    return extended, new_graph, extra


def refute_effect(
    data: DiscoveryData,
    graph: CausalGraph,
    history: Array,
    plan: Plan,
    config: ScmConfig | None = None,
    seed: int = 0,
    n_samples: int = 60,
    stability: float = 0.35,
) -> list[Refutation]:
    """Run the three refutation tests for ``plan`` and return their outcomes.

    The original effect is the risk reduction of the full model. ``stability`` is the tolerated
    relative change (plus an absolute slack of 0.04) for the placebo-free tests.
    """
    rng = np.random.default_rng(seed)
    cfg = config or ScmConfig()
    full = StructuralCausalModel.fit(data, graph, cfg)
    original = _effect(full, history, plan, n_samples)
    slack = 0.04
    out: list[Refutation] = []

    # 1. placebo treatment: decouple each treated variable; the effect must collapse.
    placebo_data = data
    for iv in plan:
        placebo_data = _roll_series(placebo_data, iv.var, rng)
    placebo = StructuralCausalModel.fit(placebo_data, graph, cfg)
    placebo_effect = _effect(placebo, history, plan, n_samples)
    out.append(
        Refutation(
            "placebo_treatment",
            abs(placebo_effect) <= max(slack, 0.5 * abs(original)),
            original,
            placebo_effect,
            "effect with the treatment decoupled from the system should be ~0",
        )
    )

    # 2. random common cause: an irrelevant extra variable must not change the effect.
    ext_data, ext_graph, extra = _with_random_cause(data, graph, rng)
    ext_model = StructuralCausalModel.fit(ext_data, ext_graph, cfg, extra_parents=extra)
    ext_history = np.hstack([history, np.zeros((len(history), 1))])
    rcc_effect = _effect(ext_model, ext_history, plan, n_samples)
    out.append(
        Refutation(
            "random_common_cause",
            abs(rcc_effect - original) <= max(slack, stability * abs(original)),
            original,
            rcc_effect,
            "effect after adding an irrelevant common-cause variable should be unchanged",
        )
    )

    # 3. data subset: refit on 70% of the data.
    subset = StructuralCausalModel.fit(resample(data, rng, fraction=0.7, replace=False), graph, cfg)
    subset_effect = _effect(subset, history, plan, n_samples)
    out.append(
        Refutation(
            "data_subset",
            abs(subset_effect - original) <= max(slack, stability * abs(original)),
            original,
            subset_effect,
            "effect when refitted on a random 70% subset should be stable",
        )
    )
    return out
