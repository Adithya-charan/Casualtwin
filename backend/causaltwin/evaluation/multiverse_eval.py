"""Multiverse branch fidelity: model counterfactual risk path vs the simulator's, same plan, same state.

For each incident the machine is snapshotted at ``T - lead`` (``T`` = first step with risk >= 0.8);
the cheapest safe fix at that moment (the one the Preventability Window would pick) and the
SHAP-style "cool the machine" fix are replayed (a) as model counterfactuals with the noise inferred
from the observed run and (b) on forks of the simulator averaged over fresh noise. Reported: mean
absolute error of the ``failure_prob`` path over the branch (lower is better), per plan type.
The two use different noise, so part of the gap is irreducible run-to-run variation.
"""

from __future__ import annotations

import argparse
import json
import warnings
from pathlib import Path
from typing import Any

import numpy as np

from causaltwin.counterfactual import abduct, counterfactual
from causaltwin.counterfactual.multiverse import fidelity
from causaltwin.counterfactual.preventability import best_at, candidates, failure_step_of
from causaltwin.scm.model import Intervention
from causaltwin.simulator import FactorySimulator
from causaltwin.simulator.spec import TARGET


def run(twin: object, kind: str, severity: float, seed: int, lead: int, n_roll: int) -> dict[str, Any] | None:
    """Fidelity numbers for one incident (None if the run never fails)."""
    names = list(twin.names)  # type: ignore[attr-defined]
    probe = FactorySimulator(seed=seed)
    probe.inject_fault(kind, 150, severity)
    rows = probe.run(900)[names].to_numpy(float)
    T = failure_step_of(rows, names)
    if rows[T, names.index(TARGET)] < 0.8 or T - lead < 12:
        return None
    scm = twin.scm  # type: ignore[attr-defined]
    ab = abduct(scm, rows[: T + 1])
    tb = T - lead
    fix, _ = best_at(scm, ab, tb, candidates(), 0.3)
    plans = {"safe fix": fix.plan, "shap-style": (Intervention("temperature", -20.0),)}
    sim = FactorySimulator(seed=seed)
    sim.inject_fault(kind, 150, severity)
    sim.run(tb + 1)
    j = names.index(TARGET)
    out: dict[str, Any] = {"kind": kind, "seed": seed, "T": T, "branch_step": tb}
    for name, plan in plans.items():
        if plan is None:
            continue
        model = counterfactual(scm, ab, tb, [plan], extra_steps=0)[:, j, 0]
        child = sim.fork(7, n_roll)
        for iv in plan:
            child.apply_intervention(iv.var, iv.delta_pct, force=True)
        truth = child.rollout(len(model)).mean_series(TARGET)
        out[name] = {"plan": f"{plan[0].var} {plan[0].delta_pct:+g}%", "mae": fidelity(model.tolist(), truth.tolist()),
                     "model_peak": float(model.max()), "true_peak": float(truth.max())}
    return out


def main() -> None:
    """Run and summarise."""
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--n", type=int, default=6)
    ap.add_argument("--lead", type=int, default=12)
    ap.add_argument("--rollouts", type=int, default=48)
    ap.add_argument("--json", type=Path, default=None)
    args = ap.parse_args()
    warnings.filterwarnings("ignore")
    from causaltwin.api.service import TwinService

    svc = TwinService()
    svc.train()
    assert svc.twin is not None
    results = []
    for k in range(args.n):
        r = run(svc.twin, "coolant_degradation", 0.8 + 0.1 * (k % 3), 40 + k, args.lead, args.rollouts)
        if r:
            results.append(r)
            print(r, flush=True)
    summary: dict[str, Any] = {"incidents": len(results), "lead_steps": args.lead,
                               "note": "MAE of the failure_prob path, model counterfactual vs simulator mean; different noise."}
    for name in ("safe fix", "shap-style"):
        v = [r[name]["mae"] for r in results if name in r]
        summary[name] = {"n": len(v), "mean_mae": float(np.mean(v)) if v else None}
    print(json.dumps(summary, indent=1))
    if args.json:
        args.json.write_text(json.dumps({"summary": summary, "incidents": results}, indent=1), encoding="utf-8")


if __name__ == "__main__":
    main()
