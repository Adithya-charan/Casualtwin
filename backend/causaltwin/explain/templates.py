"""Deterministic explanation generator: the guaranteed fallback and the source of LLM training data.

``render(facts, variant)`` always works and only ever states numbers that are in ``facts``.
``variant`` selects among paraphrase banks (sentence wording and order) so the same facts can be
verbalised in many ways; variant 0 is the canonical text shown when the LLM is unavailable.
"""

from __future__ import annotations

import random
from typing import Any

from causaltwin.explain.facts import Facts

_OPENERS = [
    "Failure probability is currently {now}%.",
    "The machine has a {now}% predicted chance of failing.",
    "Right now the model puts the failure probability at {now}%.",
    "Current failure risk: {now}%.",
]
_ACTION = [
    "{verb} {label} by {amount}%",
    "{verb} {label} by {amount} percent",
    "Apply a {amount}% {noun} to {label}",
]
_EFFECT = [
    "This is predicted to bring the failure probability to {after}% (plausible range {low}% to {high}%), a reduction of {reduction} points.",
    "With that change the predicted failure probability falls to {after}% (range {low}% to {high}%), {reduction} points lower.",
    "Expected outcome: {after}% failure probability (range {low}% to {high}%), down {reduction} points.",
]
_TARGET_MET = [
    "This is below the {target}% target.",
    "That meets the {target}% target.",
]
_TARGET_MISSED = [
    "This does not reach the {target}% target, so it is a mitigation rather than a full fix.",
    "It stays above the {target}% target and should be treated as partial mitigation.",
]
_PATH = [
    "Causal chain: {chain}.",
    "The effect travels through this chain: {chain}.",
]
_INEFFECTIVE = [
    "Changing {names} produces negligible improvement ({detail}).",
    "In contrast, adjusting {names} barely helps ({detail}).",
]
_BLAME = [
    "Responsibility for the current risk: {blame}.",
    "Post-mortem attribution: {blame}.",
]
_BASELINE = [
    "A correlation-based model would instead change {label} by {amount}%, predicted to leave the failure probability at {after}%.",
    "For comparison, the SHAP baseline suggests changing {label} by {amount}%, with a predicted {after}% failure probability.",
]
_CONFIDENT = [
    "Confidence is {score}%.",
    "Overall confidence in this recommendation: {score}%.",
]
_LOW_CONF = [
    "Low confidence: {reasons}.",
    "Treat with caution - {reasons}.",
]
_SIDE = [
    "Side effects: {effects}.",
    "Expected collateral changes: {effects}.",
]


def _pick(bank: list[str], rng: random.Random) -> str:
    return rng.choice(bank)


def _fmt(x: float) -> str:
    """Compact number: ``7.0`` -> ``7``; ``7.5`` -> ``7.5``."""
    return str(int(x)) if float(x).is_integer() else f"{x:g}"


def guardian_sentence(guardian: dict[str, Any]) -> str:
    """One sentence stating the backend Safety Guardian's verdict; wording never upgrades a verdict."""
    decision = str(guardian.get("decision", ""))
    why = "; ".join(str(r) for r in guardian.get("reasons", []) if r) or "see the Safety page"
    if decision == "APPROVED":
        return "Safety Guardian: approved, every checked limit holds."
    if decision == "WARNING":
        return f"Safety Guardian: allowed with a stated trade-off ({why})."
    if decision == "HUMAN_REVIEW":
        return f"Safety Guardian: human review required, so this is not approved for automatic execution ({why})."
    if decision == "REJECTED":
        return f"Safety Guardian: rejected, this change cannot be applied ({why})."
    return "Safety Guardian: no verdict available, so this is not approved for execution."


def render(facts: Facts, variant: int = 0) -> str:
    """Verbalise ``facts``; ``variant`` picks wording (0 is the canonical text)."""
    rng = random.Random(variant)
    rec = facts["recommendation"]
    sentences: list[str] = []
    order_effect_first = variant % 3 == 1

    sentences.append(_pick(_OPENERS, rng).format(now=facts["failure_probability_now_pct"]))

    parts = []
    for a in rec["actions"]:
        change = float(a["change_pct"])
        verb = "Raise" if change > 0 else "Lower"
        noun = "increase" if change > 0 else "reduction"
        parts.append(
            _pick(_ACTION, rng).format(
                verb=verb, label=a["label"], amount=_fmt(abs(change)), noun=noun
            )
        )
    subject = " and ".join(parts)
    effect = _pick(_EFFECT, rng).format(
        subject=subject,
        after=rec["predicted_failure_probability_pct"],
        low=rec["interval_low_pct"],
        high=rec["interval_high_pct"],
        reduction=rec["risk_reduction_pct"],
    )
    if subject not in effect:  # banks that do not use {subject} still need the action stated
        effect = f"{subject}. {effect}"
    sentences.append(effect)
    target = facts["target_probability_pct"]
    sentences.append(_pick(_TARGET_MET if rec["meets_target"] else _TARGET_MISSED, rng).format(target=target))

    path = facts.get("causal_path") or []
    if path:
        chain = " -> ".join([path[0]["from_label"], *[p["to_label"] for p in path]])
        lags = ", ".join(_fmt(p["lag_steps"]) for p in path)
        sentences.append(_pick(_PATH, rng).format(chain=chain) + f" (lags in steps: {lags})")
    if facts.get("ineffective"):
        ine = facts["ineffective"]
        names = ", ".join(i["label"] for i in ine)
        detail = "; ".join(
            f"{i['label']}: even a {_fmt(abs(i['best_change_pct']))}% change "
            + (
                "barely moves the risk"
                if i["risk_reduction_pct"] < 3
                else f"lowers the risk by only {i['risk_reduction_pct']} points"
            )
            for i in ine
        )
        sentences.append(_pick(_INEFFECTIVE, rng).format(names=names, detail=detail))
    if facts.get("root_cause_blame"):
        blame = ", ".join(f"{b['label']} {b['share_pct']}%" for b in facts["root_cause_blame"])
        sentences.append(_pick(_BLAME, rng).format(blame=blame))
    if facts.get("side_effects"):
        effects = ", ".join(
            f"{s['label']} {'+' if s['change_pct'] > 0 else '-'}{_fmt(abs(s['change_pct']))}%"
            for s in facts["side_effects"]
        )
        sentences.append(_pick(_SIDE, rng).format(effects=effects))
    if facts.get("baseline"):
        b = facts["baseline"]
        sentences.append(
            _pick(_BASELINE, rng).format(
                label=b["label"],
                amount=_fmt(abs(b["change_pct"])),
                after=b["predicted_failure_probability_pct"],
            )
        )
    sentences.append(_pick(_CONFIDENT, rng).format(score=facts["confidence"]["score_pct"]))
    reasons = list(facts.get("low_confidence_reasons") or [])
    reasons.extend(
        f"refutation '{name}' failed"
        for name, status in facts["confidence"].get("refutations", {}).items()
        if status == "failed" and f"refutation '{name}' failed" not in reasons
    )
    if reasons:
        sentences.append(_pick(_LOW_CONF, rng).format(reasons="; ".join(reasons)))
    guardian = facts.get("guardian")
    if guardian:
        sentences.append(guardian_sentence(guardian))
    if not rec.get("safe", True):
        sentences.append("Warning: this change pushes another variable outside its safe range.")
    if order_effect_first and len(sentences) > 3:
        sentences[0], sentences[1] = sentences[1], sentences[0]
    return " ".join(sentences)
