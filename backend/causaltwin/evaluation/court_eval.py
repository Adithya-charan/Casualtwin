"""Hypothesis Court verdicts against the simulator's ground-truth graph.

Every ordered pair of variables is a hypothesis. It is *true* when the ground-truth graph has a
directed route (direct or indirect) from source to target, else false.

Run from ``backend/``: ``python -m causaltwin.evaluation.court_eval --json ../docs/results/court.json``
"""

from __future__ import annotations

import argparse
import json
import warnings
from pathlib import Path
from typing import Any

from causaltwin.evaluation.graph_metrics import truth_keys
from causaltwin.hypothesis.court import Hypothesis, judge
from causaltwin.memory.library import build_reference
from causaltwin.recommender.robust import build_variants
from causaltwin.simulator.spec import TARGET


def truth_path(edges: set[tuple[str, str]], source: str, target: str) -> bool:
    """Directed reachability in the ground truth."""
    seen, stack = {source}, [source]
    while stack:
        node = stack.pop()
        for s, t in edges:
            if s == node and t not in seen:
                if t == target:
                    return True
                seen.add(t)
                stack.append(t)
    return False


def main() -> None:
    """Judge all pairs and tabulate."""
    ap = argparse.ArgumentParser()
    ap.add_argument("--json", type=Path, default=None)
    args = ap.parse_args()
    warnings.filterwarnings("ignore")
    from causaltwin.api.service import TwinService

    svc = TwinService()
    svc.train()
    twin = svc.twin
    assert twin is not None
    variants = build_variants(twin)
    sd = build_reference(twin).sd
    edges = {(s, t) for s, t, _ in truth_keys(twin.names) if s != t}
    rows: list[dict[str, Any]] = []
    for source in twin.names:
        for target in twin.names:
            if source in (target, TARGET):
                continue
            out = judge(twin, Hypothesis(source, target, 5), variants, sd)
            rows.append({"source": source, "target": target, "truth": truth_path(edges, source, target), "verdict": out["verdict"]})
    summary: dict[str, Any] = {"hypotheses": len(rows), "true": sum(r["truth"] for r in rows)}
    for v in ("supported", "contradicted", "insufficient_evidence"):
        sel = [r for r in rows if r["verdict"] == v]
        summary[v] = {"n": len(sel), "truly_causal": sum(r["truth"] for r in sel)}
    s, c = summary["supported"], summary["contradicted"]
    summary["precision_supported"] = s["truly_causal"] / s["n"] if s["n"] else None
    summary["precision_contradicted"] = 1 - c["truly_causal"] / c["n"] if c["n"] else None
    summary["recall_of_true_links"] = s["truly_causal"] / summary["true"] if summary["true"] else None
    summary["base_rate_true"] = summary["true"] / len(rows)
    print(json.dumps(summary, indent=1))
    if args.json:
        args.json.write_text(json.dumps({"summary": summary, "rows": rows}, indent=1), encoding="utf-8")


if __name__ == "__main__":
    main()
