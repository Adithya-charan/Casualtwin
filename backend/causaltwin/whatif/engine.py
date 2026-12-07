"""What-if simulator: ``do(X = x)`` propagated through the structural model over a horizon."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

import numpy as np
from numpy.typing import NDArray

from causaltwin.discovery.graph import CausalGraph
from causaltwin.recommender.constraints import SideEffect, side_effects, unsafe_plans
from causaltwin.scm.model import Intervention, Plan, StructuralCausalModel
from causaltwin.scm.uncertainty import Band, band, risk_matrix
from causaltwin.simulator.spec import HORIZON_STEPS, TARGET
from causaltwin.whatif.effects import VariableEffect, effect_report

Array = NDArray[np.float64]
#: Variables returned by default (everything a dashboard would plot).
DEFAULT_VARIABLES = (
    "coolant_pressure", "coolant_flow", "load", "rpm", "lubricant_level", "bearing_wear",
    "motor_current", "temperature", "vibration", "acoustic_noise", "power_draw", TARGET,
)


@dataclass
class VariableTrajectory:
    """Predicted path of one variable with and without the intervention."""

    var: str
    baseline: list[float]
    intervened: list[float]
    low: list[float]  # 10th percentile of the intervened path over noise samples
    high: list[float]  # 90th percentile

    def to_dict(self) -> dict[str, Any]:
        """JSON-friendly form."""
        return {
            "var": self.var,
            "baseline": [round(x, 5) for x in self.baseline],
            "intervened": [round(x, 5) for x in self.intervened],
            "low": [round(x, 5) for x in self.low],
            "high": [round(x, 5) for x in self.high],
        }


@dataclass
class WhatIfResult:
    """Predicted downstream effect of an intervention plan."""

    plan: Plan
    horizon: int
    baseline_risk: Band
    risk: Band
    delta: float  # risk - baseline_risk (negative = improvement)
    trajectories: dict[str, VariableTrajectory]
    cumulative_baseline: list[float]
    cumulative_intervened: list[float]
    side_effects: list[SideEffect] = field(default_factory=list)
    safe: bool = True
    effects: list[VariableEffect] = field(default_factory=list)

    #: Stated with every result: what kind of prediction this is and what it assumes.
    ASSUMPTIONS = (
        "Interventional prediction: the model applies do(X) to a structural model fitted from observational data.",
        "Valid only if the learned graph has no important missing edges or unobserved confounders.",
        "Direct/indirect labels come from learned graph routes; effect sizes come from the simulation.",
    )

    def to_dict(self) -> dict[str, Any]:
        """JSON-friendly form."""
        return {
            "actions": [
                {"var": iv.var, "delta_pct": iv.delta_pct, "delay": iv.delay} for iv in self.plan
            ],
            "horizon": self.horizon,
            "baseline_risk": self.baseline_risk.to_dict(),
            "risk": self.risk.to_dict(),
            "delta": self.delta,
            "trajectories": {k: v.to_dict() for k, v in self.trajectories.items()},
            "cumulative_baseline": [round(x, 5) for x in self.cumulative_baseline],
            "cumulative_intervened": [round(x, 5) for x in self.cumulative_intervened],
            "side_effects": [s.to_dict() for s in self.side_effects[:6]],
            "safe": self.safe,
            "prediction_type": "interventional",
            "assumptions": list(self.ASSUMPTIONS),
            "effects": [e.to_dict() for e in self.effects],
        }


def run_whatif(
    scm: StructuralCausalModel,
    history: Array,
    plan: Plan,
    horizon: int = HORIZON_STEPS,
    models: list[StructuralCausalModel] | None = None,
    n_samples: int = 200,
    variables: tuple[str, ...] = DEFAULT_VARIABLES,
    seed: int = 7,
    graph: CausalGraph | None = None,
) -> WhatIfResult:
    """Simulate ``plan`` against doing nothing and summarise trajectories, risk and side effects."""
    roll = scm.simulate(history, [(), plan], horizon=horizon, n_samples=n_samples, seed=seed)
    risk = roll.failure_probability()
    cum = roll.cumulative_failure()
    trajectories: dict[str, VariableTrajectory] = {}
    for var in variables:
        if var not in roll.names:
            continue
        series = roll.series(var)  # (horizon, plans, samples)
        lo, hi = np.quantile(series[:, 1, :], [0.1, 0.9], axis=1)
        trajectories[var] = VariableTrajectory(
            var,
            [float(x) for x in series[:, 0, :].mean(axis=1)],
            [float(x) for x in series[:, 1, :].mean(axis=1)],
            [float(x) for x in lo],
            [float(x) for x in hi],
        )
    if models:
        m = risk_matrix(models, history, [(), plan], n_samples=40, seed=seed)
        base_band = band(float(risk[0]), m[:, 0])
        risk_band = band(float(risk[1]), m[:, 1])
    else:
        base_band = Band(float(risk[0]), float(risk[0]), float(risk[0]))
        risk_band = Band(float(risk[1]), float(risk[1]), float(risk[1]))
    return WhatIfResult(
        plan=plan,
        horizon=horizon,
        baseline_risk=base_band,
        risk=risk_band,
        delta=float(risk[1] - risk[0]),
        trajectories=trajectories,
        cumulative_baseline=[float(x) for x in cum[:, 0]],
        cumulative_intervened=[float(x) for x in cum[:, 1]],
        side_effects=side_effects(roll, 1),
        safe=not bool(unsafe_plans(roll)[1]),
        effects=effect_report(roll, plan, graph) if graph is not None else [],
    )


def single(var: str, delta_pct: float, delay: int = 0) -> Plan:
    """Convenience constructor for a one-action plan."""
    return (Intervention(var, delta_pct, delay),)
