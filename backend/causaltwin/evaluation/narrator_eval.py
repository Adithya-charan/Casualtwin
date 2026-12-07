"""Explanation quality of the local model, before and after the validator.

Per raw output: *accepted* = passes ``narrator.check`` (what the app would show); *invalid* = the
rest; *unsupported claim* = states a number or variable that is not in the facts; *fact accuracy* =
share of four key facts (risk now, predicted risk, action variable, size of change) it states.
Causal faithfulness = share of explicit "A -> B" claims that are links of the facts' causal path;
direction accuracy = share of outputs saying increase/decrease for the action with the right sign.
Causal wording in free prose is not scored. Every raw output is saved so scores can be audited. Facts come
from the held-out split ``data/llm/test.jsonl``. The check does not verify wording such as direction.

Run from ``backend/``: ``python -m causaltwin.evaluation.narrator_eval --n 30 --json ../docs/results/narrator.json``
"""

from __future__ import annotations

import argparse
import copy
import csv
import gc
import json
import random
import re
import time
from collections import Counter
from itertools import pairwise
from pathlib import Path
from typing import Any

import numpy as np
import torch

from causaltwin.explain.facts import Facts
from causaltwin.explain.narrator import Narrator, check
from causaltwin.explain.validate import (
    extract_numbers,
    mentioned_variables,
    validate,
)
from causaltwin.simulator.spec import SPEC_BY_NAME

ROOT = Path(__file__).resolve().parents[3]


def coverage(text: str, facts: Facts) -> float:
    """Share of the four key facts that the text states."""
    rec = facts["recommendation"]
    numbers = extract_numbers(text)
    wanted = [facts["failure_probability_now_pct"], rec["predicted_failure_probability_pct"],
              abs(rec["actions"][0]["change_pct"])]
    hits = [any(abs(n - w) <= 0.51 for n in numbers) for w in wanted]
    hits.append(rec["actions"][0]["variable"] in mentioned_variables(text))
    return sum(hits) / len(hits)


def causal_claims(text: str, facts: Facts) -> tuple[int, int]:
    """``(correct, total)`` explicit "A -> B" claims between named variables."""
    labels = {e[f"{k}_label"].lower() for e in facts["causal_path"] for k in ("from", "to")}
    labels |= {spec.label.lower() for spec in SPEC_BY_NAME.values()}
    names = "|".join(sorted(map(re.escape, labels), key=len, reverse=True))
    clean = text.lower().replace("*", "").replace("→", "->")
    pairs: list[tuple[str, str]] = []
    for chain in re.findall(rf"(?:{names})(?:\s*->\s*(?:{names}))+", clean):
        nodes = [n.strip() for n in chain.split("->")]
        pairs += list(pairwise(nodes))
    truth = {(e["from_label"].lower(), e["to_label"].lower()) for e in facts["causal_path"]}
    return sum(p in truth for p in pairs), len(pairs)


def direction(text: str, facts: Facts) -> bool | None:
    """Whether the stated direction of the recommended change is right (``None`` if not stated)."""
    action = facts["recommendation"]["actions"][0]
    name = re.escape(action["label"].lower())
    clean = text.lower().replace("*", "")

    def says(verbs: str) -> bool:
        near = rf"(?:{verbs})\w*\s+{name}"
        later = rf"(?:{verbs})\w*\s+(?:to\s+|in\s+)?{name}"
        return re.search(f"{near}|{later}", clean) is not None

    up, down = says("increas|rais"), says("decreas|reduc|lower")
    if up == down:
        return None
    return up is bool(action["change_pct"] > 0)


def identification(text: str, facts: Facts) -> dict[str, bool]:
    """Fault (top-blamed cause), components (whole causal path) and intervention named correctly.

    The facts carry no fault-type label, so "fault" means the top root cause given in the facts.
    """
    clean = text.lower().replace("*", "")
    blame = facts.get("root_cause_blame") or []
    top = blame[0] if blame else None
    fault = False
    if top:
        name, share = top["label"].lower(), top["share_pct"]
        sentences = re.split(r"(?<=[.!?])\s+|\n", clean)
        fault = f"{name} {share}%" in clean or f"{name} ({share}%" in clean or any(
            name in s and re.search(r"root cause|main cause|primary cause|responsib", s)
            and all(b["label"].lower() not in s or b["share_pct"] <= share for b in blame) for s in sentences)
    path = {e[f"{k}_label"].lower() for e in facts["causal_path"] for k in ("from", "to")}
    action = facts["recommendation"]["actions"][0]
    size = any(abs(n - abs(action["change_pct"])) <= 0.51 for n in extract_numbers(text))
    return {
        "fault_correct": bool(fault),
        "components_correct": bool(path) and all(p in clean for p in path),
        "intervention_correct": action["label"].lower() in clean and size and direction(text, facts) is True,
    }


def perturb(facts: Facts, rng: random.Random) -> Facts:
    """The same structure with new numbers, so a memorised answer would be wrong."""
    new = copy.deepcopy(facts)
    rec = new["recommendation"]
    new["failure_probability_now_pct"] = rng.randint(51, 99)
    rec["predicted_failure_probability_pct"] = rng.randint(2, 29)
    change = float(rng.choice([x for x in range(2, 20) if x != abs(rec["actions"][0]["change_pct"])]))
    rec["actions"][0]["change_pct"] = change
    rec["summary"] = f"{rec['actions'][0]['variable']} +{change:g}%"
    rec["interval_low_pct"] = max(0, rec["predicted_failure_probability_pct"] - 3)
    rec["interval_high_pct"] = rec["predicted_failure_probability_pct"] + 3
    rec["risk_reduction_pct"] = new["failure_probability_now_pct"] - rec["predicted_failure_probability_pct"]
    rec["cost"] = change
    return new


