"""Head-to-head: CausalTwin vs the SHAP baseline (and an oracle) on simulated incidents.

Both systems are trained on the *same* failure history. For every incident (a machine whose fault
began 80 steps ago) each system's recommended fix is applied in the true simulator and the
resulting failure probability is measured, so "prevented" means prevented in the real system.

Run: ``python -m causaltwin.evaluation.recommend_eval --per-kind 6 --workers 3``.
"""

from __future__ import annotations

import argparse
import warnings
from collections.abc import Sequence
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

from causaltwin.baseline.lightgbm_shap import BaselineModel, train_baseline
from causaltwin.baseline.lightgbm_shap import recommend as baseline_recommend
from causaltwin.evaluation.correlation_trap import (
    DEMO_SEED,
    FAULT_START,
    SUCCESS_THRESHOLD,
    mix_with_coolant_share,
)
from causaltwin.evaluation.impact import CostModel, compare_impact
from causaltwin.evaluation.oracle import best_fix, oracle_sweep
from causaltwin.evaluation.verify import Action, verify
from causaltwin.safety import hard_violations
from causaltwin.scm.model import Intervention
from causaltwin.simulator import FactorySimulator, generate_dataset
from causaltwin.simulator.faults import FAULT_KINDS
from causaltwin.simulator.scenarios import HISTORICAL_FAULT_MIX
from causaltwin.simulator.spec import TARGET
from causaltwin.twin import TwinModel

KINDS = tuple(sorted(FAULT_KINDS))


@dataclass
class TrainedPair:
    """The baseline and the twin, trained on one shared failure history."""

    seed: int
    baseline: BaselineModel
    background: pd.DataFrame
    twin: TwinModel


def train_pair(
    seed: int = DEMO_SEED,
    n_episodes: int = 30,
    n_steps: int = 1000,
    coolant_share: float | None = None,
) -> TrainedPair:
    """Train the SHAP baseline and the causal twin on the same simulated failure history."""
    weights = HISTORICAL_FAULT_MIX if coolant_share is None else mix_with_coolant_share(coolant_share)
    ds = generate_dataset(n_episodes, n_steps, seed=10_000 + seed, kind_weights=weights)
    baseline = train_baseline(ds.data, seed=seed)
    twin = TwinModel.train(ds.data, n_graph_boot=10, n_scm_boot=6, seed=seed)
    return TrainedPair(seed, baseline, ds.data[baseline.features], twin)


def make_alarming_machine(
    seed: int,
    kind: str,
    severity: float,
    alert: float = 0.5,
    max_wait: int = 500,
    start: int = FAULT_START,
) -> FactorySimulator | None:
    """Inject a fault and run until the monitored risk crosses ``alert`` (the moment to decide).

    Returns ``None`` when the fault never pushes the smoothed risk above ``alert`` within
    ``max_wait`` steps (nothing to fix, so the incident is skipped).
    """
    sim = FactorySimulator(seed=seed)
    sim.inject_fault(kind, start, severity)
    sim.run(start)
    recent: list[float] = []
    for _ in range(max_wait):
        recent.append(sim.step()[TARGET])
        if len(recent) >= 3 and float(np.mean(recent[-3:])) >= alert:
            return sim
    return None


def _brier(p: float, observed_rate: float) -> float:
    """Expected Brier score of probability ``p`` when the event occurs with ``observed_rate``."""
    return float(observed_rate * (1 - p) ** 2 + (1 - observed_rate) * p**2)


