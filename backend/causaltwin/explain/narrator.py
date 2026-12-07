"""Local transformers runtime for explanations (base Qwen3-0.6B, optionally with a LoRA adapter).

The model only writes prose: every number is computed by the engine, and the output is accepted
only if the validator finds no unsupported number or variable and the recommended action is named.
Anything else (no model, no torch, error, rejected text) yields the deterministic template.
Weights are read from disk only; nothing is downloaded.
"""

from __future__ import annotations

import re
import threading
import time
from pathlib import Path
from typing import Any

from causaltwin.explain.facts import Facts
from causaltwin.explain.llm import build_messages
from causaltwin.explain.templates import render
from causaltwin.explain.validate import mentioned_variables, validate


class Narrator:
    """Lazy-loading wrapper; ``available`` means the files and libraries are present."""

    def __init__(self, model_path: str | Path | None, adapter_path: str | Path | None = None,
                 max_new_tokens: int = 360, max_seconds: float = 60.0) -> None:
        self.model_path = Path(model_path) if model_path else None
        self.adapter_path = Path(adapter_path) if adapter_path else None
        self.max_new_tokens = max_new_tokens
        self.max_seconds = max_seconds  # generation time limit; model loading is not included
        self.timed_out = False
        self.error = ""  # permanent: files or libraries are missing
        self.last_error = ""  # transient: the latest call failed; the next one tries again
        self.load_seconds: float | None = None
        self.device = "not loaded"
        self._model: Any = None
        self._tok: Any = None
        self._lock = threading.RLock()
        #: Hold while reading ``timed_out`` / ``last_error`` after :meth:`generate`.
        self.call_lock = threading.RLock()
        if self.model_path is None or not (self.model_path / "config.json").exists():
            self.error = "no local model directory configured (llm.hf_model_path)"
        else:
            if self.adapter_path and not (self.adapter_path / "adapter_config.json").exists():
                self.error = "configured LoRA adapter not found (llm.adapter_path)"
                return
            try:
                import torch  # noqa: F401
                import transformers  # noqa: F401
            except ImportError as exc:
                self.error = f"missing library: {exc.name}"

    @property
    def available(self) -> bool:
        """Whether generation can be attempted."""
        return not self.error

    @property
    def name(self) -> str:
        """Model name shown to users, including any adapter."""
        if self.model_path is None:
            return "none"
        base = self.model_path.name
        return f"{base} + {self.adapter_path.name}" if self.adapter_path else base

    def _load(self) -> None:
        import torch
        from transformers import AutoModelForCausalLM, AutoTokenizer

        start = time.perf_counter()
        device = "cuda" if torch.cuda.is_available() else "cpu"
        path = str(self.model_path)
        self._tok = AutoTokenizer.from_pretrained(path, local_files_only=True)
        model = AutoModelForCausalLM.from_pretrained(
            path, local_files_only=True, dtype=torch.float16 if device == "cuda" else torch.float32,
        ).to(device)  # type: ignore[arg-type]
        if self.adapter_path:
            from peft import PeftModel

            # Fold the LoRA weights into the base weights: identical greedy output, fewer kernels per token.
            model = PeftModel.from_pretrained(model, str(self.adapter_path), local_files_only=True).merge_and_unload()
        self._model = model.eval()
        self.device = device
        self.load_seconds = round(time.perf_counter() - start, 2)

    def generate(self, facts: Facts) -> str | None:
        """Greedy completion for ``facts``; ``None`` if the model cannot run."""
        if not self.available:
            return None
        with self._lock:
            self.timed_out, self.last_error = False, ""
            try:
                import torch

                if self._model is None:
                    self._load()
                prompt = self._tok.apply_chat_template(
                    build_messages(facts), tokenize=False, add_generation_prompt=True, enable_thinking=False,
                )
                inputs = self._tok(prompt, return_tensors="pt").to(self.device)
                started = time.perf_counter()
                with torch.no_grad():
                    out = self._model.generate(
                        **inputs, max_new_tokens=self.max_new_tokens, do_sample=False, max_time=self.max_seconds,
                        pad_token_id=self._tok.eos_token_id,
                    )
                self.timed_out = time.perf_counter() - started >= self.max_seconds
                text = self._tok.decode(out[0, inputs["input_ids"].shape[1]:], skip_special_tokens=True)
                return str(text).replace("<think>", "").replace("</think>", "").strip()
            except Exception as exc:  # out of memory, corrupt weights, ...
                self.last_error = f"{type(exc).__name__}: {exc}"
                return None


def check(text: str, facts: Facts) -> tuple[bool, str]:
    """Whether ``text`` may be shown, and why not."""
    if re.search(r"\*\*|^\s*[-#]|[$₹€£]", text, re.MULTILINE):
        return False, "markdown or a currency that the facts do not contain"
    if not text.rstrip().endswith((".", "!", "?")):
        return False, "output was cut off"
    result = validate(text, facts)
    if not result.ok:
        return False, f"unsupported numbers {result.bad_numbers} or variables {result.unknown_variables}"
    guardian = facts.get("guardian")
    if guardian and not guardian.get("executable") and re.search(
        r"\bapproved\b|\bsafe to\b|\bwithin (?:the )?safe\b|\bis safe\b|\bsafe operating\b|\bsafe for\b", text, re.IGNORECASE
    ):
        return False, "claims safety or approval although the Safety Guardian did not approve execution"
    rec = facts.get("recommendation", {})
    actions = rec.get("actions", [])
    if actions:
        if not {a["variable"] for a in actions} & mentioned_variables(text):
            return False, "does not name the recommended action"
        percents = [float(x) for x in re.findall(r"(\d+(?:\.\d+)?)\s*(?:%|percent)", text)]
        needed = [abs(actions[0]["change_pct"]), rec["predicted_failure_probability_pct"]]
        if not all(any(abs(p - n) <= 0.51 for p in percents) for n in needed):
            return False, "does not state the change and the predicted risk in percent"
    return True, ""


def narrate(facts: Facts, narrator: Narrator | None) -> dict[str, Any]:
    """Summary paragraph with its provenance: model name, latency and execution status."""
    start = time.perf_counter()
    status, reason, text, model = "unavailable", "", None, "none"
    if narrator is None or not narrator.available:
        reason = narrator.error if narrator else "model not requested"
    else:
        model = narrator.name
        with narrator.call_lock:
            raw = narrator.generate(facts)
            timed_out, failure = narrator.timed_out, narrator.last_error
        if timed_out:
            status, reason = "timeout", f"generation exceeded {narrator.max_seconds:g} s"
        elif not raw:
            status, reason = "failed", failure or narrator.error or "empty output"
        else:
            ok, reason = check(raw, facts)
            status = "accepted" if ok else "rejected"
            text = raw if ok else None
    return {
        "text": text or render(facts, 0),
        "source": "llm" if text else "template",
        "model": model,
        "status": status,
        "reason": reason,
        "latency_ms": round(1000 * (time.perf_counter() - start)),
    }
