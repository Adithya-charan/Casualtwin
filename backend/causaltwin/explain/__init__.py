"""Confidence and explanation layer: attribution, facts, templates, validator, local LLM, Q&A.

``explain.qa`` depends on :mod:`causaltwin.twin` and is therefore imported explicitly, not here.
"""

from causaltwin.explain.attribution import (
    CAUSE_CANDIDATES,
    Blame,
    PostMortem,
    attribute_failure,
    healthy_reference,
)
from causaltwin.explain.facts import Facts, build_facts, variables_in
from causaltwin.explain.llm import ExplainLLM, Explanation, build_messages, explain
from causaltwin.explain.templates import render
from causaltwin.explain.validate import Validation, validate

__all__ = [
    "CAUSE_CANDIDATES",
    "Blame",
    "ExplainLLM",
    "Explanation",
    "Facts",
    "PostMortem",
    "Validation",
    "attribute_failure",
    "build_facts",
    "build_messages",
    "explain",
    "healthy_reference",
    "render",
    "validate",
    "variables_in",
]
