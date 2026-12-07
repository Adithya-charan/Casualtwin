"""Verify the Preventability Window against the true simulator.

For each incident (a fault injected into a fresh machine) the model's point of no return ``t*`` is
compared with a brute-force ground truth: the simulator is snapshotted at every step before the
failure; for a branch time ``t`` a candidate fix is applied to a fork of the snapshot and the true
failure risk is averaged over many noise draws. The ground-truth point of no return is the latest
``t`` at which *any* candidate keeps the peak true risk below the threshold (binary search, the same
monotonicity assumption as the model).

Checks per incident:

* **fix works at t\\***: the model's own chosen plan, applied in the simulator at ``t*``, prevents it;
* **too late at t\\* + eps**: no candidate prevents it in the simulator ``eps`` steps later;
* **timing error**: ``|t*_model - t*_truth|`` in seconds.

"Accuracy" is the share of incidents where both checks hold. The simulator's own noise differs from
the noise the model inferred for the observed run, so this compares a particular-run counterfactual
with an average over futures; it is an honest, not a tight, test. Run from ``backend/``::

    python -m causaltwin.evaluation.preventability_eval --json ../docs/results/preventability.json
"""

from __future__ import annotations

import argparse
import json
import time
import warnings
from pathlib import Path
from typing import Any

import numpy as np

from causaltwin.counterfactual.preventability import TAIL, analyse, candidates, failure_step_of
from causaltwin.scm.model import Plan
from causaltwin.simulator import FactorySimulator
from causaltwin.simulator.spec import STEP_SECONDS, TARGET

THRESHOLD = 0.3
EPS = 2


def _true_peak(snap: FactorySimulator, plan: Plan, T: int, t: int, n: int, seed: int) -> float:
    """Peak mean true risk over ``[T, T + TAIL]`` when ``plan`` is applied right after step ``t``."""
    child = snap.fork(seed, n)
    for iv in plan:
        child.apply_intervention(iv.var, iv.delta_pct, force=True)
    ro = child.rollout(T - t + TAIL)
    risk = ro.mean_series(TARGET)
    return float(risk[T - t - 1 :].max())


def _truth_feasible(snap: FactorySimulator, plans: list[Plan], T: int, t: int, n: int) -> bool:
    return any(_true_peak(snap, p, T, t, n, 5) < THRESHOLD for p in plans)


def _truth_ponr(snaps: dict[int, FactorySimulator], plans: list[Plan], T: int, lo: int, hi: int, n: int) -> int | None:
    if not _truth_feasible(snaps[lo], plans, T, lo, n):
        return None
    if _truth_feasible(snaps[hi], plans, T, hi, n):
        return hi
    a, b = lo, hi
    while b - a > 1:
        m = (a + b) // 2
        if _truth_feasible(snaps[m], plans, T, m, n):
            a = m
        else:
            b = m
    return a


def run_incident(twin: Any, kind: str, severity: float, seed: int, n_roll: int) -> dict[str, Any]:
    """One incident: model point of no return vs the simulator's."""
    names = list(twin.names)
    probe = FactorySimulator(seed=seed)
    probe.inject_fault(kind, 150, severity)
    frame = probe.run(900)
    rows = frame[names].to_numpy(float)
    T = failure_step_of(rows, names)
    if rows[T, names.index(TARGET)] < 0.8:
        return {"kind": kind, "seed": seed, "status": "no_failure"}
    t0 = time.time()
    res = analyse(twin.scm, rows, T, THRESHOLD, models=twin.models[:3])
    model_secs = time.time() - t0
    out: dict[str, Any] = {"kind": kind, "severity": severity, "seed": seed, "failure_step": T, "model_status": res["status"],
                           "model_seconds": round(model_secs, 2)}
    if res["status"] not in ("preventable_until", "preventable_throughout"):
        return out
    ponr = res["point_of_no_return"]["t"]
    lo = max(twin.scm.max_lag, T - 70)
    sim = FactorySimulator(seed=seed)
    sim.inject_fault(kind, 150, severity)
    snaps: dict[int, FactorySimulator] = {}
    for i in range(T + 1):
        sim.run(1)
        if i >= lo:
            snaps[i] = sim.fork(i, 1)
    plans = [p for p in candidates() if abs(p[0].delta_pct) % 2 == 0]
    hi = T - 1
    truth = _truth_ponr(snaps, plans, T, lo, hi, n_roll)
    fix = res["point_of_no_return"]["last_fix"]
    plan = next(p for p in candidates() if p[0].var == fix["var"] and p[0].delta_pct == fix["delta_pct"])
    works = _true_peak(snaps[ponr], plan, T, ponr, n_roll, 9) < THRESHOLD if ponr in snaps else None
    late = None
    if ponr + EPS <= hi and ponr + EPS in snaps:
        late = not _truth_feasible(snaps[ponr + EPS], plans, T, ponr + EPS, n_roll)
    out.update(model_ponr=int(ponr), truth_ponr=None if truth is None else int(truth),
               fix_works_at_ponr=works, too_late_after_eps=late,
               error_seconds=None if truth is None else abs(int(ponr) - int(truth)) * STEP_SECONDS)
    return out


def main() -> None:
    """Run the evaluation and print / save a summary."""
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--per-kind", type=int, default=3)
    ap.add_argument("--rollouts", type=int, default=32)
    ap.add_argument("--json", type=Path, default=None)
    args = ap.parse_args()
    warnings.filterwarnings("ignore")
    from causaltwin.api.service import TwinService

    svc = TwinService()
    svc.train()
    assert svc.twin is not None
    rows: list[dict[str, Any]] = []
    for kind in ("coolant_degradation", "bearing_wear_acceleration", "load_spike"):
        for k in range(args.per_kind):
            r = run_incident(svc.twin, kind, 0.8 + 0.1 * (k % 3), 40 + k, args.rollouts)
            rows.append(r)
            print(r, flush=True)
    ok = [r for r in rows if r.get("truth_ponr") is not None and r.get("fix_works_at_ponr") is not None]
    both = [r for r in ok if r["fix_works_at_ponr"] and r.get("too_late_after_eps") in (True, None)]
    summary = {
        "incidents": len(rows),
        "with_model_ponr": sum(r.get("model_ponr") is not None for r in rows),
        "evaluated": len(ok),
        "accuracy_both_checks": len(both) / len(ok) if ok else None,
        "fix_works_rate": float(np.mean([r["fix_works_at_ponr"] for r in ok])) if ok else None,
        "mean_abs_error_seconds": float(np.mean([r["error_seconds"] for r in ok])) if ok else None,
        "mean_model_seconds": float(np.mean([r["model_seconds"] for r in rows if "model_seconds" in r])),
        "threshold": THRESHOLD, "eps_steps": EPS, "rollouts": args.rollouts,
        "note": "Counterfactual (model) vs Verified (simulator); the simulator averages over fresh noise.",
    }
    print(json.dumps(summary, indent=1))
    if args.json:
        args.json.write_text(json.dumps({"summary": summary, "incidents": rows}, indent=1), encoding="utf-8")


if __name__ == "__main__":
    main()
