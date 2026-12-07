"""Benchmark causal discovery against the ground-truth DAG on freshly simulated data.

Hyper-parameters of the own method are tuned on *validation* seeds and every reported number comes
from different, held-out seeds.

Run: ``python -m causaltwin.evaluation.discovery_benchmark [--slow] [--seeds 5]``.
"""

from __future__ import annotations

import argparse
import time
import warnings
from collections.abc import Sequence
from concurrent.futures import ProcessPoolExecutor
from itertools import product
from typing import Any, cast

import pandas as pd

from causaltwin.discovery import (
    DiscoveryData,
    OwnPCConfig,
    discover_own_pc,
    prepare,
)
from causaltwin.discovery.constraints import Constraints, factory_operator_constraints
from causaltwin.discovery.ensemble import combine
from causaltwin.discovery.graph import CausalGraph
from causaltwin.evaluation.graph_metrics import (
    GraphScore,
    edge_agreement,
    score_edges,
    score_graph,
    skeleton,
    truth_keys,
)
from causaltwin.simulator import generate_dataset
from causaltwin.simulator.spec import TARGET
from causaltwin.simulator.truth import ancestors

VALIDATION_SEEDS = (1, 2, 3)
TEST_SEEDS = (100, 101, 102, 103, 104)


def make_discovery_data(
    seed: int, n_episodes: int = 10, steps: int = 600, hide_confounder: bool = False
) -> DiscoveryData:
    """Mixed healthy / faulty operation: every mechanism gets excited at least sometimes."""
    ds = generate_dataset(n_episodes, steps, seed=seed, max_faults=2, hide_confounder=hide_confounder)
    return prepare(ds.data)


def critical_keys(names: Sequence[str]) -> set[tuple[str, str, int]]:
    """Truth edges that lie on a path into the failure risk (what the recommender relies on)."""
    needed = ancestors(TARGET) | {TARGET}
    return {k for k in truth_keys(names) if k[1] in needed}


def critical_recall(graph: CausalGraph) -> float:
    """Share of failure-path edges recovered with the exact lag."""
    crit = critical_keys(graph.nodes)
    return len(crit & graph.keys()) / len(crit) if crit else 1.0


def operator_constraints(with_required: bool = True) -> Constraints:
    """Plausible operator knowledge: what cannot be a cause, plus (optionally) one mechanism.

    With ``with_required=False`` only the *negative* knowledge is used: acoustic noise and power
    draw are leaf sensors, the risk score is an outcome and ambient temperature is exogenous.
    """
    return factory_operator_constraints(with_required)


def tune_own_pc(
    seeds: Sequence[int] = VALIDATION_SEEDS,
    pc_alphas: Sequence[float] = (0.1, 0.05, 0.01),
    mci_alphas: Sequence[float] = (0.01, 0.001, 0.0001),
) -> OwnPCConfig:
    """Pick the (pc_alpha, mci_alpha) pair with the best mean lagged F1 on validation seeds."""
    datasets = [make_discovery_data(s) for s in seeds]
    best, best_f1 = OwnPCConfig(), -1.0
    for pa, ma in product(pc_alphas, mci_alphas):
        cfg = OwnPCConfig(pc_alpha=pa, mci_alpha=ma)
        f1 = sum(score_graph(discover_own_pc(d, cfg)).f1 for d in datasets) / len(datasets)
        if f1 > best_f1:
            best, best_f1 = cfg, f1
    return best


def _run_method(args: tuple[str, int, OwnPCConfig, int, int]) -> tuple[str, int, CausalGraph, float]:
    method, seed, cfg, episodes, steps = args
    warnings.filterwarnings("ignore")
    data = make_discovery_data(seed, episodes, steps)
    t0 = time.perf_counter()
    if method == "own_pc":
        graph = discover_own_pc(data, cfg)
    elif method == "own_pc+constraints":
        graph = discover_own_pc(data, cfg, operator_constraints())
    elif method == "pcmci_plus":
        from causaltwin.discovery.pcmci import discover_pcmci

        graph = discover_pcmci(data)
    elif method == "pc":
        from causaltwin.discovery.pc import discover_pc

        graph = discover_pc(data, alpha=0.001)
    else:
        raise ValueError(method)
    return method, seed, graph, time.perf_counter() - t0


