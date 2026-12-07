"""Abduction -> action -> prediction on a linear SCM whose counterfactual is known analytically."""

from __future__ import annotations

import numpy as np
import pytest

from causaltwin.counterfactual import abduct, counterfactual
from causaltwin.discovery.graph import CausalGraph
from causaltwin.scm.model import Intervention, Mechanism, ScmConfig, StructuralCausalModel

A, B, C = 0.8, 0.5, 0.6  # x_t = A x_{t-1} + u ; y_t = C y_{t-1} + B x_{t-1} + v


def _mech(name: str, parents: list[tuple[str, int]], w: list[float]) -> Mechanism:
    k = len(parents)
    return Mechanism(
        name, parents, 1, False, np.zeros(k), np.ones(k), np.full(k, -np.inf), np.full(k, np.inf),
        np.array(w), [], -np.inf, np.inf, np.zeros(1),
    )


def _scm() -> StructuralCausalModel:
    mechs = {
        "x": _mech("x", [("x", 1)], [0.0, A]),
        "y": _mech("y", [("y", 1), ("x", 1)], [0.0, C, B]),
    }
    cfg = ScmConfig(smooth_span=1, persistent=())
    return StructuralCausalModel(("x", "y"), mechs, 1, CausalGraph(("x", "y"), ()), cfg, (False, False))


def _world(n: int = 60, seed: int = 0) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    rng = np.random.default_rng(seed)
    u, v = rng.normal(0, 0.3, n), rng.normal(0, 0.3, n)
    x, y = np.zeros(n), np.zeros(n)
    x[0], y[0] = 5.0, 2.0
    for s in range(1, n):
        x[s] = A * x[s - 1] + u[s]
        y[s] = C * y[s - 1] + B * x[s - 1] + v[s]
    return np.stack([x, y], axis=1), u, v


def test_abduction_recovers_the_true_noise() -> None:
    rows, u, v = _world()
    ab = abduct(_scm(), rows)
    assert np.allclose(ab.noise[1:, 0], u[1:])
    assert np.allclose(ab.noise[1:, 1], v[1:])


def test_empty_plan_reproduces_the_observation() -> None:
    rows, _, _ = _world()
    scm = _scm()
    ab = abduct(scm, rows)
    path = counterfactual(scm, ab, 20, [()])
    assert np.allclose(path[:, :, 0], rows[21:])


def test_intervention_matches_the_analytic_counterfactual() -> None:
    rows, _u, v = _world()
    scm = _scm()
    ab = abduct(scm, rows)
    t, delta = 25, -30.0
    path = counterfactual(scm, ab, t, [(Intervention("x", delta),)])[:, :, 0]
    x_ref = rows[t - 4 : t + 1, 0].mean()
    x_cf = np.empty(len(rows))
    y_cf = np.empty(len(rows))
    x_cf[: t + 1], y_cf[: t + 1] = rows[: t + 1, 0], rows[: t + 1, 1]
    for s in range(t + 1, len(rows)):
        x_cf[s] = x_ref * (1 + delta / 100)  # do(x) holds the value
        y_cf[s] = C * y_cf[s - 1] + B * x_cf[s - 1] + v[s]
    assert np.allclose(path[:, 0], x_cf[t + 1 :])
    assert np.allclose(path[:, 1], y_cf[t + 1 :])


def test_effect_is_zero_before_the_branch_and_tail_uses_zero_noise() -> None:
    rows, _, _ = _world()
    scm = _scm()
    ab = abduct(scm, rows)
    path = counterfactual(scm, ab, 30, [(), (Intervention("x", 10.0),)], extra_steps=5)
    assert path.shape[0] == len(rows) - 1 + 5 - 30
    tail = path[-5:, 0, 0]  # factual x continues deterministically with zero noise
    assert tail[1] == pytest.approx(A * tail[0])


def test_branch_time_is_validated() -> None:
    rows, _, _ = _world()
    scm = _scm()
    ab = abduct(scm, rows)
    with pytest.raises(ValueError):
        counterfactual(scm, ab, len(rows) - 1, [()])
    with pytest.raises(ValueError):
        abduct(scm, rows[:2])
