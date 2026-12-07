"""Fleet Causal Diff: detection of a changed mechanism, false alarms, and transfer to a new machine.

For every ground-truth mechanism that does not involve failure risk, one machine of a 5-machine
fleet gets that effect scaled (x0.3 or x2). A detection is correct when the changed machine is
flagged (``machine``) and when the flagged edge is the changed one (``edge``). Healthy fleets give
the false-alarm rate. Transfer: skeleton F1 of a new machine's graph against the ground truth, with
and without the fleet prior, at several sample sizes.

Run from ``backend/``: ``python -m causaltwin.evaluation.fleet_eval --json ../docs/results/fleet.json``
"""

from __future__ import annotations

import argparse
import json
import warnings
from pathlib import Path
from typing import Any

import numpy as np

from causaltwin.discovery.data import DiscoveryData
from causaltwin.discovery.own_pc import discover_own_pc
from causaltwin.evaluation.graph_metrics import score_graph
from causaltwin.fleet.diff import diff_fleet, simulate_fleet, transfer_graph
from causaltwin.simulator.spec import EDGES, EVENT, TARGET


def main() -> None:
    """Run the evaluation."""
    ap = argparse.ArgumentParser()
    ap.add_argument("--json", type=Path, default=None)
    ap.add_argument("--healthy", type=int, default=20)
    args = ap.parse_args()
    warnings.filterwarnings("ignore")
    from causaltwin.api.service import TwinService
    from causaltwin.twin import DEFAULT_DISCOVERY

    svc = TwinService()
    svc.train()
    twin = svc.twin
    assert twin is not None
    names, graph = list(twin.names), twin.graph
    covered = {(e.source, e.target) for e in graph.edges if e.source != e.target}

    false_fleets = false_flags = 0
    for s in range(args.healthy):
        out = diff_fleet(names, graph, simulate_fleet(names, seed=5000 + 100 * s))
        false_fleets += bool(out["flags"])
        false_flags += len(out["flags"])

    rows: list[dict[str, Any]] = []
    mechanisms = [(e.source, e.target) for e in EDGES if e.target not in (TARGET, EVENT)]
    for k, (src, dst) in enumerate(mechanisms):
        for gain in (0.3, 2.0):
            machine = f"M-{k % 5 + 1}"
            fleet = simulate_fleet(names, seed=9000 + 100 * k, changes={machine: (src, dst, gain)})
            out = diff_fleet(names, graph, fleet)
            hit = [f for f in out["flags"] if f["machine"] == machine]
            rows.append({
                "source": src, "target": dst, "gain": gain, "covered": (src, dst) in covered,
                "machine": bool(hit), "edge": any(f["source"] == src and f["target"] == dst for f in hit),
                "top_is_machine": bool(out["flags"]) and out["flags"][0]["machine"] == machine,
                "sensor_check": max(out["sensor_gap_sd"], key=out["sensor_gap_sd"].get) == machine and out["sensor_gap_sd"][machine] > 1.0,
            })

    transfer: list[dict[str, Any]] = []
    for n in (300, 600, 1200, 2400, 4800):
        scratch, prior = [], []
        for s in range(5):
            data = simulate_fleet(names, n_machines=1, steps=n, seed=7000 + 7 * s)["M-1"]
            dd = DiscoveryData((data,), tuple(names))
            found = discover_own_pc(dd, DEFAULT_DISCOVERY, svc.constraints)
            scratch.append(score_graph(found, "skeleton").f1)
            prior.append(score_graph(transfer_graph(dd, found, graph), "skeleton").f1)
        transfer.append({"samples": n, "f1_scratch": float(np.mean(scratch)), "f1_transfer": float(np.mean(prior))})

    cov = [r for r in rows if r["covered"]]

    def rate(src: list[dict[str, Any]], key: str) -> float | None:
        return float(np.mean([r[key] for r in src])) if src else None

    summary = {
        "healthy_fleets_with_a_false_flag": f"{false_fleets}/{args.healthy}",
        "false_flags_total": false_flags,
        "changes_tested": len(rows),
        "changes_on_covered_edges": len(cov),
        "covered_machine_detected": rate(cov, "machine"),
        "covered_edge_identified": rate(cov, "edge"),
        "all_machine_detected": rate(rows, "machine"),
        "all_sensor_average_check_detected": rate(rows, "sensor_check"),
        "transfer": transfer,
    }
    print(json.dumps(summary, indent=1))
    if args.json:
        args.json.write_text(json.dumps({"summary": summary, "rows": rows}, indent=1), encoding="utf-8")


if __name__ == "__main__":
    main()
