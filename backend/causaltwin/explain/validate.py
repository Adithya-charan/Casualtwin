"""Number validator: every number and every variable in a generated explanation must be in FACTS.

This is the safety net behind the LLM. If the model states a number that is not in the facts
(beyond rounding), or names a variable the facts do not mention, the output is discarded and the
deterministic template is used instead.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any

from causaltwin.explain.facts import Facts, variables_in
from causaltwin.simulator.spec import SPEC_BY_NAME

_NUMBER = re.compile(r"(?<![A-Za-z_])[-+]?\d+(?:\.\d+)?")


def _collect(node: Any, out: list[float]) -> None:
    if isinstance(node, bool):
        return
    if isinstance(node, int | float):
        out.append(float(node))
    elif isinstance(node, dict):
        for value in node.values():
            _collect(value, out)
    elif isinstance(node, list):
        for item in node:
            _collect(item, out)


def allowed_numbers(facts: Facts) -> list[float]:
    """Magnitudes that may appear in text: every number in the facts (signs are verbal)."""
    raw: list[float] = []
    _collect(facts, raw)
    return [abs(x) for x in raw]


def extract_numbers(text: str) -> list[float]:
    """Numbers stated in ``text`` (magnitudes; ``-7`` and ``7`` are both "7")."""
    return [abs(float(m)) for m in _NUMBER.findall(text)]


def _matches(value: float, allowed: list[float], tol: float = 0.51) -> bool:
    return any(abs(value - a) <= max(tol, 0.01 * a) for a in allowed)


@dataclass
class Validation:
    """Outcome of validating one explanation against its facts."""

    ok: bool
    bad_numbers: list[float] = field(default_factory=list)
    unknown_variables: list[str] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        """JSON-friendly form."""
        return {
            "ok": self.ok,
            "bad_numbers": self.bad_numbers,
            "unknown_variables": self.unknown_variables,
        }


def mentioned_variables(text: str) -> set[str]:
    """Variables referred to in ``text`` by id or by label."""
    lowered = text.lower()
    found = set()
    for name, spec in SPEC_BY_NAME.items():
        if name in lowered or spec.label.lower() in lowered:
            found.add(name)
    return found


def validate(text: str, facts: Facts) -> Validation:
    """Check that ``text`` only uses numbers and variables that ``facts`` supports."""
    allowed = allowed_numbers(facts)
    bad = [n for n in extract_numbers(text) if not _matches(n, allowed)]
    known = variables_in(facts)
    unknown = sorted(mentioned_variables(text) - known)
    return Validation(ok=not bad and not unknown, bad_numbers=bad, unknown_variables=unknown)
