"""Root-cause identification on the Tennessee Eastman Process (Rieth et al., Harvard Dataverse).

Data (not shipped; ``data/te/ff_train.RData`` and ``data/te/faulty_train.RData``) comes from
doi:10.7910/DVN/6C3JR1. Method:

1. Discover a lagged causal graph on fault-free runs with our own PC1+MCI.
2. Fit one ridge mechanism per variable on its discovered parents (fault-free data).
3. On a faulty run, score each variable by how badly its own mechanism is violated: the mean
   absolute residual in fault-free residual standard deviations. A variable whose value is merely
   *explained by* shifted parents has a small residual; the variable where the fault enters does not.

The baseline ranks variables by raw standardised deviation, which blames downstream symptoms.

Ground truth is my reading of the Downs & Vogel disturbance descriptions: for faults whose entry
point is a measured variable or its valve, the accepted answers are listed in ``ENTRY_POINTS``.
This is an approximation of the true causal structure, not an official label.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import cast

import numpy as np
import pandas as pd
import pyreadr

from causaltwin.discovery.data import DiscoveryData
from causaltwin.discovery.own_pc import OwnPCConfig, discover_own_pc

ENTRY_POINTS: dict[int, tuple[str, set[str]]] = {
    4: ("reactor cooling water inlet temperature (step)", {"xmv_10", "xmeas_21"}),
    11: ("reactor cooling water inlet temperature (random)", {"xmv_10", "xmeas_21"}),
    5: ("condenser cooling water inlet temperature (step)", {"xmv_11", "xmeas_22"}),
    12: ("condenser cooling water inlet temperature (random)", {"xmv_11", "xmeas_22"}),
    6: ("A feed loss", {"xmeas_1", "xmv_3"}),
    7: ("C header pressure loss", {"xmeas_4", "xmv_4"}),
}
ONSET = 20  # the fault is introduced after 1 h = 20 samples (3 min sampling)


def _load(path: Path) -> pd.DataFrame:
    res = pyreadr.read_r(str(path))
    return cast(pd.DataFrame, next(iter(res.values())))


def fit_mechanisms(
    data: DiscoveryData, parents: dict[str, list[tuple[str, int]]], ridge: float = 1e-3
) -> dict[str, tuple[np.ndarray, float]]:
    """Ridge regression of each variable on its lagged parents; returns (weights, residual std)."""
    out: dict[str, tuple[np.ndarray, float]] = {}
    for name, ps in parents.items():
        if not ps:
            continue
        xs, ys = [], []
        for ep in data.episodes:
            lag_max = max(lag for _, lag in ps)
            cols = [ep[lag_max - lag : len(ep) - lag, data.column(p)] for p, lag in ps]
            xs.append(np.column_stack(cols))
            ys.append(ep[lag_max:, data.column(name)])
        x, y = np.vstack(xs), np.concatenate(ys)
        w = np.linalg.solve(x.T @ x + ridge * len(x) * np.eye(x.shape[1]), x.T @ y)
        out[name] = (w, float(np.std(y - x @ w)) or 1.0)
    return out


def residual_scores(
    ep: np.ndarray, names: tuple[str, ...], parents: dict[str, list[tuple[str, int]]], mech: dict[str, tuple[np.ndarray, float]]
) -> dict[str, float]:
    """Mean |residual| / fault-free residual std per variable on one (post-onset) window."""
    idx = {n: i for i, n in enumerate(names)}
    scores: dict[str, float] = {}
    for name, (w, sd) in mech.items():
        ps = parents[name]
        lag_max = max(lag for _, lag in ps)
        x = np.column_stack([ep[lag_max - lag : len(ep) - lag, idx[p]] for p, lag in ps])
        res = ep[lag_max:, idx[name]] - x @ w
        scores[name] = float(np.mean(np.abs(res)) / sd)
    return scores


def main() -> None:
    """CLI entry point."""
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--dir", type=Path, default=Path("data/te"))
    ap.add_argument("--train-runs", type=int, default=20)
    ap.add_argument("--faulty-runs", type=int, default=10)
    ap.add_argument("--json", type=Path, default=None)
    args = ap.parse_args()

    ff = _load(args.dir / "ff_train.RData")
    names = tuple(c for c in ff.columns if c.startswith(("xmeas", "xmv")))
    runs = sorted(ff["simulationRun"].unique())[: args.train_runs]
    eps = tuple(ff[ff["simulationRun"] == r][list(names)].to_numpy(float) for r in runs)
    mu = np.concatenate(eps).mean(0)
    sd = np.concatenate(eps).std(0) + 1e-9
    data = DiscoveryData(tuple((e - mu) / sd for e in eps), names)
    print(f"discovering on {len(eps)} fault-free runs, {len(names)} variables ...", flush=True)
    graph = discover_own_pc(data, OwnPCConfig(tau_max=3, pc_alpha=0.01, mci_alpha=0.001, max_cond_dim=3))
    parents: dict[str, list[tuple[str, int]]] = {n: [] for n in names}
    for e in graph.cross_edges():
        parents[e.target].append((e.source, e.lag))
    print(f"{len(graph.cross_edges())} edges discovered", flush=True)
    mech = fit_mechanisms(data, parents)

    ft = _load(args.dir / "faulty_train.RData")
    rows = []
    for fault, (desc, truth) in ENTRY_POINTS.items():
        sub = ft[ft["faultNumber"] == fault]
        hits_c = hits_b = n = 0
        tops_c: list[str] = []
        for r in sorted(sub["simulationRun"].unique())[: args.faulty_runs]:
            ep = (sub[sub["simulationRun"] == r][list(names)].to_numpy(float) - mu) / sd
            post = ep[ONSET : ONSET + 100]
            sc = residual_scores(post, names, parents, mech)
            top_c = max(sc, key=lambda k: sc[k])
            dev = np.abs(post).mean(0)
            top_b = names[int(np.argmax(dev))]
            hits_c += top_c in truth
            hits_b += top_b in truth
            tops_c.append(top_c)
            n += 1
        common = max(set(tops_c), key=tops_c.count)
        rows.append(
            {
                "fault": f"IDV({fault}) {desc}",
                "true_cause": " / ".join(sorted(truth)),
                "top_cause": common,
                "hit": hits_c * 2 > n,
                "causal_hit_rate": hits_c / n,
                "deviation_baseline_hit_rate": hits_b / n,
                "runs": n,
            }
        )
        print(rows[-1], flush=True)
    acc = float(np.mean([r["causal_hit_rate"] for r in rows]))
    base = float(np.mean([r["deviation_baseline_hit_rate"] for r in rows]))
    note = (
        f"Top-1 root-cause hit rate over {len(rows)} faults x {args.faulty_runs} runs: mechanism-residual "
        f"{acc:.0%} vs raw-deviation baseline {base:.0%}. Ground truth is an approximate reading of the "
        "Downs & Vogel disturbance list; own PC1+MCI graph, ridge mechanisms."
    )
    out = {"rows": rows, "accuracy": acc, "baseline_accuracy": base, "note": note}
    print(note)
    if args.json:
        args.json.parent.mkdir(parents=True, exist_ok=True)
        args.json.write_text(json.dumps(out, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
