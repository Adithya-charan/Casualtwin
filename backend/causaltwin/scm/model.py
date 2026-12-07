"""Structural causal model fitted on a discovered graph, with batched do()-simulation.

Each variable gets one mechanism ``x_t = f(parents at their lags) + noise`` fitted by ridge
regression (linear or quadratic, chosen by cross-validation; probabilities are modelled in logit
space). ``simulate`` rolls the model forward under ``do(X = X_ref * (1 + delta))`` interventions and
is vectorised across *candidate plans* and *noise samples* at once, so scanning hundreds of
candidate fixes costs about as much as simulating one.
"""

from __future__ import annotations

from collections import deque
from collections.abc import Sequence
from dataclasses import dataclass, field
from itertools import combinations
from typing import Any

import numpy as np
from numpy.typing import NDArray

from causaltwin.discovery.data import DiscoveryData, lagged_matrix
from causaltwin.discovery.graph import CausalGraph
from causaltwin.simulator.spec import HORIZON_STEPS, TARGET

Array = NDArray[np.float64]
_REFERENCE_WINDOW = 5  # same reference rule as the simulator's apply_intervention


@dataclass(frozen=True)
class Intervention:
    """``do(var = X_ref * (1 + delta_pct / 100))`` starting ``delay`` steps from now."""

    var: str
    delta_pct: float
    delay: int = 0


Plan = tuple[Intervention, ...]


@dataclass(frozen=True)
class ScmConfig:
    """Fitting hyper-parameters."""

    ridge: float = 10.0
    degrees: tuple[int, ...] = (2,)
    interaction_features: int = 5
    resid_keep: int = 2000
    cv_folds: int = 4
    extrapolation: float = 0.25  # allowed overshoot beyond the training range (fraction of range)
    smooth_span: int = 4  # causal EWMA span used to de-noise sensors (<= 1 disables)
    # Sensor-level residuals contain measurement noise that does not feed back into the true
    # dynamics, so simulating with the full residual spread overstates risk at low levels.
    noise_scale: float = 0.5  # multiplier on bootstrapped residuals when simulating
    logit_clip: float = 1e-3  # probabilities are clipped to [clip, 1 - clip] before the logit
    # Exogenous drivers and operator set-points are held at their current level unless an
    # intervention moves them: a fitted autoregression would pull them back to the historical
    # mean, which silently "repairs" an ongoing fault in the forecast.
    persistent: tuple[str, ...] = ("ambient_temp", "coolant_pressure", "load", "lubricant_level")
    # Offset-free forecasting (off by default): carry the recent one-step residual forward.
    bias_window: int = 0
    bias_decay: float = 1.0
    bias_cap: float = 3.0


def _is_probability(y: Array) -> bool:
    return bool(y.min() >= 0.0 and y.max() <= 1.0 and np.unique(np.round(y, 6)).size > 20)


def _ewma(x: Array, span: int) -> Array:
    """Causal exponentially weighted moving average along axis 0 (``span <= 1``: identity)."""
    if span <= 1:
        return x
    alpha = 2.0 / (span + 1.0)
    out = np.empty_like(x)
    out[0] = x[0]
    for i in range(1, len(x)):
        out[i] = alpha * x[i] + (1.0 - alpha) * out[i - 1]
    return out


def _logit(p: Array, clip: float = 1e-6) -> Array:
    p = np.clip(p, clip, 1 - clip)
    return np.asarray(np.log(p / (1 - p)), dtype=np.float64)


def _expit(z: Array) -> Array:
    return np.asarray(1.0 / (1.0 + np.exp(-np.clip(z, -30, 30))), dtype=np.float64)


@dataclass
class Mechanism:
    """The fitted mechanism of one variable."""

    name: str
    parents: list[tuple[str, int]]  # (variable, lag)
    degree: int
    probability: bool
    mean: Array
    scale: Array
    lo: Array
    hi: Array
    weights: Array
    pairs: list[tuple[int, int]]
    y_lo: float
    y_hi: float
    resid: Array
    cv_error: float = 0.0
    r2: float = 0.0

    def _expand(self, x: Array) -> Array:
        z = (np.clip(x, self.lo, self.hi) - self.mean) / self.scale
        cols = [np.ones((len(z), 1)), z]
        if self.degree >= 2:
            cols.append(z**2)
            if self.pairs:
                cols.append(np.stack([z[:, a] * z[:, b] for a, b in self.pairs], axis=1))
        return np.hstack(cols)

    def predict(self, x: Array) -> Array:
        """Mechanism output (original units) for a feature matrix ``(n, len(parents))``."""
        y = self._expand(x) @ self.weights
        y = np.clip(y, self.y_lo, self.y_hi)
        return _expit(y) if self.probability else y


