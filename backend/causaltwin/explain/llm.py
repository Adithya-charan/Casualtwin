"""Local LLM runtime for CausalExplain-0.6B (GGUF via llama-cpp-python) with validated fallback.

No network, no API key: the model is a GGUF file on disk. If ``llama-cpp-python`` or the model
file is missing, or the model's output fails the number validator, the deterministic template
explanation is used. The demo therefore never depends on the LLM being perfect.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from causaltwin.explain.facts import Facts
from causaltwin.explain.templates import render
from causaltwin.explain.validate import Validation, validate

SYSTEM_PROMPT = "Explain causal analysis faithfully. Use only numbers from FACTS."


def build_messages(facts: Facts) -> list[dict[str, str]]:
    """The chat prompt used both for fine-tuning and for inference."""
    return [
        {"role": "system", "content": SYSTEM_PROMPT},
        {"role": "user", "content": "FACTS: " + json.dumps(facts, separators=(",", ":"), sort_keys=True)},
    ]


@dataclass
class Explanation:
    """The text shown to the user and how it was produced."""

    text: str
    source: str  # "llm" | "template"
    validation: Validation
    note: str = ""

    def to_dict(self) -> dict[str, Any]:
        """JSON-friendly form."""
        return {
            "text": self.text,
            "source": self.source,
            "validator": self.validation.to_dict(),
            "note": self.note,
        }


class ExplainLLM:
    """Thin wrapper over a local GGUF model; ``available`` is False if it cannot be loaded."""

    def __init__(self, model_path: str | Path | None, n_ctx: int = 2048, temperature: float = 0.2):
        self.model_path = Path(model_path) if model_path else None
        self.temperature = temperature
        self.n_ctx = n_ctx
        self._llm: Any = None
        self.error: str = ""
        if self.model_path is None or not self.model_path.exists():
            self.error = "model file not found"
            return
        try:
            from llama_cpp import Llama

            self._llm = Llama(model_path=str(self.model_path), n_ctx=n_ctx, verbose=False)
        except Exception as exc:  # llama-cpp not installed or model unreadable
            self.error = f"{type(exc).__name__}: {exc}"

    @property
    def available(self) -> bool:
        """Whether a model is loaded and can generate."""
        return self._llm is not None

    def generate(self, facts: Facts, max_tokens: int = 400) -> str | None:
        """Raw model output for ``facts`` (``None`` when unavailable)."""
        if self._llm is None:
            return None
        out = self._llm.create_chat_completion(
            messages=build_messages(facts), temperature=self.temperature, max_tokens=max_tokens
        )
        return str(out["choices"][0]["message"]["content"]).strip()


def explain(facts: Facts, llm: ExplainLLM | None = None, variant: int = 0) -> Explanation:
    """LLM explanation if it passes validation, else the deterministic template."""
    template = render(facts, variant)
    if llm is None or not llm.available:
        reason = "LLM not configured" if llm is None else f"LLM unavailable ({llm.error})"
        return Explanation(template, "template", validate(template, facts), reason)
    text = llm.generate(facts)
    if not text:
        return Explanation(template, "template", validate(template, facts), "empty LLM output")
    check = validate(text, facts)
    if check.ok:
        return Explanation(text, "llm", check)
    return Explanation(
        template, "template", validate(template, facts),
        f"LLM output rejected by validator (numbers {check.bad_numbers}, variables {check.unknown_variables})",
    )
