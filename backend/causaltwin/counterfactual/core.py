"""Counterfactuals on a fitted structural causal model: abduction -> action -> prediction.

Given an *observed* trajectory, :func:`abduct` infers the noise each mechanism needed at every step
(observed minus mechanism output, in link space for probability nodes). :func:`counterfactual`
then replays "this exact run" from a branch time ``t`` with a different plan: exogenous (held)
nodes keep their observed values, interventions are applied from ``t + 1``, and every other node
is rolled forward with the *same* inferred noise. After the last observed step the noise is zero,
so the tail is the model's expected continuation rather than a fresh random draw.

With an empty plan the counterfactual reproduces the observation exactly, which is the basic
correctness property tested in ``tests/test_counterfactual.py``.
"""

from __future__ import annotations

from collections import deque
from collections.abc import Sequence
from dataclasses import dataclass

import numpy as np
from numpy.typing import NDArray

from causaltwin.scm.model import (
    _REFERENCE_WINDOW,
    Plan,
    StructuralCausalModel,
    _expit,
    _logit,
)

Array = NDArray[np.float64]


@dataclass
class Abduction:
    """Observed (de-noised) rows and the inferred noise of every mechanism."""

    observed: Array  # (n, V) de-noised, the state the model reasons about
    noise: Array  # (n, V) link-space noise; zero for held nodes and the first ``max_lag`` rows
    names: tuple[str, ...]

    @property
    def n(self) -> int:
        """Number of observed steps (the failure time is ``n - 1``)."""
        return int(self.observed.shape[0])


def abduct(scm: StructuralCausalModel, rows: Array) -> Abduction:
    """Infer the noise terms that reproduce ``rows`` exactly under ``scm``."""
    obs = scm._denoise(np.asarray(rows, dtype=np.float64))
    n, v = obs.shape
    lag = scm.max_lag
    if n <= lag + 1:
        raise ValueError(f"need more than {lag + 1} observed rows to abduct noise")
    idx = {name: i for i, name in enumerate(scm.names)}
    held = set(scm.config.persistent) & set(scm.names)
    noise = np.zeros((n, v))
    clip = scm.config.logit_clip
    for name, mech in scm.mechanisms.items():
        if name in held:
            continue
        feats = np.stack([obs[lag - lg : n - lg, idx[src]] for src, lg in mech.parents], axis=1)
        pred = mech.predict(feats)
        actual = obs[lag:, idx[name]]
        resid = _logit(actual, clip) - _logit(pred, clip) if mech.probability else actual - pred
        noise[lag:, idx[name]] = resid
    return Abduction(obs, noise, scm.names)


def counterfactual(
    scm: StructuralCausalModel,
    ab: Abduction,
    t_branch: int,
    plans: Sequence[Plan],
    extra_steps: int = 0,
) -> Array:
    """Counterfactual paths for steps ``t_branch + 1 .. n - 1 + extra_steps``.

    Returns an array ``(steps, V, len(plans))``. ``t_branch`` is the last step that stays as
    observed; the first altered step is ``t_branch + 1``. An empty plan is the replayed factual.
    """
    n = ab.n
    lag = scm.max_lag
    if not lag <= t_branch <= n - 2:
        raise ValueError(f"t_branch must be within [{lag}, {n - 2}]")
    held = set(scm.config.persistent) & set(scm.names)
    idx = {name: i for i, name in enumerate(scm.names)}
    v, c = len(scm.names), len(plans)
    window = max(lag, _REFERENCE_WINDOW)
    hist: deque[Array] = deque(maxlen=window)
    for s in range(max(0, t_branch - window + 1), t_branch + 1):
        hist.append(np.repeat(ab.observed[s][:, None], c, axis=1))
    pending: dict[tuple[int, int], float] = {}
    total = n - 1 + extra_steps - t_branch
    out = np.empty((total, v, c))
    for k in range(total):
        s = t_branch + 1 + k
        new = np.empty((v, c))
        for name, mech in scm.mechanisms.items():
            j = idx[name]
            if name in held:
                new[j] = ab.observed[min(s, n - 1), j]
                continue
            feats = np.stack([hist[-lg][idx[src]] for src, lg in mech.parents], axis=1)
            pred = mech.predict(feats)
            u = ab.noise[s, j] if s < n else 0.0
            new[j] = _expit(_logit(pred, scm.config.logit_clip) + u) if mech.probability else pred + u
        for p_i, plan in enumerate(plans):
            for q, iv in enumerate(plan):
                if k < iv.delay:
                    continue
                if (p_i, q) not in pending:
                    ref = np.mean([h[idx[iv.var], p_i] for h in list(hist)[-_REFERENCE_WINDOW:]])
                    pending[(p_i, q)] = float(ref) * (1.0 + iv.delta_pct / 100.0)
                new[idx[iv.var], p_i] = pending[(p_i, q)]
        hist.append(new)
        out[k] = new
    return out
