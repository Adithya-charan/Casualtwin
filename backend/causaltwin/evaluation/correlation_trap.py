"""Side-by-side proof: SHAP baseline fix vs the oracle (true best) fix, verified in the simulator.

Run with ``python -m causaltwin.evaluation.correlation_trap`` (one incident) or with
``--suite 8`` (many incidents against one trained baseline). The causal recommender (Day 3) will
slot in next to the oracle here; until then the oracle stands for "what a correct causal fix does".

The baseline is trained on a plant's *failure history* (``HISTORICAL_FAULT_MIX``) and then
confronted with new coolant-degradation incidents. How often it falls for the trap depends on how
common coolant faults were in that history; ``--coolant-share`` makes that explicit.
"""

from __future__ import annotations

import argparse
from collections.abc import Mapping, Sequence
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass

import numpy as np
import pandas as pd

from causaltwin.baseline import BaselineModel, BaselineRecommendation, recommend, train_baseline
from causaltwin.evaluation.oracle import (
    best_effect_per_variable,
    best_fix,
    ineffective_variables,
    lowest_risk_action,
    oracle_sweep,
)
from causaltwin.evaluation.verify import Action, Outcome, compare
from causaltwin.simulator import ACTIONABLE, FactorySimulator, correlation_traps, generate_dataset
from causaltwin.simulator.scenarios import HISTORICAL_FAULT_MIX
from causaltwin.simulator.spec import SPEC_BY_NAME

FAULT_START = 300
SUCCESS_THRESHOLD = 0.3
#: Seed of the demo baseline. SELECTED, NOT TYPICAL: among baselines trained on 12 different
#: failure histories, only some rank ``temperature`` first. Seed 6 does (AUC ~0.98), which makes
#: it a clean illustration of the trap. ``--picks`` reports how often it really happens.
DEMO_SEED = 6


@dataclass
class TrapResult:
    """Everything needed to render the "correlation trap" comparison for one incident."""

    baseline_model: BaselineModel
    baseline_rec: BaselineRecommendation
    outcomes: dict[str, Outcome]
    oracle_table: pd.DataFrame
    oracle_action: Action | None
    ineffective: list[str]
    current: pd.Series


def mix_with_coolant_share(share: float) -> dict[str, float]:
    """Historical fault mix where coolant degradation has frequency ``share`` (others rescaled)."""
    others = {k: v for k, v in HISTORICAL_FAULT_MIX.items() if k != "coolant_degradation"}
    total = sum(others.values())
    mix = {k: (1.0 - share) * v / total for k, v in others.items()}
    mix["coolant_degradation"] = share
    return mix


def train_historical_baseline(
    seed: int = 1,
    n_episodes: int = 30,
    n_steps: int = 1000,
    kind_weights: Mapping[str, float] | None = None,
) -> tuple[BaselineModel, pd.DataFrame]:
    """Train the baseline on simulated failure history; also return the training rows."""
    weights = HISTORICAL_FAULT_MIX if kind_weights is None else kind_weights
    train = generate_dataset(n_episodes, n_steps, seed=10_000 + seed, kind_weights=weights)
    baseline = train_baseline(train.data, seed=seed)
    return baseline, train.data[baseline.features]


def make_faulty_machine(
    seed: int, fault_kind: str, severity: float, detect_delay: int
) -> FactorySimulator:
    """A machine whose fault started ``detect_delay`` steps ago (the moment we must decide)."""
    sim = FactorySimulator(seed=seed)
    sim.inject_fault(fault_kind, FAULT_START, severity)
    sim.run(FAULT_START + detect_delay)
    return sim


def evaluate_incident(
    baseline: BaselineModel,
    background: pd.DataFrame,
    seed: int,
    fault_kind: str = "coolant_degradation",
    severity: float = 0.8,
    detect_delay: int = 80,
    threshold: float = SUCCESS_THRESHOLD,
    n_rollouts: int = 400,
    oracle_rollouts: int = 200,
) -> TrapResult:
    """Break one machine, then verify no action / baseline fix / oracle fix in the simulator."""
    sim = make_faulty_machine(seed, fault_kind, severity, detect_delay)
    current = sim.dataframe().tail(5).mean()
    rec = recommend(baseline, current, background)

    table = oracle_sweep(sim, n_rollouts=oracle_rollouts)
    oracle = best_fix(table, threshold)
    oracle_action = (
        Action(str(oracle["var"]), float(oracle["delta_pct"])) if oracle is not None else None
    )
    scenarios: dict[str, list[Action]] = {
        "No action": [],
        "SHAP baseline": [Action(rec.variable, rec.delta_pct)],
    }
    if oracle_action is not None:
        scenarios["Causal (oracle) fix"] = [oracle_action]
    return TrapResult(
        baseline_model=baseline,
        baseline_rec=rec,
        outcomes=compare(sim, scenarios, n_rollouts=n_rollouts),
        oracle_table=table,
        oracle_action=oracle_action,
        ineffective=ineffective_variables(table),
        current=current,
    )


