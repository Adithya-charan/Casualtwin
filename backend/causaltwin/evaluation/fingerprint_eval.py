"""Early identification accuracy of causal fingerprints.

The library holds simulated past incidents; new incidents (different seeds) are replayed step by
step. At every 5th step the partial fingerprint is matched; the first *confident* match is the
early identification. Reported: share matched, share of those with the right fault kind, lead time
before failure (failure_prob >= 0.8) and accuracy of the best match at the end of the run.

Run from ``backend/``: ``python -m causaltwin.evaluation.fingerprint_eval --json ../docs/results/fingerprints.json``
"""

from __future__ import annotations

import argparse
import json
import warnings
from pathlib import Path
from typing import Any

import numpy as np

from causaltwin.memory.fingerprints import Entry, Reference, fingerprint, match
from causaltwin.memory.library import FAULT_START, build_reference, seed_entries
from causaltwin.simulator import FactorySimulator
from causaltwin.simulator.faults import FAULT_KINDS
from causaltwin.simulator.spec import STEP_SECONDS, TARGET


def replay(ref: Reference, entries: list[Entry], names: list[str], kind: str, seed: int, severity: float, steps: int = 650) -> dict[str, Any]:
    """One test incident: first confident match, its lead time and the final best match."""
    sim = FactorySimulator(seed=seed)
    sim.inject_fault(kind, FAULT_START, severity)
    frame = sim.run(steps)
    rows = frame[names].to_numpy(float)
    risk = frame[TARGET].to_numpy(float)
    over = np.nonzero(risk[FAULT_START:] >= 0.8)[0]
    fail = int(FAULT_START + over[0]) if len(over) else None
    end = fail if fail is not None else steps
    early: dict[str, Any] | None = None
    final: str | None = None
    for t in range(FAULT_START, end + 1, 5):
        fp = fingerprint(ref, rows[FAULT_START - 60 : t])
        if fp is None:
            continue
        m = match(fp, entries)
        if m is None:
            continue
        final = m["entry"].kind
        if early is None and m["confident"]:
            early = {"kind": m["entry"].kind, "t": t}
    return {
        "kind": kind, "seed": seed, "failed": fail is not None,
        "early_kind": early and early["kind"],
        "lead_s": (fail - early["t"]) * STEP_SECONDS if early and fail is not None else None,
        "final_kind": final,
    }


def main() -> None:
    """Run the evaluation."""
    ap = argparse.ArgumentParser()
    ap.add_argument("--per-kind", type=int, default=10)
    ap.add_argument("--json", type=Path, default=None)
    args = ap.parse_args()
    warnings.filterwarnings("ignore")
    from causaltwin.api.service import TwinService

    svc = TwinService()
    svc.train()
    twin = svc.twin
    assert twin is not None
    ref = build_reference(twin)
    entries = seed_entries(twin, ref)
    names = list(twin.names)
    rows = [
        replay(ref, entries, names, kind, 12_000 + 100 * k + s, 0.6 + 0.1 * (s % 4))
        for k, kind in enumerate(FAULT_KINDS)
        for s in range(args.per_kind)
    ]
    matched = [r for r in rows if r["early_kind"]]
    leads = [r["lead_s"] for r in matched if r["lead_s"] is not None and r["early_kind"] == r["kind"]]
    summary = {
        "library_size": len(entries),
        "test_incidents": len(rows),
        "early_matched": len(matched),
        "early_correct_of_matched": float(np.mean([r["early_kind"] == r["kind"] for r in matched])) if matched else None,
        "final_correct_of_all": float(np.mean([r["final_kind"] == r["kind"] for r in rows])),
        "chance": 1 / len(FAULT_KINDS),
        "median_lead_s_when_correct": float(np.median(leads)) if leads else None,
        "n_lead": len(leads),
        "by_kind": {
            k: {
                "early_correct": sum(r["early_kind"] == k for r in rows if r["kind"] == k),
                "final_correct": sum(r["final_kind"] == k for r in rows if r["kind"] == k),
                "n": sum(r["kind"] == k for r in rows),
            }
            for k in FAULT_KINDS
        },
    }
    print(json.dumps(summary, indent=1))
    if args.json:
        args.json.write_text(json.dumps({"summary": summary, "rows": rows}, indent=1), encoding="utf-8")


if __name__ == "__main__":
    main()
