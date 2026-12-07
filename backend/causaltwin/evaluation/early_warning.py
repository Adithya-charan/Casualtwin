"""Measure the early-warning detector over repeated simulations (no claim without this).

For each seed a healthy run and a faulty run (fault injected after a healthy reference window) are
simulated. We report how often a healthy run raises a deviation warning (false-alarm rate) and, for
faulty runs, how many steps before the failure-risk alarm the earliest sensor warning came.

Run: ``python -m causaltwin.evaluation.early_warning --json docs/results/early_warning.json``.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any

import numpy as np

from causaltwin.simulator import FactorySimulator
from causaltwin.whatif.timemachine import SUSTAIN, Z_THRESHOLD, early_warnings

KINDS = ("coolant_degradation", "load_spike", "lubricant_leak", "bearing_wear_acceleration")


def run(n: int = 20, start: int = 300, alert: float = 0.5) -> dict[str, Any]:
    """Simulate ``n`` healthy and ``n`` faulty runs per fault kind."""
    false_alarms = sum(
        bool(early_warnings(FactorySimulator(seed=sd).run(start + 900), start, None)) for sd in range(n)
    )
    per_kind: dict[str, Any] = {}
    for kind in KINDS:
        leads: list[int] = []
        alarmed = 0
        for sd in range(n):
            sim = FactorySimulator(seed=100 + sd)
            sim.inject_fault(kind, start, 0.9)
            frame = sim.run(start + 600)
            hit = frame.loc[frame["failure_prob"] >= alert, "t"]
            if len(hit) == 0:
                continue
            alarmed += 1
            alarm = int(hit.iloc[0])
            warns = early_warnings(frame, start, alarm)
            leads.append(max((w["lead_steps"] for w in warns), default=0))
        per_kind[kind] = {
            "runs_that_alarmed": alarmed,
            "runs": n,
            "runs_with_early_warning": int(sum(x > 0 for x in leads)),
            "median_lead_steps": float(np.median(leads)) if leads else None,
            "leads": leads,
        }
    return {
        "method": f"robust z-score vs a healthy reference window; |z|>={Z_THRESHOLD} for {SUSTAIN} consecutive steps",
        "healthy_runs": n,
        "healthy_runs_with_a_warning": false_alarms,
        "false_alarm_rate": false_alarms / n,
        "by_fault_kind": per_kind,
        "limitations": "One step is one simulated minute. Slow daily ambient swings trigger some false alarms; warnings are sensor deviations, not causal diagnoses.",
    }


def main() -> None:
    """CLI entry point."""
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--runs", type=int, default=20)
    ap.add_argument("--json", type=Path, default=None)
    args = ap.parse_args()
    out = run(args.runs)
    print(json.dumps({k: v for k, v in out.items() if k != "by_fault_kind"}, indent=2))
    for k, v in out["by_fault_kind"].items():
        print(k, {a: b for a, b in v.items() if a != "leads"})
    if args.json:
        args.json.parent.mkdir(parents=True, exist_ok=True)
        args.json.write_text(json.dumps(out, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