def evaluate_incident(
    pair: TrainedPair,
    seed: int,
    kind: str,
    severity: float,
    threshold: float = SUCCESS_THRESHOLD,
    n_rollouts: int = 300,
    with_oracle: bool = True,
    cost_model: CostModel | None = None,
    alert: float = 0.5,
) -> dict[str, Any] | None:
    """Break one machine and verify what each strategy's recommendation really does.

    Returns ``None`` if the fault never raises the risk above ``alert``.
    """
    sim = make_alarming_machine(seed, kind, severity, alert)
    if sim is None:
        return None
    frame = sim.dataframe()
    twin = pair.twin
    hist = twin.history(frame)
    current = frame.tail(5).mean()

    none = verify(sim, [], n_rollouts=n_rollouts)
    brec = baseline_recommend(pair.baseline, current, pair.background)
    b_plan = (Intervention(brec.variable, brec.delta_pct),)
    base_out = verify(sim, [Action(brec.variable, brec.delta_pct)], n_rollouts=n_rollouts)

    res = twin.recommend(hist, threshold=threshold, top_k=1, refute=False)
    rec = res.recommendations[0] if res.recommendations else None
    row: dict[str, Any] = {
        "seed": seed,
        "kind": kind,
        "severity": round(severity, 2),
        "true_risk_none": none.failure_probability,
        "twin_pred_none": res.risk_now.value,
        "baseline_pred_none": float(pair.baseline.predict_proba(current.to_frame().T)[0]),
        "baseline_var": brec.variable,
        "baseline_top_feature": brec.top_feature,
        "baseline_delta": brec.delta_pct,
        "baseline_true_risk": base_out.failure_probability,
        "baseline_cost": base_out.cost,
        "baseline_pred_risk": float(twin.scm.risk(hist, [b_plan])[0]),
        "ineffective_reported": [i.var for i in res.ineffective],
        "baseline_hard_violations": hard_violations(twin.scm, hist, b_plan),
        "verdict": res.verdict,
    }
    if rec is not None:
        actions = [Action(iv.var, iv.delta_pct) for iv in rec.plan]
        out = verify(sim, actions, n_rollouts=n_rollouts)
        row.update(
            twin_plan=" & ".join(f"{iv.var} {iv.delta_pct:+g}%" for iv in rec.plan),
            twin_vars=",".join(iv.var for iv in rec.plan),
            twin_true_risk=out.failure_probability,
            twin_pred_risk=rec.risk_after.value,
            twin_cost=out.cost,
            twin_safe=rec.safe,
            twin_decision=rec.safety.decision.value if rec.safety is not None else "",
            twin_executable=rec.executable,
            twin_hard_violations=rec.safety.violated if rec.safety is not None else [],
        )
        row["impact"] = compare_impact(
            none.failure_probability, out.failure_probability, out.cost,
            base_out.failure_probability, base_out.cost, cost_model,
        )
    pm = twin.postmortem(hist)
    row["postmortem_top"] = pm.blame[0].var if pm.blame else ""
    row["true_root_cause"] = FAULT_KINDS[kind].variable
    row["brier_twin"] = _brier(res.risk_now.value, none.failure_rate)
    row["brier_baseline"] = _brier(float(row["baseline_pred_none"]), none.failure_rate)
    if with_oracle:
        table = oracle_sweep(sim, n_rollouts=100)
        fix = best_fix(table, threshold)
        row["oracle_feasible"] = fix is not None
        row["oracle_cost"] = float(fix["cost"]) if fix is not None else np.nan
        row["oracle_var"] = str(fix["var"]) if fix is not None else ""
        row["oracle_true_risk"] = float(fix["failure_probability"]) if fix is not None else np.nan
    return row


_PAIRS: dict[tuple[int, float | None], TrainedPair] = {}


def _job(args: tuple[int, float | None, int, str, float, bool]) -> dict[str, Any] | None:
    pair_seed, share, seed, kind, severity, with_oracle = args
    warnings.filterwarnings("ignore")
    key = (pair_seed, share)
    if key not in _PAIRS:
        _PAIRS[key] = train_pair(pair_seed, coolant_share=share)
    return evaluate_incident(_PAIRS[key], seed, kind, severity, with_oracle=with_oracle)


def run_suite(
    per_kind: int = 6,
    pair_seeds: Sequence[int] = (DEMO_SEED,),
    coolant_share: float | None = None,
    kinds: Sequence[str] = KINDS,
    workers: int = 1,
    with_oracle: bool = True,
) -> pd.DataFrame:
    """Evaluate ``per_kind`` incidents of every fault kind for every trained pair."""
    rng = np.random.default_rng(2024)
    jobs = []
    for pair_seed in pair_seeds:
        for kind in kinds:
            for i in range(per_kind):
                severity = float(rng.uniform(0.5, 1.0))
                jobs.append((pair_seed, coolant_share, 700 + 37 * i + KINDS.index(kind), kind, severity, with_oracle))
    if workers > 1:
        with ProcessPoolExecutor(workers) as pool:
            results = list(pool.map(_job, jobs))
    else:
        results = [_job(j) for j in jobs]
    return pd.DataFrame([r for r in results if r is not None])


def _boot(values: Any, stat: Any = np.mean, n: int = 2000, seed: int = 0) -> list[float]:
    """Percentile 90 % bootstrap interval of ``stat`` over ``values``."""
    v = np.asarray(values, dtype=float)
    v = v[~np.isnan(v)]
    if len(v) < 2:
        return [float("nan"), float("nan")]
    rng = np.random.default_rng(seed)
    draws = [stat(rng.choice(v, size=len(v), replace=True)) for _ in range(n)]
    lo, hi = np.quantile(draws, [0.05, 0.95])
    return [float(lo), float(hi)]


def _intervals(table: pd.DataFrame, needs: pd.DataFrame, threshold: float) -> dict[str, Any]:
    """Bootstrap 90 % intervals over incidents (incidents are the resampling unit)."""
    return {
        "prevented_causaltwin": _boot((needs["twin_true_risk"] < threshold).astype(float)),
        "prevented_shap_baseline": _boot((needs["baseline_true_risk"] < threshold).astype(float)),
        "prevented_difference": _boot(
            (needs["twin_true_risk"] < threshold).astype(float) - (needs["baseline_true_risk"] < threshold).astype(float)
        ),
        "mean_cost_causaltwin": _boot(needs["twin_cost"]),
        "mean_cost_shap_baseline": _boot(needs["baseline_cost"]),
        "root_cause_accuracy_causaltwin": _boot((table["postmortem_top"] == table["true_root_cause"]).astype(float)),
        "root_cause_accuracy_shap": _boot((table["baseline_top_feature"] == table["true_root_cause"]).astype(float)),
        "effect_abs_error_causaltwin": _boot(np.abs(needs["twin_pred_risk"] - needs["twin_true_risk"])),
    }