def benchmark(
    seeds: Sequence[int] = TEST_SEEDS,
    methods: Sequence[str] = ("own_pc", "own_pc+constraints"),
    config: OwnPCConfig | None = None,
    workers: int = 1,
    episodes: int = 10,
    steps: int = 600,
) -> tuple[pd.DataFrame, dict[int, dict[str, CausalGraph]]]:
    """Score each method on each seed; also returns the graphs (for ensemble / agreement)."""
    cfg = config or OwnPCConfig(pc_alpha=0.05, mci_alpha=0.001)
    jobs = [(m, s, cfg, episodes, steps) for m in methods for s in seeds]
    if workers > 1:
        with ProcessPoolExecutor(workers) as pool:
            done = list(pool.map(_run_method, jobs))
    else:
        done = [_run_method(j) for j in jobs]
    graphs: dict[int, dict[str, CausalGraph]] = {}
    rows = []
    for method, seed, graph, secs in done:
        graphs.setdefault(seed, {})[method] = graph
        lag: GraphScore = score_graph(graph)
        sk = score_edges(skeleton(graph.keys()), skeleton(truth_keys(graph.nodes)))
        rows.append(
            {
                "method": method,
                "seed": seed,
                "edges": len(graph.cross_edges()),
                "precision": lag.precision,
                "recall": lag.recall,
                "f1": lag.f1,
                "shd": lag.shd,
                "skeleton_f1": sk.f1,
                "failure_path_recall": critical_recall(graph),
                "seconds": secs,
            }
        )
    return pd.DataFrame(rows), graphs


def summarize(table: pd.DataFrame) -> pd.DataFrame:
    """Mean of each metric per method."""
    cols = ["edges", "precision", "recall", "f1", "shd", "skeleton_f1", "failure_path_recall", "seconds"]
    return table.groupby("method")[cols].mean().round(3)


def summarize_std(table: pd.DataFrame) -> pd.DataFrame:
    """Standard deviation across seeds of the headline metrics (n is small: read with care)."""
    cols = ["precision", "recall", "f1", "failure_path_recall"]
    return table.groupby("method")[cols].std().round(3)


def ensemble_rows(graphs: dict[int, dict[str, CausalGraph]], base: Sequence[str]) -> pd.DataFrame:
    """Score the majority-vote ensemble of ``base`` methods and report own/PCMCI+ agreement."""
    rows = []
    for seed, by_method in graphs.items():
        if not set(base) <= set(by_method):
            continue
        ens = combine([by_method[m] for m in base])
        lag = score_graph(ens)
        row = {
            "seed": seed,
            "ensemble_f1": lag.f1,
            "ensemble_precision": lag.precision,
            "ensemble_recall": lag.recall,
            "failure_path_recall": critical_recall(ens),
        }
        if "own_pc" in by_method and "pcmci_plus" in by_method:
            row["own_vs_pcmci_agreement"] = edge_agreement(by_method["own_pc"], by_method["pcmci_plus"])
        rows.append(row)
    return pd.DataFrame(rows)


def main() -> None:
    """CLI entry point."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--seeds", type=int, default=5)
    parser.add_argument("--slow", action="store_true", help="also run PCMCI+ and PC (minutes)")
    parser.add_argument("--workers", type=int, default=1)
    parser.add_argument("--episodes", type=int, default=10)
    parser.add_argument("--steps", type=int, default=600)
    parser.add_argument("--tune", action="store_true", help="tune own_pc thresholds first")
    parser.add_argument("--json", type=str, default=None, help="write the summary table to this JSON file")
    args = parser.parse_args()
    cfg = tune_own_pc() if args.tune else OwnPCConfig(pc_alpha=0.05, mci_alpha=0.001)
    print(f"own_pc config: pc_alpha={cfg.pc_alpha} mci_alpha={cfg.mci_alpha}")
    methods = ["own_pc", "own_pc+constraints"] + (["pcmci_plus", "pc"] if args.slow else [])
    seeds = TEST_SEEDS[: args.seeds]
    table, graphs = benchmark(seeds, methods, cfg, args.workers, args.episodes, args.steps)
    pd.set_option("display.width", 250)
    pd.set_option("display.max_columns", 30)
    summary = summarize(table)
    print(summary.to_string())
    if args.slow:
        print(ensemble_rows(graphs, ["own_pc", "pcmci_plus", "pc"]).round(3).to_string(index=False))
    if args.json:
        import json
        from pathlib import Path

        spread = summarize_std(table)
        rows: list[dict[str, Any]] = []
        for method, r in summary.iterrows():
            method_name = str(method)
            row: dict[str, Any] = {"method": method_name}
            for key, value in r.items():
                row[str(key)] = float(cast(Any, value))
            for key, value in spread.loc[method_name].items():
                row[f"{key}_std"] = float(cast(Any, value))
            rows.append(row)
        note = (
            f"mean over {len(seeds)} held-out simulator seeds ({args.episodes} episodes x {args.steps} steps each); "
            "lagged-edge precision/recall/F1 and SHD vs the ground-truth DAG; *_std is the std across seeds"
        )
        out = Path(args.json)
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(json.dumps({"rows": rows, "note": note}, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