def _ridge(design: Array, y: Array, lam: float) -> Array:
    penalty = lam * np.eye(design.shape[1])
    penalty[0, 0] = 0.0  # never shrink the intercept
    return np.asarray(np.linalg.solve(design.T @ design + penalty, design.T @ y), dtype=np.float64)


def _fit_mechanism(
    name: str, parents: list[tuple[str, int]], x: Array, y_raw: Array, cfg: ScmConfig
) -> Mechanism:
    probability = _is_probability(y_raw)
    y = _logit(y_raw, cfg.logit_clip) if probability else y_raw
    mean, scale = x.mean(axis=0), x.std(axis=0)
    scale[scale == 0] = 1.0
    span = x.max(axis=0) - x.min(axis=0)
    lo, hi = x.min(axis=0) - cfg.extrapolation * span, x.max(axis=0) + cfg.extrapolation * span
    z = (x - mean) / scale
    corr = np.abs([np.corrcoef(z[:, i], y)[0, 1] if z.shape[1] else 0.0 for i in range(z.shape[1])])
    top = list(np.argsort(-np.nan_to_num(corr))[: cfg.interaction_features])
    pairs = list(combinations(sorted(int(i) for i in top), 2))

    def make(degree: int, pr: list[tuple[int, int]]) -> Mechanism:
        return Mechanism(
            name, parents, degree, probability, mean, scale, lo, hi, np.zeros(1), pr,
            float(y.min() - 0.5 * np.ptp(y)), float(y.max() + 0.5 * np.ptp(y)), np.zeros(1),
        )

    folds = np.arange(len(y)) % cfg.cv_folds
    best: tuple[float, int] | None = None
    for degree in cfg.degrees:
        proto = make(degree, pairs)
        design = proto._expand(x)
        errs = []
        for k in range(cfg.cv_folds):
            tr, te = folds != k, folds == k
            w = _ridge(design[tr], y[tr], cfg.ridge)
            errs.append(float(np.mean((design[te] @ w - y[te]) ** 2)))
        score = float(np.mean(errs))
        if best is None or score < 0.98 * best[0]:  # demand a real gain before adding complexity
            best = (score, degree)
    assert best is not None
    mech = make(best[1], pairs)
    design = mech._expand(x)
    mech.weights = _ridge(design, y, cfg.ridge)
    resid = y - design @ mech.weights
    mech.cv_error = best[0]
    mech.r2 = float(1.0 - resid.var() / y.var()) if y.var() > 0 else 0.0
    rng = np.random.default_rng(0)
    keep = min(cfg.resid_keep, len(resid))
    mech.resid = resid[rng.choice(len(resid), size=keep, replace=False)]
    return mech


@dataclass
class Rollout:
    """Result of :meth:`StructuralCausalModel.simulate`: ``(horizon, variables, plans, samples)``."""

    trajectory: Array
    names: tuple[str, ...]

    def series(self, var: str) -> Array:
        """Trajectory of ``var`` with shape ``(horizon, plans, samples)``."""
        return self.trajectory[:, self.names.index(var), :, :]

    def failure_probability(self) -> Array:
        """Expected P(failure within the horizon) per plan, via the per-step hazard."""
        risk = np.clip(self.series(TARGET), 0.0, 1.0 - 1e-9)
        hazard = 1.0 - (1.0 - risk) ** (1.0 / HORIZON_STEPS)
        survive = np.prod(1.0 - hazard, axis=0)  # (plans, samples)
        return np.asarray(1.0 - survive.mean(axis=1), dtype=np.float64)

    def cumulative_failure(self) -> Array:
        """P(failure by step h) for every plan, shape ``(horizon, plans)``."""
        risk = np.clip(self.series(TARGET), 0.0, 1.0 - 1e-9)
        hazard = 1.0 - (1.0 - risk) ** (1.0 / HORIZON_STEPS)
        survive = np.cumprod(1.0 - hazard, axis=0)  # (horizon, plans, samples)
        return np.asarray(1.0 - survive.mean(axis=2), dtype=np.float64)

    def mean(self, var: str) -> Array:
        """Mean trajectory over samples, ``(horizon, plans)``."""
        return np.asarray(self.series(var).mean(axis=2), dtype=np.float64)


