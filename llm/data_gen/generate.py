"""Generate (facts JSON -> explanation) training pairs with our own pipeline; no external model.

Pipeline: simulate many broken machines -> run the CausalTwin engine -> ``facts`` JSON ->
explanation text from the deterministic template generator with several phrasing variants.
Low-confidence cases are rare in real runs, so a share of facts is *stress-augmented* (stability
lowered / a refutation flipped) so the model learns to flag uncertainty.

Splits are by fault kind for generalisation: ``test`` contains a fault kind never seen in
``train``/``val`` (default: bearing_wear_acceleration).

Run: ``python llm/data_gen/generate.py --incidents 320 --variants 12 --out data/llm``.
"""

from __future__ import annotations

import argparse
import copy
import json
import random
import warnings
from pathlib import Path
from typing import Any

from causaltwin.baseline.lightgbm_shap import recommend as baseline_recommend
from causaltwin.evaluation.recommend_eval import make_alarming_machine, train_pair
from causaltwin.explain.facts import build_facts, label
from causaltwin.explain.llm import build_messages
from causaltwin.explain.templates import render
from causaltwin.explain.validate import validate

HELD_OUT_KIND = "load_spike"  # bearing wear never alarms in the simulator, so it yields no incidents
#: lubricant_leak never raises the risk enough to alarm, so it produces no incidents.
KINDS = ("coolant_degradation", "load_spike", "bearing_wear_acceleration")


def stress(facts: dict[str, Any], rng: random.Random) -> dict[str, Any]:
    """Make a copy of ``facts`` that describes a shaky result (for uncertainty training)."""
    out = copy.deepcopy(facts)
    conf = out["confidence"]
    conf["score_pct"] = rng.randint(25, 59)
    reasons = list(out.get("low_confidence_reasons") or [])
    if rng.random() < 0.6 and out["causal_path"]:
        edge = rng.choice(out["causal_path"])
        edge["stability_pct"] = rng.randint(20, 55)
        reasons.append(
            f"the link {edge['from_label']} -> {edge['to_label']} is only {edge['stability_pct']}% stable "
            f"(below {conf['stability_floor_pct']}%)"
        )
    if conf.get("refutations") and (rng.random() < 0.6 or not reasons):
        name = rng.choice(sorted(conf["refutations"]))
        conf["refutations"][name] = "failed"
    out["low_confidence_reasons"] = reasons
    return out


def collect_facts(n_incidents: int, seed: int, workers: int = 1) -> list[dict[str, Any]]:
    """Run real incidents through the engine and return facts tagged with their fault kind."""
    del workers
    warnings.filterwarnings("ignore")
    rng = random.Random(seed)
    pair = train_pair(seed=6 + seed)  # the demo-quality shared history (see recommend_eval)
    twin, baseline, background = pair.twin, pair.baseline, pair.background
    kinds = list(KINDS)
    records: list[dict[str, Any]] = []
    attempts = 0
    while len(records) < n_incidents and attempts < n_incidents * 3:
        kind = kinds[attempts % len(kinds)]
        attempts += 1
        sim = make_alarming_machine(500 + attempts, kind, rng.uniform(0.8, 1.0), alert=rng.choice([0.3, 0.4, 0.5]))
        if sim is None:
            continue
        frame = sim.dataframe()
        hist = twin.history(frame)
        threshold = rng.choice([0.2, 0.25, 0.3, 0.35])
        res = twin.recommend(hist, threshold=threshold, top_k=2, refute=rng.random() < 0.7)
        if not res.recommendations:
            continue
        pm = twin.postmortem(hist)
        brec = baseline_recommend(baseline, frame.tail(5).mean(), background)
        base = None
        if rng.random() < 0.5:
            from causaltwin.scm.model import Intervention

            plan = (Intervention(brec.variable, brec.delta_pct),)
            base = {
                "variable": brec.variable,
                "delta_pct": brec.delta_pct,
                "predicted_risk": float(twin.scm.risk(hist, [plan])[0]),
            }
        rec = res.recommendations[rng.randrange(len(res.recommendations))]
        facts = build_facts(res, rec, pm, base)
        records.append({"kind": kind, "facts": facts})
        if len(records) % 25 == 0:
            print(f"  incidents: {len(records)}/{n_incidents}", flush=True)
    return records


def expand(records: list[dict[str, Any]], variants: int, stress_share: float, seed: int) -> list[dict[str, Any]]:
    """Turn facts into chat-format training pairs with phrasing variants."""
    rng = random.Random(seed)
    rows: list[dict[str, Any]] = []
    for rec in records:
        for _ in range(variants):
            facts = stress(rec["facts"], rng) if rng.random() < stress_share else rec["facts"]
            text = render(facts, variant=rng.randrange(10_000))
            if not validate(text, facts).ok:  # never train on text our own validator rejects
                continue
            rows.append(
                {
                    "kind": rec["kind"],
                    "low_confidence": bool(
                        facts["low_confidence_reasons"]
                        or "failed" in facts["confidence"].get("refutations", {}).values()
                    ),
                    "facts": facts,
                    "messages": [*build_messages(facts), {"role": "assistant", "content": text}],
                }
            )
    return rows


def split(rows: list[dict[str, Any]], held_out: str, seed: int) -> dict[str, list[dict[str, Any]]]:
    """Held-out fault kind -> test; the rest 85/15 into train/val by *incident* (no leakage)."""
    rng = random.Random(seed)
    test = [r for r in rows if r["kind"] == held_out]
    rest = [r for r in rows if r["kind"] != held_out]
    keys = sorted({json.dumps(r["facts"], sort_keys=True) for r in rest})
    rng.shuffle(keys)
    val_keys = set(keys[: max(1, round(0.12 * len(keys)))])
    val = [r for r in rest if json.dumps(r["facts"], sort_keys=True) in val_keys]
    train = [r for r in rest if json.dumps(r["facts"], sort_keys=True) not in val_keys]
    return {"train": train, "val": val, "test": test}


def main() -> None:
    """CLI entry point."""
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--incidents", type=int, default=320)
    ap.add_argument("--variants", type=int, default=12)
    ap.add_argument("--stress-share", type=float, default=0.25)
    ap.add_argument("--held-out", default=HELD_OUT_KIND)
    ap.add_argument("--seed", type=int, default=0)
    ap.add_argument("--out", type=Path, default=Path("data/llm"))
    args = ap.parse_args()
    records = collect_facts(args.incidents, args.seed)
    rows = expand(records, args.variants, args.stress_share, args.seed)
    parts = split(rows, args.held_out, args.seed)
    args.out.mkdir(parents=True, exist_ok=True)
    for name, items in parts.items():
        with (args.out / f"{name}.jsonl").open("w", encoding="utf-8") as f:
            for row in items:
                f.write(json.dumps(row) + "\n")
    stats = {
        "incidents": len(records),
        "pairs": {k: len(v) for k, v in parts.items()},
        "held_out_kind": args.held_out,
        "low_confidence_share": sum(r["low_confidence"] for r in rows) / max(1, len(rows)),
        "variables": sorted({label(v) for r in rows for v in [r["facts"]["recommendation"]["actions"][0]["variable"]]}),
    }
    (args.out / "stats.json").write_text(json.dumps(stats, indent=2), encoding="utf-8")
    print(json.dumps(stats, indent=2))


if __name__ == "__main__":
    main()
