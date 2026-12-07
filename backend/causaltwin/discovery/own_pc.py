"""Our own from-scratch lagged causal discovery (PC1 skeleton + MCI-style refinement).

Algorithm (all links are lagged, so time order gives every edge its direction):

1. **Skeleton (PC1 / PC-stable).** For each target ``X_j(t)`` start from every lagged candidate
   ``X_i(t - tau)`` and remove candidates that are conditionally independent of the target given
   subsets (of increasing size ``p``) of the strongest remaining candidates. Independence is a
   partial-correlation t-test computed from one cached correlation matrix.
2. **Orientation.** Edges point from past to future by construction. Because no contemporaneous
   edges are searched, v-structure rules have nothing to orient; they would only matter for
   same-time links (which the simulator does not contain).
3. **Refinement (MCI).** Re-test every surviving edge conditioning on the target's parents and on
   the source's time-shifted parents, which removes autocorrelation-driven false positives; the
   p-values are corrected with Benjamini-Hochberg.

This is intentionally a small, readable PCMCI-style algorithm; it is benchmarked against
``tigramite`` PCMCI+ and ``causal-learn`` PC in :mod:`causaltwin.discovery.ensemble`.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from itertools import combinations

import numpy as np
from numpy.typing import NDArray
from scipy.special import stdtr

from causaltwin.discovery.constraints import NO_CONSTRAINTS, Constraints
from causaltwin.discovery.data import DiscoveryData, lagged_matrix
from causaltwin.discovery.graph import CausalGraph, Edge

METHOD = "own_pc"


@dataclass(frozen=True)
class OwnPCConfig:
    """Hyper-parameters of :func:`discover_own_pc`."""

    tau_max: int = 5
    pc_alpha: float = 0.05
    mci_alpha: float = 0.01
    max_cond_dim: int = 4
    max_combinations: int = 8
    max_target_conditions: int = 10
    fdr: bool = True
    #: Shrink the sample size of each test by Bartlett's autocorrelation correction. Serially
    #: correlated series carry far fewer independent observations than rows, and ignoring that
    #: makes tiny, spurious dependencies "significant" on long recordings.
    effective_n: bool = True


class _Corr:
    """Partial correlations and p-values from one correlation matrix."""

    def __init__(self, matrix: NDArray[np.float64], n_vars: int, effective_n: bool = True) -> None:
        self.n = matrix.shape[0]
        self.corr: NDArray[np.float64] = np.atleast_2d(np.corrcoef(matrix, rowvar=False))
        self.n_vars = n_vars
        self.effective_n = effective_n
        # lag-1 autocorrelation of every variable (columns ``var`` and ``n_vars + var``)
        self.rho = np.array([self.corr[i, n_vars + i] for i in range(n_vars)])

    def partial(self, x: int, y: int, given: Sequence[int]) -> float:
        """Partial correlation of columns ``x`` and ``y`` given columns ``given``."""
        idx = [x, y, *given]
        sub = self.corr[np.ix_(idx, idx)]
        try:
            prec = np.linalg.inv(sub)
        except np.linalg.LinAlgError:
            prec = np.linalg.pinv(sub)
        denom = prec[0, 0] * prec[1, 1]
        if denom <= 0:
            return 0.0
        return float(np.clip(-prec[0, 1] / np.sqrt(denom), -0.999999, 0.999999))

    def p_value(self, r: float, n_given: int, x: int = -1, y: int = -1) -> float:
        """Two-sided t-test p-value of a partial correlation between columns ``x`` and ``y``."""
        n = float(self.n)
        if self.effective_n and x >= 0 and y >= 0:
            prod = float(np.clip(self.rho[x % self.n_vars] * self.rho[y % self.n_vars], 0.0, 0.99))
            n = max(30.0, n * (1.0 - prod) / (1.0 + prod))
        df = n - n_given - 2
        if df < 1:
            return 1.0
        t = r * np.sqrt(df / max(1.0 - r * r, 1e-12))
        return float(2.0 * stdtr(df, -abs(t)))


def _bh(p_values: Sequence[float], alpha: float) -> list[bool]:
    """Benjamini-Hochberg: which hypotheses are rejected at FDR level ``alpha``."""
    m = len(p_values)
    if m == 0:
        return []
    order = np.argsort(p_values)
    ranked = np.asarray(p_values)[order]
    passed = ranked <= alpha * (np.arange(1, m + 1) / m)
    cutoff = int(np.max(np.flatnonzero(passed))) if passed.any() else -1
    keep = np.zeros(m, dtype=bool)
    keep[order[: cutoff + 1]] = True
    return [bool(k) for k in keep]


def discover_own_pc(
    data: DiscoveryData,
    config: OwnPCConfig | None = None,
    constraints: Constraints = NO_CONSTRAINTS,
) -> CausalGraph:
    """Run PC1 + MCI discovery on ``data`` and return the lagged causal graph."""
    cfg = config or OwnPCConfig()
    names = data.names
    v = len(names)
    tau = cfg.tau_max
    max_lag = 2 * tau  # extra depth so MCI can condition on the source's shifted parents
    mat = lagged_matrix(data, max_lag)
    corr = _Corr(mat, v, cfg.effective_n)

    def col(var: int, lag: int) -> int:
        return lag * v + var

    def decode(c: int) -> tuple[int, int]:
        return c % v, c // v

    # ---- 1. PC1 skeleton per target
    parents: dict[int, list[int]] = {}
    strength: dict[tuple[int, int], float] = {}
    for j in range(v):
        target = col(j, 0)
        cands = [
            col(i, lag)
            for i in range(v)
            for lag in range(1, tau + 1)
            if not constraints.is_forbidden(names[i], names[j], lag)
        ]
        required = {
            col(names.index(s), lag)
            for s, t, lag in constraints.required
            if t == names[j] and s in names
        }
        alive: list[int] = []
        for c in cands:
            r = corr.partial(c, target, [])
            strength[(c, j)] = abs(r)
            if c in required or corr.p_value(r, 0, c, target) < cfg.pc_alpha:
                alive.append(c)
        p = 1
        while p <= cfg.max_cond_dim and len(alive) > p:
            alive.sort(key=lambda c: -strength[(c, j)])
            snapshot = list(alive)  # PC-stable: condition on the set from the iteration start
            for c in snapshot:
                if c in required:
                    continue
                others = [q for q in snapshot if q != c]
                for k, subset in enumerate(combinations(others, p)):
                    if k >= cfg.max_combinations:
                        break
                    r = corr.partial(c, target, subset)
                    strength[(c, j)] = min(strength[(c, j)], abs(r))
                    if corr.p_value(r, p, c, target) >= cfg.pc_alpha:
                        alive.remove(c)
                        break
            p += 1
        parents[j] = alive

    # ---- 3. MCI refinement of the surviving candidates
    tests: list[tuple[int, int, float, float]] = []  # (source col, target var, r, p)
    for j in range(v):
        target = col(j, 0)
        own = sorted(parents[j], key=lambda c: -strength[(c, j)])
        for c in own:
            i, lag = decode(c)
            cond = [q for q in own if q != c][: cfg.max_target_conditions]
            for pk in parents[i]:
                k, m = decode(pk)
                shifted = col(k, m + lag)
                if m + lag <= max_lag and shifted not in cond and shifted not in (c, target):
                    cond.append(shifted)
            r = corr.partial(c, target, cond)
            tests.append((c, j, r, corr.p_value(r, len(cond), c, target)))
    keep = (
        _bh([t[3] for t in tests], cfg.mci_alpha)
        if cfg.fdr
        else [t[3] < cfg.mci_alpha for t in tests]
    )
    edges: list[Edge] = []
    for (c, j, r, pv), ok in zip(tests, keep, strict=True):
        i, lag = decode(c)
        forced = constraints.is_required(names[i], names[j], lag)
        if ok or forced:
            edges.append(
                Edge(names[i], names[j], lag, strength=r, p_value=pv, methods=(METHOD,), agreement=1.0)
            )
    return CausalGraph(
        nodes=names,
        edges=tuple(constraints.apply(edges)),
        method=METHOD,
        tau_max=tau,
        n_samples=len(mat),
    )
