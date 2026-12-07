"""Discovery accuracy, orientation and stability: own method vs PCMCI+ (with and without FDR).

Same held-out seeds and data as ``discovery_benchmark``. Orientation accuracy = of the true variable
pairs a method connects, the share it connects only in the true direction. Stability = mean pairwise
Jaccard overlap of the edge sets learned from different seeds.

Run from ``backend/``: ``python -m causaltwin.evaluation.discovery_eval --json ../docs/results/discovery_v2.json``
"""

from __future__ import annotations

import argparse
import json
import time
import warnings
from collections.abc import Callable
from itertools import combinations
from pathlib import Path

import numpy as np

from causaltwin.discovery.data import DiscoveryData
from causaltwin.discovery.graph import CausalGraph
from causaltwin.discovery.own_pc import discover_own_pc
from causaltwin.discovery.pcmci import discover_pcmci
from causaltwin.evaluation.discovery_benchmark import TEST_SEEDS, make_discovery_data
from causaltwin.evaluation.graph_metrics import (
    edge_agreement,
    score_graph,
    skeleton,
    truth_keys,
)
from causaltwin.twin import DEFAULT_DISCOVERY


def orientation(graph: CausalGraph) -> float:
    """Share of correctly connected pairs that point only in the true direction."""
    truth = {(s, t) for s, t in skeleton(truth_keys(graph.nodes)) if s != t}
    pred = {(s, t) for s, t in skeleton(graph.keys()) if s != t}
    connected = [(s, t) for s, t in truth if (s, t) in pred or (t, s) in pred]
    right = [(s, t) for s, t in connected if (s, t) in pred and ((t, s) not in pred or (t, s) in truth)]
    return len(right) / len(connected) if connected else 0.0


def main() -> None:
    """Run the comparison."""
    ap = argparse.ArgumentParser()
    ap.add_argument("--json", type=Path, default=None)
    args = ap.parse_args()
    warnings.filterwarnings("ignore")
    methods: dict[str, Callable[[DiscoveryData], CausalGraph]] = {
        "own (deployed settings)": lambda d: discover_own_pc(d, DEFAULT_DISCOVERY),
        "pcmci_plus": discover_pcmci,
        "pcmci_plus + FDR (BH)": lambda d: discover_pcmci(d, alpha_level=0.05, fdr_method="fdr_bh"),
    }
    data = [make_discovery_data(s) for s in TEST_SEEDS]
    graphs: dict[str, list[CausalGraph]] = {}
    rows = []
    for name, run in methods.items():
        start = time.perf_counter()
        graphs[name] = [run(d) for d in data]
        seconds = (time.perf_counter() - start) / len(data)
        scores = [score_graph(g) for g in graphs[name]]
        rows.append({
            "method": name,
            "precision": float(np.mean([s.precision for s in scores])),
            "recall": float(np.mean([s.recall for s in scores])),
            "f1": float(np.mean([s.f1 for s in scores])),
            "f1_sd": float(np.std([s.f1 for s in scores])),
            "orientation_accuracy": float(np.mean([orientation(g) for g in graphs[name]])),
            "stability_jaccard": float(np.mean([edge_agreement(a, b) for a, b in combinations(graphs[name], 2)])),
            "seconds_per_run": round(seconds, 2),
        })
        print(rows[-1], flush=True)
    agree = float(np.mean([edge_agreement(a, b) for a, b in zip(
        graphs["own (deployed settings)"], graphs["pcmci_plus"], strict=True)]))
    result = {"seeds": list(TEST_SEEDS), "samples_per_seed": data[0].n_samples, "data": "synthetic (simulator)",
              "own_vs_pcmci_edge_agreement": agree, "rows": rows}
    print("agreement", agree)
    if args.json:
        args.json.write_text(json.dumps(result, indent=1), encoding="utf-8")


if __name__ == "__main__":
    main()
