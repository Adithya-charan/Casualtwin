"""Structural equations of the factory simulator.

Each mechanism returns the *target* (steady-state value) of one variable as a function of its
lagged parents. ``g(var, lag)`` reads ``var`` at ``t - lag``. The engine turns targets into
dynamics (relaxation + noise + faults), see :mod:`causaltwin.simulator.engine`.

Every parent read goes through ``g`` so tests can trace the real dependency structure and compare
it against the declared DAG in :mod:`causaltwin.simulator.spec`.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

import numpy as np
from numpy.typing import NDArray

from causaltwin.simulator.spec import EVENT, HORIZON_STEPS, TARGET

FloatArray = NDArray[np.floating[Any]]
Getter = Callable[[str, int], FloatArray]
#: ``(g, time_with_phase) -> target``; the time argument is only used by exogenous seasonality.
Mechanism = Callable[[Getter, float], "FloatArray | float"]

DAILY_PERIOD_STEPS = 1440.0


def _arr(x: Any) -> FloatArray:
    """Narrow a numpy expression to a float array (numpy's operator stubs return ``Any``)."""
    return np.asarray(x, dtype=np.float64)


def _ambient_temp(g: Getter, tp: float) -> float:
    return 25.0 + 4.0 * float(np.sin(2.0 * np.pi * tp / DAILY_PERIOD_STEPS))


def _coolant_pressure(g: Getter, tp: float) -> FloatArray:
    return 4.0 - 0.02 * (g("ambient_temp", 1) - 25.0)


def _coolant_flow(g: Getter, tp: float) -> FloatArray:
    return 12.0 * np.sqrt(np.maximum(g("coolant_pressure", 1), 0.1) / 4.0)


def _load(g: Getter, tp: float) -> float:
    return 1.0


def _rpm(g: Getter, tp: float) -> FloatArray:
    return 1500.0 - 60.0 * (g("load", 1) - 1.0)


def _lubricant_level(g: Getter, tp: float) -> float:
    return 80.0


def _bearing_wear(g: Getter, tp: float) -> FloatArray:
    wear = (
        0.20
        + 0.35 * (g("load", 1) - 1.0)
        - 0.004 * (g("lubricant_level", 2) - 80.0)
        + 0.012 * (g("motor_current", 2) - 50.0)
    )
    return _arr(np.maximum(wear, 0.0))


def _motor_current(g: Getter, tp: float) -> FloatArray:
    pressure = g("coolant_pressure", 2)
    return _arr(
        50.0
        + 14.0 * (g("load", 1) - 1.0)
        + 0.008 * (g("rpm", 1) - 1500.0)
        - 9.0 * (pressure - 4.0)
        + 10.0 * np.maximum(0.0, 3.7 - pressure) ** 2  # overload gets worse below ~3.7 bar
        + 0.25 * (g("ambient_temp", 1) - 25.0)
    )


def _temperature(g: Getter, tp: float) -> FloatArray:
    return _arr(
        60.0
        + 1.6 * (g("motor_current", 2) - 50.0)
        - 1.2 * (g("coolant_flow", 1) - 12.0)
        + 0.7 * (g("ambient_temp", 2) - 25.0)
    )


def _vibration(g: Getter, tp: float) -> FloatArray:
    wear = g("bearing_wear", 1)
    return _arr(
        2.0
        + 5.0 * (wear - 0.2)
        + 0.0012 * (g("rpm", 1) - 1500.0)
        + 6.0 * np.maximum(0.0, wear - 0.35) ** 2
    )


def _acoustic_noise(g: Getter, tp: float) -> FloatArray:
    return 70.0 + 4.0 * (g("vibration", 1) - 2.0) + 0.01 * (g("rpm", 2) - 1500.0)


def _power_draw(g: Getter, tp: float) -> FloatArray:
    return 30.0 + 0.55 * (g("motor_current", 1) - 50.0) + 0.012 * (g("rpm", 1) - 1500.0)


# Failure-risk model coefficients. Calibrated so a healthy machine sits at well under 1% risk, an
# established coolant fault (severity 0.8) at ~85%, and a +7% coolant-pressure fix brings that
# to roughly 30-50% depending on how much bearing wear has already built up.
RISK_INTERCEPT = -7.0
RISK_W_CURRENT = 3.8
RISK_W_WEAR = 0.9


def _failure_prob_logit(g: Getter, tp: float) -> FloatArray:
    """Logit of the failure probability (the engine applies the sigmoid and logit noise)."""
    z_current = (g("motor_current", 2) - 50.0) / 5.0
    z_wear = (g("bearing_wear", 3) - 0.2) / 0.1
    return RISK_INTERCEPT + RISK_W_CURRENT * z_current + RISK_W_WEAR * z_wear


def _failure_event_hazard(g: Getter, tp: float) -> FloatArray:
    """Per-step hazard such that a constant risk ``p`` gives P(failure in H steps) = p."""
    p = np.clip(g(TARGET, 1), 0.0, 1.0 - 1e-9)
    return 1.0 - (1.0 - p) ** (1.0 / HORIZON_STEPS)


MECHANISMS: dict[str, Mechanism] = {
    "ambient_temp": _ambient_temp,
    "coolant_pressure": _coolant_pressure,
    "coolant_flow": _coolant_flow,
    "load": _load,
    "rpm": _rpm,
    "lubricant_level": _lubricant_level,
    "bearing_wear": _bearing_wear,
    "motor_current": _motor_current,
    "temperature": _temperature,
    "vibration": _vibration,
    "acoustic_noise": _acoustic_noise,
    "power_draw": _power_draw,
    TARGET: _failure_prob_logit,
    EVENT: _failure_event_hazard,
}
