"""Turn an operator sentence into a validated intent, and ask back when it is ambiguous.

Rule based on purpose: it is deterministic, testable and cannot invent a request. This module only
classifies; answers come from the engine (see ``explain.qa``). Nothing is ever executed.
"""

from __future__ import annotations

import re
from typing import Literal

from pydantic import BaseModel

from causaltwin.explain.qa import find_variable

MACHINE = "M-01"
IntentName = Literal["clarify", "refuse_action", "explain_graph", "why", "what_if", "other"]


class Intent(BaseModel):
    """Structured reading of one question."""

    name: IntentName
    machine: str = MACHINE
    variable: str | None = None
    delta_pct: float | None = None
    question: str = ""  # normalised question handed to the engine
    message: str = ""  # reply for clarify / refuse_action


def parse_intent(text: str, machine: str = MACHINE) -> Intent:
    """Classify ``text``; ``clarify`` when the machine, sensor or size of change is unclear."""
    q = " ".join(text.lower().replace("_", " ").split())
    machines = re.findall(r"\b(?:machine\s*)?m[\s-]?0*(\d+)\b|\bmachine\s+0*(\d+)\b", q)
    own = str(int(machine.rsplit("-", 1)[-1]))
    other = sorted({a or b for a, b in machines} - {own})
    if other:
        return Intent(name="clarify", machine=machine, message=(
            f"This view is machine {machine}; I answer only for the machine selected in the top bar and have no data "
            f"for machine {', '.join(other)} here. Switch machine in the top bar, or ask about {machine}. "
            "(The Fleet page compares simulated machines.)"))
    if re.match(r"^(please\s+)?(apply|execute|set|shut ?down|stop|start|restart|increase|decrease|raise|lower|reduce)\b", q):
        return Intent(name="refuse_action", message=(
            "I never change the machine. Ask 'What happens if ... by N%?' for a prediction, "
            "or use 'Verify in simulator' on a recommendation."))
    if "graph" in q and re.search(r"\b(explain|describe|simple|show|what)\b", q):
        return Intent(name="explain_graph", question=q)
    variable = find_variable(q)
    if variable is None and re.search(r"overheat|too hot|heating", q):
        variable = "temperature"
    if re.search(r"\bcoolant\b", q) and not re.search(r"coolant (pressure|flow)", q):
        return Intent(name="clarify", message="Do you mean coolant pressure or coolant flow?")
    if re.search(r"what happens|what if|\bif (i|we)\b", q):
        if variable is None:
            return Intent(name="clarify", message="Which parameter do you want to change?")
        size = re.search(r"([-+]?\d+(?:\.\d+)?)\s*(?:%|percent)", q)
        if size is None:
            return Intent(name="clarify", variable=variable, message=(
                f"By how much? For example: 'What happens if {variable.replace('_', ' ')} increases by 5%?'"))
        delta = float(size.group(1))
        if delta > 0 and re.search(r"reduc|lower|decreas|drop|falls", q):
            delta = -delta
        if abs(delta) > 20:
            return Intent(name="clarify", variable=variable, message="The model is only used for changes up to ±20%.")
        verb = "reduce" if delta < 0 else "increase"
        return Intent(name="what_if", variable=variable, delta_pct=delta,
                      question=f"what happens if i {verb} {variable.replace('_', ' ')} by {abs(delta):g}%")
    asks_why = re.search(r"\bwhy\b|what(?:'s| is)? caus|causing|reason for", q)
    if asks_why and "root cause" not in q:
        if variable and variable != "failure_prob":
            return Intent(name="why", variable=variable, question=f"why is {variable.replace('_', ' ')} high")
        return Intent(name="other", question="what is the root cause")
    return Intent(name="other", variable=variable, question=q)