def _pick_job(args: tuple[int, float | None, int, int]) -> dict[str, object]:
    """Train one baseline and record which lever it would pull (top-level for multiprocessing)."""
    seed, coolant_share, n_episodes, n_steps = args
    weights = None if coolant_share is None else mix_with_coolant_share(coolant_share)
    baseline, background = train_historical_baseline(seed, n_episodes, n_steps, weights)
    importance = baseline.global_importance(background)
    ranked = [str(n) for n in importance.index]
    choice = next(n for n in ranked if n in ACTIONABLE)
    return {
        "seed": seed,
        "top_overall": ranked[0],
        "top_actionable": choice,
        "coolant_pressure_rank": ranked.index("coolant_pressure") + 1,
        "auc": baseline.metrics["auc"],
    }


def baseline_picks(
    seeds: Sequence[int],
    coolant_share: float | None = None,
    n_episodes: int = 30,
    n_steps: int = 1000,
    workers: int = 1,
) -> pd.DataFrame:
    """Which lever does a SHAP baseline pick, across independently trained failure histories?

    This is the honest population statistic behind the demo: ``hit_trap`` marks baselines whose
    top actionable feature is a correlated-but-non-causal variable, ``picked_root_cause`` those
    that found coolant pressure, and the rest picked another real (but weaker) cause.
    """
    jobs = [(s, coolant_share, n_episodes, n_steps) for s in seeds]
    if workers > 1:
        with ProcessPoolExecutor(workers) as pool:
            rows = list(pool.map(_pick_job, jobs))
    else:
        rows = [_pick_job(j) for j in jobs]
    table = pd.DataFrame(rows)
    table["hit_trap"] = table["top_actionable"].isin(correlation_traps())
    table["picked_root_cause"] = table["top_actionable"] == "coolant_pressure"
    return table


def format_picks(picks: pd.DataFrame) -> str:
    """Summary of :func:`baseline_picks`."""
    n = len(picks)
    lines = [f"=== SHAP baseline lever across {n} independently trained failure histories ==="]
    for _, r in picks.iterrows():
        lines.append(
            f"  seed {int(r['seed']):3d}  AUC {r['auc']:.2f}  top feature {r['top_overall']:<16} "
            f"-> acts on {r['top_actionable']}"
        )
    other = n - int(picks["hit_trap"].sum()) - int(picks["picked_root_cause"].sum())
    lines += [
        "",
        f"fell for a correlation trap : {int(picks['hit_trap'].sum())}/{n}",
        f"found the root cause        : {int(picks['picked_root_cause'].sum())}/{n}",
        f"picked another real cause   : {other}/{n}",
    ]
    return "\n".join(lines)


def run_correlation_trap(
    seed: int = DEMO_SEED,
    n_train_episodes: int = 30,
    n_train_steps: int = 1000,
    coolant_share: float | None = None,
    **incident_kwargs: float | int | str,
) -> TrapResult:
    """Train the baseline on history and evaluate a single new incident."""
    weights = None if coolant_share is None else mix_with_coolant_share(coolant_share)
    baseline, background = train_historical_baseline(
        seed, n_train_episodes, n_train_steps, weights
    )
    return evaluate_incident(baseline, background, seed=seed, **incident_kwargs)  # type: ignore[arg-type]


def run_trap_suite(
    n_incidents: int = 8,
    seed: int = DEMO_SEED,
    n_train_episodes: int = 30,
    coolant_share: float | None = None,
    severity_range: tuple[float, float] = (0.6, 1.0),
    threshold: float = SUCCESS_THRESHOLD,
) -> pd.DataFrame:
    """One trained baseline vs ``n_incidents`` fresh coolant faults; one row per incident."""
    weights = None if coolant_share is None else mix_with_coolant_share(coolant_share)
    baseline, background = train_historical_baseline(seed, n_train_episodes, 1000, weights)
    traps = correlation_traps()
    rng = np.random.default_rng(seed)
    rows = []
    for i in range(n_incidents):
        severity = float(rng.uniform(*severity_range))
        res = evaluate_incident(
            baseline, background, seed=500 + i, severity=severity, threshold=threshold
        )
        none = res.outcomes["No action"].failure_probability
        base = res.outcomes["SHAP baseline"]
        oracle = res.outcomes.get("Causal (oracle) fix")
        lowest = lowest_risk_action(res.oracle_table)
        rows.append(
            {
                "incident": i,
                "severity": severity,
                "no_action": none,
                "baseline_var": res.baseline_rec.variable,
                "baseline_delta": res.baseline_rec.delta_pct,
                "baseline_risk": base.failure_probability,
                "baseline_hit_trap": res.baseline_rec.variable in traps,
                "oracle_var": res.oracle_action.var if res.oracle_action else None,
                "oracle_delta": res.oracle_action.delta_pct if res.oracle_action else np.nan,
                "oracle_risk": oracle.failure_probability if oracle else np.nan,
                "best_single_var": str(lowest["var"]),
                "best_single_delta": float(lowest["delta_pct"]),
                "best_single_risk": float(lowest["failure_probability"]),
                "baseline_prevented": base.failure_probability < threshold,
                "oracle_prevented": bool(oracle and oracle.failure_probability < threshold),
            }
        )
    return pd.DataFrame(rows)