def split_overlap() -> dict[str, Any]:
    """How much of the held-out split already occurs in training."""
    def load(name: str) -> list[list[dict[str, str]]]:
        text = (ROOT / f"data/llm/{name}.jsonl").read_text(encoding="utf-8")
        return [json.loads(line)["messages"] for line in text.splitlines() if line.strip()]

    train, test = load("train"), load("test")
    facts, answers = {m[1]["content"] for m in train}, {m[2]["content"] for m in train}
    return {"train": len(train), "test": len(test),
            "test_facts_seen_in_training": sum(m[1]["content"] in facts for m in test),
            "test_answers_seen_in_training": sum(m[2]["content"] in answers for m in test)}


def main() -> None:
    """Run the evaluation."""
    ap = argparse.ArgumentParser()
    ap.add_argument("--n", type=int, default=60)
    ap.add_argument("--json", type=Path, default=None)
    args = ap.parse_args()
    lines = (ROOT / "data/llm/test.jsonl").read_text(encoding="utf-8").splitlines()
    rows = lines[:: max(1, len(lines) // args.n)][: args.n]
    cases = [json.loads(json.loads(r)["messages"][1]["content"].removeprefix("FACTS: ")) for r in rows]
    base = ROOT / "models/qwen3-0.6b"
    adapter = ROOT / "models/causalexplain-lora/runs/checkpoint-40"
    out: list[dict[str, Any]] = []
    for label, narrator in (("base", Narrator(base, max_new_tokens=300)),
                            ("partial_adapter_checkpoint40", Narrator(base, adapter, max_new_tokens=300))):
        ok, cov, lat, outputs, unsupported, reasons = [], [], [], [], [], []
        claims, directions, idents = [], [], []
        train_answers = {json.loads(x)["messages"][2]["content"].strip() for x in
                         (ROOT / "data/llm/train.jsonl").read_text(encoding="utf-8").splitlines() if x.strip()}
        for facts in cases:
            start = time.perf_counter()
            text = narrator.generate(facts)
            if text is None:
                raise SystemExit(f"{label}: {narrator.error or narrator.last_error}")
            lat.append(time.perf_counter() - start)
            accepted, reason = check(text, facts)
            ok.append(accepted)
            reasons.append(reason.split(" [")[0] if reason else "accepted")
            unsupported.append(not validate(text, facts).ok)
            cov.append(coverage(text, facts))
            claims.append(causal_claims(text, facts))
            directions.append(direction(text, facts))
            idents.append(identification(text, facts))
            outputs.append({"facts": facts, **idents[-1], "copies_training_answer": text.strip() in train_answers, "causal_claims": claims[-1], "direction_correct": directions[-1], "text": text, "accepted": accepted, "reason": reason, "seconds": round(lat[-1], 2)})
        out.append({
            "model": label, "device": narrator.device, "n": len(cases), "load_seconds": narrator.load_seconds,
            "faithful_rate": float(np.mean(ok)), "invalid_rate": float(1 - np.mean(ok)),
            "unsupported_claim_rate": float(np.mean(unsupported)),
            "evidence_coverage": float(np.mean(cov)),
            "outcomes": dict(Counter(reasons)),
            "acceptance_rate": float(np.mean(ok)),
            **{key.replace("_correct", "_accuracy"): float(np.mean([i[key] for i in idents])) for key in idents[0]},
            "unsupported_causal_claims": sum(t - c for c, t in claims),
            "total_causal_claims": sum(t for _, t in claims),
            "copies_of_training_answers": sum(o["copies_training_answer"] for o in outputs),
            "outputs_with_causal_claims": sum(t > 0 for _, t in claims),
            "causal_faithfulness": sum(c for c, _ in claims) / max(1, sum(t for _, t in claims)),
            "outputs_stating_direction": sum(d is not None for d in directions),
            "direction_accuracy": sum(d is True for d in directions) / max(1, sum(d is not None for d in directions)),
            "latency_s_median": float(np.median(lat[1:])), "latency_s_p95": float(np.percentile(lat[1:], 95)),
        })
        print(json.dumps(out[-1], indent=1), flush=True)
        out[-1]["outputs"] = outputs
        rng = random.Random(0)
        probes = []
        for facts in cases[:15]:
            changed = perturb(facts, rng)
            text = narrator.generate(changed) or ""
            probes.append({"facts": changed, "text": text, "accepted": check(text, changed)[0],
                           **identification(text, changed)})
        out[-1]["perturbed_numbers"] = {
            "n": len(probes), "accepted_rate": float(np.mean([p["accepted"] for p in probes])),
            "intervention_accuracy": float(np.mean([p["intervention_correct"] for p in probes])),
            "outputs": probes,
        }
        print(label, "perturbed", out[-1]["perturbed_numbers"]["accepted_rate"],
              out[-1]["perturbed_numbers"]["intervention_accuracy"], flush=True)
        del narrator
        gc.collect()
        torch.cuda.empty_cache()
    if args.json:
        meta = {"seed": 0, "decoding": "greedy", "test_file": "data/llm/test.jsonl", "split_overlap": split_overlap()}
        args.json.write_text(json.dumps({"meta": meta, "results": out}, indent=1), encoding="utf-8")
        columns = ["accepted", "reason", "seconds", "fault_correct", "components_correct",
                   "intervention_correct", "direction_correct", "copies_training_answer", "text"]
        with args.json.with_suffix(".csv").open("w", newline="", encoding="utf-8") as handle:
            writer = csv.writer(handle)
            writer.writerow(["model", "case", *columns])
            for result in out:
                for i, row in enumerate(result["outputs"]):
                    writer.writerow([result["model"], i, *[row[c] for c in columns]])


if __name__ == "__main__":
    main()
