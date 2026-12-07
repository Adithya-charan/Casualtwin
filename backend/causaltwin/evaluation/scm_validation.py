"""Validate the fitted SCM against the simulator's true structural equations.

For held-out fault scenarios the machine is paused after an alarm and two things are compared:

* **observational** prediction: the SCM's no-action failure probability vs the simulator's
  (200 forked futures, common random numbers);
* **interventional** prediction: the SCM's ``do(X)`` failure probability vs the simulator's hard
  intervention applied to the same state, for a fixed panel of interventions, including
  correlation traps (which should change nothing).

Run: ``python -m causaltwin.evaluation.scm_validation --json docs/results/scm_validation.json``.
"""

from __future__ import annotations

import argparse
import json
import warnings
from pathlib import Path
from typing import Any

import numpy as np

from causaltwin.discovery.data import prepare
from causaltwin.evaluation.recommend_eval import make_alarming_machine
from causaltwin.scm.model import Intervention, ScmConfig
from causaltwin.simulator import generate_dataset
from causaltwin.simulator.scenarios import HISTORICAL_FAULT_MIX
from causaltwin.twin import TwinModel

PANEL: tuple[tuple[str, float], ...] = (
    ("coolant_pressure", 10.0),
    ("coolant_pressure", 20.0),
    ("load", -10.0),
    ("rpm", -10.0),
    ("lubricant_level", 20.0),
    ("temperature", -20.0),  # trap: no effect expected
    ("vibration", -30.0),  # trap
)
KINDS = ("coolant_degradation", "load_spike")


def _actual(sim_state: Any, var: str | None, delta: float, seed: int) -> float:
    fork = sim_state.fork(seed, 300)
    if var is not None:
        fork.apply_intervention(var, delta)
    return float(fork.rollout(50).failure_probability())


def validate(
    n_scenarios: int = 6,
    seed: int = 0,
    train_episodes: int = 8,
    train_steps: int = 700,
    scm_config: ScmConfig | None = None,
) -> dict[str, Any]:
    """Train a twin on one history and score it on fresh faulty machines."""
    warnings.filterwarnings("ignore")
    ds = generate_dataset(train_episodes, train_steps, seed=3, kind_weights=HISTORICAL_FAULT_MIX)
    twin = TwinModel.train(prepare(ds.data), scm_config=scm_config, n_graph_boot=0, n_scm_boot=3, seed=seed)
    rows: list[dict[str, Any]] = []
    for i in range(n_scenarios):
        kind = KINDS[i % len(KINDS)]
        sim = make_alarming_machine(900 + seed * 100 + i, kind, 0.9, alert=0.4)
        if sim is None:
            continue
        hist = twin.history(sim.dataframe())
        plans = [(), *[(Intervention(v, d),) for v, d in PANEL]]
        pred = twin.scm.risk(hist, plans, n_samples=200, seed=5)
        actual = [_actual(sim, None, 0.0, 11)] + [_actual(sim, v, d, 11) for v, d in PANEL]
        rows.append(
            {
                "kind": kind,
                "no_action": {"predicted": float(pred[0]), "actual": actual[0]},
                "interventions": [
                    {"var": v, "delta_pct": d, "predicted": float(pred[j + 1]), "actual": actual[j + 1]}
                    for j, (v, d) in enumerate(PANEL)
                ],
            }
        )
    obs_err = [abs(r["no_action"]["predicted"] - r["no_action"]["actual"]) for r in rows]
    per: dict[str, list[float]] = {}
    effect_err: dict[str, list[float]] = {}
    for r in rows:
        base_p, base_a = r["no_action"]["predicted"], r["no_action"]["actual"]
        for it in r["interventions"]:
            key = f"{it['var']} {it['delta_pct']:+.0f}%"
            per.setdefault(key, []).append(abs(it["predicted"] - it["actual"]))
            effect_err.setdefault(key, []).append(abs((it["predicted"] - base_p) - (it["actual"] - base_a)))
    trap_keys = [k for k in effect_err if k.startswith(("temperature", "vibration"))]
    return {
        "n_scenarios": len(rows),
        "observational_mae": float(np.mean(obs_err)) if obs_err else None,
        "interventional_mae": float(np.mean([e for v in per.values() for e in v])) if per else None,
        "effect_mae": float(np.mean([e for v in effect_err.values() for e in v])) if effect_err else None,
        "trap_effect_mae": float(np.mean([e for k in trap_keys for e in effect_err[k]])) if trap_keys else None,
        "per_intervention_mae": {k: float(np.mean(v)) for k, v in per.items()},
        "per_intervention_effect_mae": {k: float(np.mean(v)) for k, v in effect_err.items()},
        "scenarios": rows,
        "note": (
            "Predicted = SCM do-operator failure probability; actual = simulator hard intervention on "
            "the same state, 300 shared-noise futures. effect_mae compares the *change* from no action."
        ),
    }


def main() -> None:
    """CLI entry point."""
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--scenarios", type=int, default=6)
    ap.add_argument("--seed", type=int, default=0)
    ap.add_argument("--train-episodes", type=int, default=30)
    ap.add_argument("--train-steps", type=int, default=1000)
    ap.add_argument("--json", type=Path, default=None)
    args = ap.parse_args()
    result = validate(args.scenarios, args.seed, args.train_episodes, args.train_steps)
    summary = {k: v for k, v in result.items() if k != "scenarios"}
    print(json.dumps(summary, indent=2))
    if args.json:
        args.json.parent.mkdir(parents=True, exist_ok=True)
        args.json.write_text(json.dumps(result, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
