"""Evaluate explanation generators on the held-out test split.

Metrics (computed per output, using the same validator the product uses):
  * numeric faithfulness  - every number in the text appears in ``facts`` (target >= 95%)
  * hallucination rate    - the text names a variable that is not in ``facts``
  * uncertainty compliance - low-confidence cases are explicitly flagged in the text

Generators: ``template`` (deterministic baseline, no model), ``gguf`` (CausalExplain-0.6B or any
GGUF via llama-cpp-python) and ``hf`` (a Hugging Face model directory, e.g. the base Qwen3-0.6B
for the "base vs fine-tuned" comparison).

Run: ``python llm/eval/evaluate.py --test data/llm/test.jsonl --gen template``
     ``python llm/eval/evaluate.py --test data/llm/test.jsonl --gen gguf --model models/causalexplain-0.6b-q4_k_m.gguf``
"""

from __future__ import annotations

import argparse
import json
import re
from collections.abc import Callable
from pathlib import Path
from typing import Any

from causaltwin.explain.llm import build_messages
from causaltwin.explain.templates import render
from causaltwin.explain.validate import validate

Generator = Callable[[dict[str, Any]], str]
FLAG_WORDS = re.compile(r"low confidence|uncertain|not (?:fully )?reliable|treat .* with caution|caution|shaky|unstable|failed", re.I)


def template_generator() -> Generator:
    """The deterministic template baseline."""
    return lambda facts: render(facts, 0)


def gguf_generator(model: Path, temperature: float = 0.2) -> Generator:
    """A local GGUF model through llama-cpp-python."""
    from llama_cpp import Llama

    llm = Llama(model_path=str(model), n_ctx=2048, verbose=False)

    def gen(facts: dict[str, Any]) -> str:
        out = llm.create_chat_completion(messages=build_messages(facts), temperature=temperature, max_tokens=400)
        return str(out["choices"][0]["message"]["content"]).strip()

    return gen


def hf_generator(model_dir: str, temperature: float = 0.2) -> Generator:
    """A Hugging Face causal LM (used for the un-tuned base model)."""
    import torch
    from transformers import AutoModelForCausalLM, AutoTokenizer

    tok = AutoTokenizer.from_pretrained(model_dir)
    model = AutoModelForCausalLM.from_pretrained(model_dir, torch_dtype=torch.float16, device_map="auto")

    def gen(facts: dict[str, Any]) -> str:
        prompt = tok.apply_chat_template(build_messages(facts), tokenize=False, add_generation_prompt=True)
        ids = tok(prompt, return_tensors="pt").to(model.device)
        out = model.generate(**ids, max_new_tokens=400, do_sample=temperature > 0, temperature=max(temperature, 1e-3))
        return str(tok.decode(out[0][ids["input_ids"].shape[1]:], skip_special_tokens=True)).strip()

    return gen


def score(rows: list[dict[str, Any]], gen: Generator, limit: int | None = None) -> dict[str, Any]:
    """Generate for each test row and compute the three metrics."""
    rows = rows[:limit] if limit else rows
    faithful = halluc = flagged = n_low = 0
    fallback = 0
    failures: list[dict[str, Any]] = []
    for row in rows:
        text = gen(row["facts"])
        v = validate(text, row["facts"])
        faithful += not v.bad_numbers
        halluc += bool(v.unknown_variables)
        fallback += not v.ok  # outputs the product would discard in favour of the template
        if row["low_confidence"]:
            n_low += 1
            flagged += bool(FLAG_WORDS.search(text))
        if not v.ok and len(failures) < 5:
            failures.append({"text": text, "bad_numbers": v.bad_numbers, "unknown": v.unknown_variables})
    n = max(1, len(rows))
    return {
        "n": len(rows),
        "numeric_faithfulness": faithful / n,
        "hallucination_rate": halluc / n,
        "uncertainty_compliance": (flagged / n_low) if n_low else None,
        "n_low_confidence": n_low,
        "discarded_by_validator": fallback / n,
        "examples_of_failures": failures,
    }


def main() -> None:
    """CLI entry point."""
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--test", type=Path, default=Path("data/llm/test.jsonl"))
    ap.add_argument("--gen", choices=["template", "gguf", "hf"], default="template")
    ap.add_argument("--model", default="")
    ap.add_argument("--limit", type=int, default=None)
    ap.add_argument("--json", type=Path, default=None)
    args = ap.parse_args()
    rows = [json.loads(line) for line in args.test.read_text(encoding="utf-8").splitlines() if line.strip()]
    if args.gen == "template":
        gen = template_generator()
    elif args.gen == "gguf":
        gen = gguf_generator(Path(args.model))
    else:
        gen = hf_generator(args.model)
    result = {"generator": args.gen, "model": args.model, **score(rows, gen, args.limit)}
    print(json.dumps(result, indent=2))
    if args.json:
        args.json.parent.mkdir(parents=True, exist_ok=True)
        merged: list[dict] = []
        if args.json.exists():
            prev = json.loads(args.json.read_text(encoding="utf-8"))
            merged = [r for r in prev.get("results", []) if (r.get("generator"), r.get("model")) != (result["generator"], result["model"])]
        args.json.write_text(json.dumps({"results": [*merged, result]}, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
