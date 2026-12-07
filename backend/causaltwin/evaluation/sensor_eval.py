"""Evaluate the Sensor Truth Check on injected scenarios with known ground truth.

Detection: the check sees the last 40 observed rows. A run is *flagged* when some sensor is
``sensor_fault_suspected``. Sensor-fault runs are correct when the injected sensor is flagged;
healthy and *physical*-fault runs must not be flagged.

Recommendation quality: during a coolant-degradation incident a sensor fault is injected. The
recommended plan is computed from (a) the clean history, (b) the faulty history with no check,
(c) the faulty history after imputing suspected sensors; the plan is applied to the *true*
simulator and the share that prevents failure is reported.

Run from ``backend/``::

    python -m causaltwin.evaluation.sensor_eval --json ../docs/results/sensor_truth.json
"""

from __future__ import annotations

import argparse
import json
import warnings
from pathlib import Path
from typing import Any

import numpy as np

from causaltwin.evaluation.verify import Action, verify
from causaltwin.integrity import SensorTruthCheck, apply_imputation
from causaltwin.simulator import FactorySimulator
from causaltwin.simulator.sensors import SENSOR_FAULT_KINDS

SENSORS = ("coolant_pressure", "coolant_flow", "motor_current", "temperature", "vibration", "rpm", "bearing_wear", "power_draw")
PHYSICAL = ("coolant_degradation", "bearing_wear_acceleration", "load_spike", "lubricant_leak")


def _flags(check: SensorTruthCheck, rows: np.ndarray) -> list[str]:
    return [v.var for v in check.check(rows) if v.status == "sensor_fault_suspected"]


def detection(names: list[str], check: SensorTruthCheck, n_seeds: int) -> dict[str, Any]:
    """Confusion counts over healthy, physical and sensor-fault scenarios."""
    res: dict[str, Any] = {"healthy": [0, 0], "physical": [0, 0], "sensor": {k: [0, 0, 0] for k in SENSOR_FAULT_KINDS}}
    for s in range(n_seeds):
        sim = FactorySimulator(seed=200 + s)
        rows = sim.run(200)[names].to_numpy(float)[-40:]
        res["healthy"][0] += bool(_flags(check, rows))
        res["healthy"][1] += 1
        for kind in PHYSICAL:
            sim = FactorySimulator(seed=300 + s)
            sim.inject_fault(kind, 120, 0.9)
            rows = sim.run(200)[names].to_numpy(float)[-40:]
            res["physical"][0] += bool(_flags(check, rows))
            res["physical"][1] += 1
        for kind in SENSOR_FAULT_KINDS:
            for var in SENSORS:
                sim = FactorySimulator(seed=400 + s)
                sim.inject_fault("coolant_degradation", 140, 0.6)  # moving truth makes stuck-at observable
                sim.inject_sensor_fault(var, kind, 150, 0.25)
                rows = sim.run(200)[names].to_numpy(float)[-40:]
                got = _flags(check, rows)
                cell = res["sensor"][kind]
                cell[2] += 1
                cell[0] += var in got
                cell[1] += len(got) - (var in got)
    return res


def recommendation_quality(twin: Any, check: SensorTruthCheck, n_seeds: int) -> dict[str, Any]:
    """Prevention rate of the recommended plan from clean, faulty and corrected histories."""
    names = list(twin.names)
    rates: dict[str, list[float]] = {"clean": [], "faulty": [], "corrected": []}
    rows_out: list[dict[str, Any]] = []
    for s in range(n_seeds):
        for var, kind in (("coolant_pressure", "offset"), ("motor_current", "drift"), ("coolant_pressure", "drift")):
            clean_sim = FactorySimulator(seed=500 + s)
            clean_sim.inject_fault("coolant_degradation", 150, 0.8)
            bad_sim = FactorySimulator(seed=500 + s)
            bad_sim.inject_fault("coolant_degradation", 150, 0.8)
            bad_sim.inject_sensor_fault(var, kind, 150, 0.3)
            clean = clean_sim.run(185)
            bad = bad_sim.run(185)
            raw = bad[names].to_numpy(float)
            fixed = apply_imputation(raw, tuple(names), _full(check, raw))
            hists = {
                "clean": twin.history(clean),
                "faulty": twin.history(bad),
                "corrected": twin.history(bad.assign(**{n: fixed[:, i] for i, n in enumerate(names)})),
            }
            row: dict[str, Any] = {"seed": s, "sensor": var, "kind": kind}
            for label, h in hists.items():
                res = twin.recommend(h, threshold=0.3, top_k=1, refute=False)
                rec = res.recommendations[0] if res.recommendations else None
                if rec is None:
                    rates[label].append(0.0)
                    row[label] = None
                    continue
                out = verify(clean_sim, [Action(iv.var, iv.delta_pct) for iv in rec.plan], n_rollouts=200)
                rates[label].append(float(out.failure_probability < 0.3))
                row[label] = " & ".join(f"{iv.var} {iv.delta_pct:+g}%" for iv in rec.plan)
            rows_out.append(row)
    return {"n": len(rows_out), **{k: float(np.mean(v)) for k, v in rates.items()}, "rows": rows_out}


def _full(check: SensorTruthCheck, raw: np.ndarray) -> list[Any]:
    """Verdicts for the last 40 rows, with row indices shifted to the full history."""
    off = len(raw) - 40
    verdicts = check.check(raw[-40:])
    for v in verdicts:
        v.fix_rows = [r + off for r in v.fix_rows]
    return verdicts


def main() -> None:
    """Run both evaluations."""
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--seeds", type=int, default=3)
    ap.add_argument("--rec-seeds", type=int, default=4)
    ap.add_argument("--json", type=Path, default=None)
    args = ap.parse_args()
    warnings.filterwarnings("ignore")
    from causaltwin.api.service import TwinService

    svc = TwinService()
    svc.train()
    twin = svc.twin
    assert twin is not None
    names = list(twin.names)
    check = SensorTruthCheck.from_twin(twin)
    det = detection(names, check, args.seeds)
    rec = recommendation_quality(twin, check, args.rec_seeds)
    sens = det["sensor"]
    tp = sum(c[0] for c in sens.values())
    n = sum(c[2] for c in sens.values())
    wrong = sum(c[1] for c in sens.values())
    summary = {
        "healthy_runs_flagged": f"{det['healthy'][0]}/{det['healthy'][1]}",
        "physical_runs_flagged_as_sensor_fault": f"{det['physical'][0]}/{det['physical'][1]}",
        "sensor_fault_recall": tp / n,
        "sensor_fault_precision": tp / max(1, tp + wrong + det["healthy"][0] + det["physical"][0]),
        "recall_by_kind": {k: v[0] / v[2] for k, v in sens.items()},
        "wrong_sensor_flags_in_fault_runs": wrong,
        "recommendation_prevented": {k: rec[k] for k in ("clean", "faulty", "corrected", "n")},
        "note": "Injected faults in a simulator. Precision counts healthy, physical-fault and wrong-sensor flags as false positives.",
    }
    print(json.dumps(summary, indent=1))
    if args.json:
        args.json.write_text(json.dumps({"summary": summary, "detection": det, "recommendation": rec}, indent=1), encoding="utf-8")


if __name__ == "__main__":
    main()