@dataclass
class StructuralCausalModel:
    """One fitted mechanism per variable, over a discovered graph."""

    names: tuple[str, ...]
    mechanisms: dict[str, Mechanism]
    max_lag: int
    graph: CausalGraph
    config: ScmConfig = field(default_factory=ScmConfig)
    smoothed: tuple[bool, ...] = ()  # which variables were de-noised (probability nodes are not)

    def reference(self, history: Array, var: str) -> float:
        """The reference level ``X_ref`` an intervention on ``var`` is measured against."""
        rows = self._denoise(np.asarray(history, dtype=np.float64))
        return float(rows[-_REFERENCE_WINDOW:, self.names.index(var)].mean())

    def delta_for_value(self, history: Array, var: str, value: float) -> float:
        """Percent change that turns ``do(var = X_ref * (1 + d))`` into ``do(var = value)``."""
        ref = self.reference(history, var)
        return 100.0 * (value / ref - 1.0) if ref else 0.0

    def _disturbances(self, history: Array) -> dict[str, float]:
        """Recent mean one-step residual of each mechanism (in link space), capped."""
        k = self.config.bias_window
        out = {n: 0.0 for n in self.names}
        if k <= 0 or len(history) < self.max_lag + k:
            return out
        idx = {n: i for i, n in enumerate(self.names)}
        rows = range(len(history) - k, len(history))
        for name, mech in self.mechanisms.items():
            feats = np.stack(
                [[history[r - lag, idx[src]] for src, lag in mech.parents] for r in rows]
            )
            actual = history[len(history) - k :, idx[name]]
            pred = mech.predict(feats)
            resid = (
                _logit(actual, self.config.logit_clip) - _logit(pred, self.config.logit_clip)
                if mech.probability
                else actual - pred
            )
            cap = self.config.bias_cap * float(mech.resid.std() or 1.0)
            out[name] = float(np.clip(resid.mean(), -cap, cap))
        return out

    def _denoise(self, rows: Array) -> Array:
        """Apply the training-time sensor smoothing to a block of raw consecutive observations."""
        if not any(self.smoothed):
            return rows
        out = rows.copy()
        mask = np.asarray(self.smoothed)
        out[:, mask] = _ewma(rows[:, mask], self.config.smooth_span)
        return out

    @classmethod
    def fit(
        cls,
        data: DiscoveryData,
        graph: CausalGraph,
        config: ScmConfig | None = None,
        extra_parents: dict[str, list[tuple[str, int]]] | None = None,
    ) -> StructuralCausalModel:
        """Fit every mechanism on ``data`` using the parents found in ``graph``.

        A variable's own past is always included when the graph found autocorrelation, or when the
        lag-1 autocorrelation is strong, since the dynamics depend on it.
        """
        cfg = config or ScmConfig()
        names = data.names
        v = len(names)
        tau = graph.tau_max
        pooled = np.vstack(data.episodes)
        smoothed = tuple(not _is_probability(pooled[:, j]) for j in range(v))
        if cfg.smooth_span > 1:
            mask = np.asarray(smoothed)
            eps = []
            for ep in data.episodes:
                sm = ep.copy()
                sm[:, mask] = _ewma(ep[:, mask], cfg.smooth_span)
                eps.append(sm)
            data = data.with_episodes(eps)
        else:
            smoothed = tuple(False for _ in range(v))
        mat = lagged_matrix(data, tau, standardize=False)
        mechanisms: dict[str, Mechanism] = {}
        for j, name in enumerate(names):
            # A probability / risk score is an output of the state, not a state with memory: its
            # apparent autocorrelation only mirrors the (noisy) sensors it is computed from.
            memoryless = _is_probability(mat[:, j])
            parents = sorted(
                {
                    (e.source, e.lag)
                    for e in graph.parents(name)
                    if e.source in names and not (memoryless and e.source == name)
                }
            )
            if not memoryless and not any(s == name for s, _ in parents):
                ac = np.corrcoef(mat[:, j], mat[:, v + j])[0, 1]
                if abs(ac) > 0.5:
                    parents.append((name, 1))
            for extra in (extra_parents or {}).get(name, []):
                if extra not in parents:
                    parents.append(extra)
            if not parents:
                parents = [(name, 1)]
            cols = [lag * v + names.index(src) for src, lag in parents]
            mechanisms[name] = _fit_mechanism(name, parents, mat[:, cols], mat[:, j], cfg)
        return cls(names, mechanisms, tau, graph, cfg, smoothed)

    # ----------------------------------------------------------------------- simulation
    def simulate(
        self,
        history: Array,
        plans: Sequence[Plan],
        horizon: int = HORIZON_STEPS,
        n_samples: int = 100,
        seed: int = 0,
        noise_scale: float | None = None,
    ) -> Rollout:
        """Roll the model forward ``horizon`` steps for every plan, with shared noise draws.

        ``history`` is the most recent observations ``(L, V)`` (``L >= max_lag``; the last row is
        "now"). An empty plan means no intervention. ``noise_scale`` multiplies the bootstrapped
        residuals (default: ``config.noise_scale``).
        """
        scale = self.config.noise_scale if noise_scale is None else noise_scale
        if len(history) < self.max_lag:
            raise ValueError(f"need at least {self.max_lag} rows of history")
        history = self._denoise(np.asarray(history, dtype=np.float64))
        bias = self._disturbances(history)
        decay = self.config.bias_decay
        held = set(self.config.persistent) & set(self.names)
        v, c, r = len(self.names), len(plans), n_samples
        idx = {n: i for i, n in enumerate(self.names)}
        rng = np.random.default_rng(seed)
        hist: deque[Array] = deque(maxlen=max(self.max_lag, _REFERENCE_WINDOW))
        for row in history[-max(self.max_lag, _REFERENCE_WINDOW) :]:
            hist.append(np.broadcast_to(row[:, None, None], (v, c, r)).copy())
        pending: dict[tuple[int, int], Array] = {}
        out = np.empty((horizon, v, c, r))
        for step in range(horizon):
            noise = {n: scale * rng.choice(m.resid, size=r) for n, m in self.mechanisms.items()}
            new = np.empty((v, c, r))
            for name, mech in self.mechanisms.items():
                if name in held:
                    new[idx[name]] = hist[-1][idx[name]]
                    continue
                feats = np.stack(
                    [hist[-lag][idx[src]].reshape(-1) for src, lag in mech.parents], axis=1
                )
                pred = mech.predict(feats).reshape(c, r)
                shift = bias[name] * decay**step
                if mech.probability:
                    pred = _expit(_logit(pred) + shift + noise[name][None, :])
                else:
                    pred = pred + shift + noise[name][None, :]
                new[idx[name]] = pred
            for p_i, plan in enumerate(plans):
                for k, iv in enumerate(plan):
                    if step < iv.delay:
                        continue
                    key = (p_i, k)
                    if key not in pending:
                        recent = np.mean([h[idx[iv.var], p_i, :] for h in list(hist)[-_REFERENCE_WINDOW:]], axis=0)
                        pending[key] = recent * (1.0 + iv.delta_pct / 100.0)
                    new[idx[iv.var], p_i, :] = pending[key]
            hist.append(new)
            out[step] = new
        return Rollout(out, self.names)

    def risk(
        self, history: Array, plans: Sequence[Plan], horizon: int = HORIZON_STEPS,
        n_samples: int = 100, seed: int = 0,
    ) -> Array:
        """P(failure within ``horizon``) for each plan (shared noise across plans)."""
        return self.simulate(history, plans, horizon, n_samples, seed).failure_probability()

    def summary(self) -> dict[str, Any]:
        """Per-variable fit quality, for diagnostics and the API."""
        return {
            n: {"parents": [f"{s}@{lag}" for s, lag in m.parents], "degree": m.degree,
                "r2": round(m.r2, 3), "logit": m.probability}
            for n, m in self.mechanisms.items()
        }
