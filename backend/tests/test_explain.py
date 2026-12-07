"""Tests for templates, the number validator and the explanation fallback."""

from __future__ import annotations

from typing import Any

import numpy as np
import pytest

from causaltwin.explain import explain
from causaltwin.explain.facts import build_facts
from causaltwin.explain.templates import render
from causaltwin.explain.validate import extract_numbers, validate
from causaltwin.twin import TwinModel


@pytest.fixture(scope="module")
def facts(twin: TwinModel, broken_history: np.ndarray) -> Any:
    res = twin.recommend(broken_history, refute=False, combined=False)
    assert res.recommendations
    return build_facts(res, res.recommendations[0], twin.postmortem(broken_history))


def test_template_text_validates_for_every_variant(facts: Any) -> None:
    for variant in range(6):
        text = render(facts, variant)
        v = validate(text, facts)
        assert v.ok, (variant, v.bad_numbers, v.unknown_variables, text)


def test_validator_rejects_invented_number(facts: Any) -> None:
    assert not validate(render(facts, 0) + " This also saves 987654 units.", facts).ok


def test_extract_numbers() -> None:
    assert extract_numbers("raise by 7.5% from 82 to 31") == [7.5, 82.0, 31.0]


def test_explain_falls_back_to_template_without_llm(facts: Any) -> None:
    out = explain(facts, llm=None)
    assert out.source == "template"
    assert out.validation.ok
    assert out.text