def summarize(table: pd.DataFrame, threshold: float = SUCCESS_THRESHOLD) -> dict[str, Any]:
    """Aggregate head-to-head metrics over the incidents that actually needed a fix."""
    needs = table[table["true_risk_none"] >= threshold]
    out: dict[str, Any] = {"incidents": len(table), "needing_a_fix": len(needs)}
    if needs.empty:
        return out
    twin_ok = needs["twin_true_risk"] < threshold
    base_ok = needs["baseline_true_risk"] < threshold
    out["failure_prevented_rate"] = {
        "causaltwin": float(twin_ok.mean()),
        "shap_baseline": float(base_ok.mean()),
    }
    out["mean_true_risk_after"] = {
        "no_action": float(needs["true_risk_none"].mean()),
        "causaltwin": float(needs["twin_true_risk"].mean()),
        "shap_baseline": float(needs["baseline_true_risk"].mean()),
    }
    out["mean_cost"] = {
        "causaltwin": float(needs["twin_cost"].mean()),
        "shap_baseline": float(needs["baseline_cost"].mean()),
    }
    if "oracle_cost" in needs:
        both = needs[twin_ok & needs["oracle_feasible"].astype(bool)]
        out["oracle_feasible_rate"] = float(needs["oracle_feasible"].astype(bool).mean())
        out["minimality_cost_ratio_vs_oracle"] = (
            float((both["twin_cost"] / both["oracle_cost"]).mean()) if len(both) else None
        )
    twin_err = np.asarray(np.abs(needs["twin_pred_risk"] - needs["twin_true_risk"]), dtype=float)
    base_err = np.asarray(np.abs(needs["baseline_pred_risk"] - needs["baseline_true_risk"]), dtype=float)
    out["effect_mae_risk"] = {
        "twin_recommendation": float(np.nanmean(twin_err)),
        "baseline_recommendation": float(np.nanmean(base_err)),
        "all": float(np.nanmean(np.concatenate([twin_err, base_err]))),
    }
    out["brier"] = {
        "causaltwin": float(table["brier_twin"].mean()),
        "shap_baseline": float(table["brier_baseline"].mean()),
    }
    out["root_cause_accuracy"] = float((table["postmortem_top"] == table["true_root_cause"]).mean())
    out["baseline_root_cause_accuracy"] = float((table["baseline_top_feature"] == table["true_root_cause"]).mean())
    out["safety"] = {
        "causaltwin_plans_with_hard_violation": float(needs["twin_hard_violations"].map(lambda v: len(v) if isinstance(v, list) else 0).gt(0).mean()) if "twin_hard_violations" in needs else None,
        "baseline_plans_with_hard_violation": float(needs["baseline_hard_violations"].map(lambda v: len(v) if isinstance(v, list) else 0).gt(0).mean()),
        "causaltwin_withheld_by_guardian": float((~needs["twin_executable"].astype(bool)).mean()) if "twin_executable" in needs else None,
    }
    out["ci90"] = _intervals(table, needs, threshold)
    out["by_kind"] = {
        k: {
            "n": len(g),
            "causaltwin_prevented": float((g["twin_true_risk"] < threshold).mean()),
            "baseline_prevented": float((g["baseline_true_risk"] < threshold).mean()),
        }
        for k, g in needs.groupby("kind")
    }
    out["ineffective_reported_correctly"] = float(
        np.mean(
            [
                ("temperature" in r["ineffective_reported"]) or r["true_root_cause"] == "temperature"
                for _, r in needs.iterrows()
            ]
        )
    )
    return out


def main() -> None:
    """CLI entry point."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--per-kind", type=int, default=6)
    parser.add_argument("--workers", type=int, default=1)
    parser.add_argument("--pair-seeds", type=int, nargs="+", default=[DEMO_SEED])
    parser.add_argument("--coolant-share", type=float, default=None)
    parser.add_argument("--no-oracle", action="store_true")
    parser.add_argument("--json", type=Path, default=None, help="write the summary + per-incident table here")
    args = parser.parse_args()
    table = run_suite(
        args.per_kind, args.pair_seeds, args.coolant_share, workers=args.workers,
        with_oracle=not args.no_oracle,
    )
    pd.set_option("display.width", 250)
    pd.set_option("display.max_columns", 40)
    cols = ["kind", "severity", "true_risk_none", "baseline_var", "baseline_true_risk",
            "twin_plan", "twin_true_risk", "twin_pred_risk", "postmortem_top"]
    print(table[[c for c in cols if c in table]].round(2).to_string(index=False))
    import json

    summary = summarize(table)
    print(json.dumps(summary, indent=2))
    if args.json is not None:
        args.json.parent.mkdir(parents=True, exist_ok=True)
        payload = {"summary": summary, "incidents": json.loads(table.to_json(orient="records"))}
        args.json.write_text(json.dumps(payload, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