def format_report(result: TrapResult) -> str:
    """Human-readable summary of a :class:`TrapResult`."""
    rec = result.baseline_rec
    lines = [
        "=== Baseline model (LightGBM) ===",
        f"AUC {result.baseline_model.metrics['auc']:.3f}  "
        f"Brier {result.baseline_model.metrics['brier']:.4f}",
        "",
        "Top features by mean |SHAP| (global):",
    ]
    for name, value in rec.importance[:6]:
        tag = "" if SPEC_BY_NAME[name].actionable else "  (not actionable)"
        lines.append(f"  {name:<18} {value:.3f}{tag}")
    lines += ["", f"Baseline says: {rec.rationale}", "", "=== Verified in the simulator ==="]
    for name, out in result.outcomes.items():
        acts = ", ".join(f"{a.var} {a.delta_pct:+.0f}%" for a in out.actions) or "-"
        lines.append(
            f"  {name:<22} P(failure) {out.failure_probability:6.1%}   "
            f"sampled {out.failure_rate:6.1%}   cost {out.cost:5.1f}   [{acts}]"
        )
    best = best_effect_per_variable(result.oracle_table)
    lines += ["", "Best achievable risk reduction per lever (true system, within +/-20%):"]
    for _, row in best.iterrows():
        lines.append(f"  {row['var']:<18} {row['risk_reduction']:+.1%} at {row['delta_pct']:+.0f}%")
    lines += ["", "Ineffective levers: " + (", ".join(result.ineffective) or "none")]
    return "\n".join(lines)


def format_suite(suite: pd.DataFrame, threshold: float = SUCCESS_THRESHOLD) -> str:
    """Summary of :func:`run_trap_suite`."""
    n = len(suite)
    lines = [
        f"=== {n} new coolant-degradation incidents (success = P(failure) < {threshold:.0%}) ==="
    ]
    for _, r in suite.iterrows():
        if r["oracle_prevented"]:
            fix = f"{r['oracle_var']} {r['oracle_delta']:+.0f}% -> {r['oracle_risk']:5.1%}"
        else:
            fix = (
                f"no single fix reaches <{threshold:.0%} "
                f"(best {r['best_single_var']} {r['best_single_delta']:+.0f}% -> "
                f"{r['best_single_risk']:5.1%})"
            )
        lines.append(
            f"  #{int(r['incident'])} sev {r['severity']:.2f}  none {r['no_action']:5.1%} | "
            f"baseline {r['baseline_var']} {r['baseline_delta']:+.0f}% -> {r['baseline_risk']:5.1%}"
            f" | oracle {fix}"
        )
    prevented = suite[suite["oracle_prevented"]]
    lines += [
        "",
        f"Baseline picked a correlation-trap variable: {int(suite['baseline_hit_trap'].sum())}/{n}",
        f"Failure prevented  SHAP baseline: {suite['baseline_prevented'].mean():.0%}   "
        f"oracle/causal fix: {suite['oracle_prevented'].mean():.0%}",
        f"Mean size of the oracle fix when one exists: "
        f"{prevented['oracle_delta'].abs().mean():.1f}% change",
    ]
    return "\n".join(lines)


def main() -> None:
    """CLI entry point."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--seed", type=int, default=DEMO_SEED)
    parser.add_argument("--episodes", type=int, default=30)
    parser.add_argument("--suite", type=int, default=0, help="evaluate N incidents instead of one")
    parser.add_argument(
        "--picks", type=int, default=0, help="train N baselines and report which lever they pick"
    )
    parser.add_argument("--workers", type=int, default=1, help="processes for --picks")
    parser.add_argument(
        "--coolant-share", type=float, default=None, help="share of coolant faults in history"
    )
    args = parser.parse_args()
    if args.picks:
        picks = baseline_picks(
            range(1, args.picks + 1), args.coolant_share, args.episodes, workers=args.workers
        )
        print(format_picks(picks))
    elif args.suite:
        suite = run_trap_suite(args.suite, args.seed, args.episodes, args.coolant_share)
        print(format_suite(suite))
    else:
        result = run_correlation_trap(
            seed=args.seed, n_train_episodes=args.episodes, coolant_share=args.coolant_share
        )
        print(format_report(result))


if __name__ == "__main__":
    main()
