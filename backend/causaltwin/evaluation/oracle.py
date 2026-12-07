"""Oracle: exhaustively test single-variable fixes in the *true* simulator.

The oracle knows the real system, so it defines what the best achievable fix is. It is the
yardstick for the causal recommender (does it pick the same variable, is its predicted effect
close to the real one) and the proof that the correlation baseline picked a useless lever.
"""

from __future__ import annotations

from collections.abc import Iterable, Sequence

import pandas as pd

from causaltwin.evaluation.verify import DEFAULT_SEED, Action, verify
from causaltwin.simulator.engine import FactorySimulator
from causaltwin.simulator.spec import ACTIONABLE, HORIZON_STEPS

#: A fix that lowers P(failure) by less than this (absolute) is reported as ineffective.
NEGLIGIBLE_EFFECT = 0.03
#: The +/-1..20% grid of candidate changes (CLAUDE.md section 7.6).
DEFAULT_DELTAS: tuple[int, ...] = tuple(list(range(-20, 0)) + list(range(1, 21)))


def oracle_sweep(
    sim: FactorySimulator,
    variables: Iterable[str] = ACTIONABLE,
    deltas: Sequence[int] = DEFAULT_DELTAS,
    horizon: int = HORIZON_STEPS,
    n_rollouts: int = 200,
    seed: int = DEFAULT_SEED,
) -> pd.DataFrame:
    """True P(failure) for every (variable, delta) single intervention.

    Columns: ``var, delta_pct, failure_probability, risk_reduction, cost``. ``risk_reduction`` is
    relative to doing nothing under the same noise.
    """
    none = verify(sim, [], horizon, n_rollouts, seed).failure_probability
    rows = []
    for var in variables:
        for delta in deltas:
            action = Action(var, float(delta))
            out = verify(sim, [action], horizon, n_rollouts, seed)
            rows.append(
                {
                    "var": var,
                    "delta_pct": float(delta),
                    "failure_probability": out.failure_probability,
                    "risk_reduction": none - out.failure_probability,
                    "cost": action.cost,
                }
            )
    table = pd.DataFrame(rows)
    table.attrs["no_action_probability"] = none
    return table


def best_fix(table: pd.DataFrame, threshold: float = 0.3) -> pd.Series | None:
    """Cheapest single intervention with ``P(failure) < threshold`` (None if none qualifies)."""
    feasible = table[table["failure_probability"] < threshold]
    if feasible.empty:
        return None
    ordered = feasible.assign(abs_delta=feasible["delta_pct"].abs()).sort_values(
        ["cost", "abs_delta", "failure_probability"]
    )
    return ordered.iloc[0].drop("abs_delta")


def lowest_risk_action(table: pd.DataFrame) -> pd.Series:
    """The single intervention with the lowest resulting P(failure), threshold or not."""
    return table.iloc[int(table["failure_probability"].to_numpy().argmin())]


def best_effect_per_variable(table: pd.DataFrame) -> pd.DataFrame:
    """Largest risk reduction achievable on each variable within the swept range."""
    idx = table.groupby("var")["risk_reduction"].idxmax()
    return (
        table.loc[idx]
        .sort_values("risk_reduction", ascending=False)
        .reset_index(drop=True)
    )


def ineffective_variables(table: pd.DataFrame, tol: float = NEGLIGIBLE_EFFECT) -> list[str]:
    """Variables whose best achievable risk reduction is negligible (the "trap" levers)."""
    best = best_effect_per_variable(table)
    return [str(v) for v in best.loc[best["risk_reduction"] < tol, "var"]]
