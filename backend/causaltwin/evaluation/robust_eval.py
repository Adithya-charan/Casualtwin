"""Standard vs robust-across-graphs recommendations, both applied to the true simulator.

For each incident the standard top executable plan and the robust plan are verified with
``verify`` (400 rollouts). Reported: failure prevented rate, mean cost, share of incidents where
the two plans differ, and the standard plan's mean robustness (share of graph variants in which it
clears the threshold).

Run from ``backend/``: ``python -m causaltwin.evaluation.robust_eval --json ../docs/results/robust.json``
"""

from __future__ import annotations

import argparse
import json
import warnings
from pathlib import Path
from typing import Any

import numpy as np

from causaltwin.evaluation.recommend_eval import make_alarming_machine
from causaltwin.evaluation.verify import Action, verify
from causaltwin.recommender.robust import build_variants, robust_recommend

KINDS = ("coolant_degradation", "load_spike", "bearing_wear_acceleration")


def main() -> None:
    """Run the comparison."""
    ap = argparse.ArgumentParser()
    ap.add_argument("--per-kind", type=int, default=8)
    ap.add_argument("--json", type=Path, default=None)
    args = ap.parse_args()
    warnings.filterwarnings("ignore")
    from causaltwin.api.service import TwinService

    svc = TwinService()
    svc.train()
    twin = svc.twin
    assert twin is not None
    variants = build_variants(twin)
    rows: list[dict[str, Any]] = []
    for kind in KINDS:
        for s in range(args.per_kind):
            sim = make_alarming_machine(700 + s, kind, 0.6 + 0.05 * (s % 5))
            if sim is None:
                continue
            hist = twin.history(sim.dataframe())
            std = twin.recommend(hist, 0.3, 1, refute=False, guard=False)
            rec = std.recommendations[0] if std.recommendations else None
            out = robust_recommend(twin, hist, variants, 0.3, standard_plan=rec.plan if rec else None)
            row: dict[str, Any] = {"kind": kind, "seed": 700 + s, "same_plan": out["same_plan"], "no_robust_everywhere": out["no_plan_robust_everywhere"]}
            for label, view in (("standard", out["standard"]), ("robust", out["robust"])):
                if view is None:
                    row[label] = None
                    continue
                res = verify(sim, [Action(p["var"], p["delta_pct"]) for p in view["plan"]], n_rollouts=400)
                row[label] = {"plan": view["label"], "cost": view["cost"], "robustness": view["robustness"],
                              "true_risk": res.failure_probability, "prevented": bool(res.failure_probability < 0.3)}
            rows.append(row)
            print(kind, s, row["standard"] and row["standard"]["plan"], "|", row["robust"] and row["robust"]["plan"], flush=True)
    both = [r for r in rows if r["standard"] and r["robust"]]

    def rate(label: str, src: list[dict[str, Any]]) -> float:
        return float(np.mean([r[label]["prevented"] for r in src])) if src else float("nan")

    summary = {
        "incidents": len(rows),
        "with_both_plans": len(both),
        "prevented_standard": rate("standard", both),
        "prevented_robust": rate("robust", both),
        "mean_cost_standard": float(np.mean([r["standard"]["cost"] for r in both])) if both else None,
        "mean_cost_robust": float(np.mean([r["robust"]["cost"] for r in both])) if both else None,
        "plans_differ": sum(not r["same_plan"] for r in both),
        "standard_mean_robustness": float(np.mean([r["standard"]["robustness"] for r in both])) if both else None,
        "no_robust_plan": sum(r["robust"] is None for r in rows),
        "variants": len(variants),
    }
    print(json.dumps(summary, indent=1))
    if args.json:
        args.json.write_text(json.dumps({"summary": summary, "rows": rows}, indent=1), encoding="utf-8")


if __name__ == "__main__":
    main()
