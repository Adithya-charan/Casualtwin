"""Counterfactual checks against the simulator's true counterfactual.

The simulator is cloned at the branch moment (including its random state), so the clone with an
intervention is the true "same run, different action" outcome. Reported per intervention:

* factual consistency: replaying the abducted noise with no change reproduces the observation;
* non-descendant consistency: variables the graph says cannot be affected stay as observed;
* trajectory error of the model counterfactual, next to the error of assuming no effect.

Run from ``backend/``: ``python -m causaltwin.evaluation.counterfactual_eval --json ../docs/results/counterfactual.json``
"""

from __future__ import annotations

import argparse
import copy
import json
import time
import warnings
from pathlib import Path
from typing import Any

import numpy as np

from causaltwin.counterfactual.core import abduct, counterfactual
from causaltwin.scm.model import Intervention, StructuralCausalModel
from causaltwin.simulator import FactorySimulator
from causaltwin.simulator.spec import TARGET

INTERVENTIONS = (("coolant_pressure", 10.0), ("load", -10.0), ("lubricant_level", 10.0), ("temperature", -15.0))
HORIZON = 20


def descendants(scm: StructuralCausalModel, var: str) -> set[str]:
    """``var`` and everything downstream of it in the fitted model."""
    found = {var}
    changed = True
    while changed:
        changed = False
        for name, mech in scm.mechanisms.items():
            if name not in found and any(src in found for src, _ in mech.parents):
                found.add(name)
                changed = True
    return found


def main() -> None:
    """Run the evaluation."""
    ap = argparse.ArgumentParser()
    ap.add_argument("--seeds", type=int, default=8)
    ap.add_argument("--json", type=Path, default=None)
    args = ap.parse_args()
    warnings.filterwarnings("ignore")
    from causaltwin.api.service import TwinService

    svc = TwinService()
    svc.train()
    twin = svc.twin
    assert twin is not None
    names = list(twin.names)
    scm = twin.scm
    sd = np.maximum(np.concatenate(twin.data.episodes).std(axis=0), 1e-6)
    rows: list[dict[str, Any]] = []
    factual_err, outside_err, millis = [], [], []
    for s in range(args.seeds):
        sim = FactorySimulator(seed=4000 + s)
        sim.inject_fault("coolant_degradation", sim.t + 5, 0.7)
        before = sim.run(90)[names].to_numpy(float)
        clone = copy.deepcopy(sim)
        factual = np.vstack([before, sim.run(HORIZON)[names].to_numpy(float)])
        branch = len(before) - 1
        ab = abduct(scm, factual)
        replay = counterfactual(scm, ab, branch, [()])[:, :, 0]
        factual_err.append(float(np.max(np.abs(replay - ab.observed[branch + 1:]) / sd)))
        for var, delta in INTERVENTIONS:
            other = copy.deepcopy(clone)
            other.apply_intervention(var, delta, force=True)
            truth = other.run(HORIZON)[names].to_numpy(float)
            start = time.perf_counter()
            pred = counterfactual(scm, ab, branch, [(Intervention(var, delta),)])[:, :, 0]
            millis.append(1000 * (time.perf_counter() - start))
            free = [i for i, n in enumerate(names) if n not in descendants(scm, var)]
            outside_err.append(float(np.max(np.abs(pred[:, free] - replay[:, free]) / sd[free])) if free else 0.0)
            observed = factual[branch + 1:]
            j = names.index(TARGET)
            rows.append({
                "seed": s, "var": var, "delta_pct": delta,
                "risk_mae_model": float(np.mean(np.abs(pred[:, j] - truth[:, j]))),
                "risk_mae_no_effect": float(np.mean(np.abs(observed[:, j] - truth[:, j]))),
                "all_vars_nmae_model": float(np.mean(np.abs(pred - truth) / sd)),
                "all_vars_nmae_no_effect": float(np.mean(np.abs(observed - truth) / sd)),
            })
    keys = ("risk_mae_model", "risk_mae_no_effect", "all_vars_nmae_model", "all_vars_nmae_no_effect")
    summary = {
        "data": "synthetic (simulator ground truth)", "seeds": args.seeds, "horizon_steps": HORIZON,
        "factual_consistency_max_error_sd": max(factual_err),
        "non_descendant_max_change_sd": max(outside_err),
        "median_ms_per_counterfactual": float(np.median(millis)),
        "overall": {k: float(np.mean([r[k] for r in rows])) for k in keys},
        "by_intervention": {v: {k: float(np.mean([r[k] for r in rows if r["var"] == v])) for k in keys}
                            for v, _ in INTERVENTIONS},
    }
    print(json.dumps(summary, indent=1))
    if args.json:
        args.json.write_text(json.dumps({"summary": summary, "rows": rows}, indent=1), encoding="utf-8")


if __name__ == "__main__":
    main()
