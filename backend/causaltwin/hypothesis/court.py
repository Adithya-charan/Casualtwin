"""Hypothesis Court: judge an operator's belief "A causes B within n steps" with evidence.

Evidence (all computed locally):

1. **Association after adjustment** – partial correlation of ``A(t-lag)`` with ``B(t)`` given both
   variables' own past and A's graph parents (backdoor adjustment), computed per training episode so
   the interval and sign consistency come from independent runs.
2. **Placebo** – the same test with A taken from a *different* episode.
3. **Model effect** – predicted change in B under ``do(A +10%)``, across bootstrap models.
4. **Graph robustness** – share of plausible graph variants with a directed path A → B.
5. **Time order** – in remembered incidents, did A leave its healthy band before B?

Verdicts: ``supported`` / ``contradicted`` / ``insufficient_evidence``. "Contradicted" needs the
strongest lag's whole interval to lie near zero and no route in any graph variant (or the opposite
learned direction); it is still evidence of absence only within what was observed. The free-text parser is a keyword rule, not a language model.
"""

from __future__ import annotations

import re
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any

import numpy as np
from numpy.typing import NDArray

from causaltwin.safety import DEFAULT_LIMITS, SafetyLimits, hard_violations
from causaltwin.scm.model import Intervention, StructuralCausalModel
from causaltwin.simulator.spec import ACTIONABLE, SPEC_BY_NAME, TARGET

Array = NDArray[np.float64]
MIN_R = 0.05
MIN_CONSISTENCY = 0.8
MIN_EFFECT_SD = 0.1
MAX_LAG = 10
ALIASES = {"failure": TARGET, "failure risk": TARGET, "current": "motor_current", "pressure": "coolant_pressure",
           "flow": "coolant_flow", "wear": "bearing_wear", "noise": "acoustic_noise", "power": "power_draw",
           "ambient": "ambient_temp", "lubricant": "lubricant_level", "temperature": "temperature"}


@dataclass(frozen=True)
class Hypothesis:
    """``source`` causes ``target`` within ``max_lag`` steps."""

    source: str
    target: str
    max_lag: int = 5

    def text(self) -> str:
        """Plain-language form shown back to the operator for confirmation."""
        a, b = SPEC_BY_NAME[self.source].label, SPEC_BY_NAME[self.target].label
        return f"{a} causes {b} within {self.max_lag} steps"

    def validate(self, names: Sequence[str]) -> None:
        """Raise ``ValueError`` for unknown or impossible hypotheses."""
        if self.source not in names or self.target not in names:
            raise ValueError("unknown variable")
        if self.source == self.target:
            raise ValueError("source and target must differ")
        if self.source == TARGET:
            raise ValueError("failure risk is the monitored outcome; it cannot be the cause")
        if not 1 <= self.max_lag <= MAX_LAG:
            raise ValueError(f"max_lag must be between 1 and {MAX_LAG}")


def parse_text(text: str, names: Sequence[str]) -> Hypothesis | None:
    """Keyword parser for "X causes Y [within N]"; ``None`` when unsure (use the form instead)."""
    low = text.lower().replace("_", " ")
    parts = re.split(r"\b(?:causes?|drives?|affects?|raises?|lowers?|increases?|reduces?|leads? to)\b", low)
    if len(parts) != 2:
        return None
    keys = {n.replace("_", " "): n for n in names}
    keys.update({SPEC_BY_NAME[n].label.lower(): n for n in names})
    keys.update({k: v for k, v in ALIASES.items() if v in names})

    def find(chunk: str) -> str | None:
        hits = [(k, v) for k, v in keys.items() if re.search(rf"\b{re.escape(k)}\b", chunk)]
        if not hits:
            return None
        longest = max(len(k) for k, _ in hits)
        found = {v for k, v in hits if len(k) == longest}
        return found.pop() if len(found) == 1 else None

    lag = re.search(r"\b(?:within|lag(?: of)?|after)\s*(?:<=|≤)?\s*(\d+)", parts[1])
    source, target = find(parts[0]), find(parts[1][: lag.start()] if lag else parts[1])
    if source is None or target is None or source == target:
        return None
    return Hypothesis(source, target, min(MAX_LAG, max(1, int(lag.group(1)))) if lag else 5)


def _partial_r(y: Array, x: Array, z: Array) -> float:
    design = np.column_stack([np.ones(len(y)), z])
    rx = x - design @ np.linalg.lstsq(design, x, rcond=None)[0]
    ry = y - design @ np.linalg.lstsq(design, y, rcond=None)[0]
    denom = float(np.sqrt((rx @ rx) * (ry @ ry)))
    return float(rx @ ry) / denom if denom > 1e-9 else 0.0


def _episode_r(twin: Any, hyp: Hypothesis, lag: int, shift_source: int = 0) -> Array:
    """Partial correlation in each training episode (``shift_source`` borrows A from another episode)."""
    data = twin.data
    i, j = data.column(hyp.source), data.column(hyp.target)
    parents = [(data.column(e.source), e.lag) for e in twin.scm.graph.edges
               if e.target == hyp.source and e.source != hyp.source and e.source != hyp.target]
    back = lag + max([1, *(p_lag for _, p_lag in parents)])
    out = []
    eps = data.episodes
    for k, ep in enumerate(eps):
        other = eps[(k + shift_source) % len(eps)]
        n = min(len(ep), len(other))
        if n <= back + 30:
            continue
        t = np.arange(back, n)
        z = [ep[t - lag - 1, j], ep[t - lag - 1, i]] + [ep[t - lag - p_lag, c] for c, p_lag in parents]
        out.append(_partial_r(ep[t, j], other[t - lag, i], np.column_stack(z)))
    return np.array(out)


def _association(twin: Any, hyp: Hypothesis) -> dict[str, Any]:
    by_lag = {lag: _episode_r(twin, hyp, lag) for lag in range(1, hyp.max_lag + 1)}
    lag = max(by_lag, key=lambda k: abs(by_lag[k].mean()))
    r = by_lag[lag]
    mean = float(r.mean())
    half = 2.0 * float(r.std(ddof=1)) / np.sqrt(len(r)) if len(r) > 1 else 1.0
    consistency = float((np.sign(r) == np.sign(mean)).mean())
    placebo = float(np.abs(_episode_r(twin, hyp, lag, shift_source=7).mean()))
    passed_placebo = abs(mean) > 3 * placebo
    found = abs(mean) >= MIN_R and abs(mean) > half and consistency >= MIN_CONSISTENCY and passed_placebo
    return {"lag": lag, "r": mean, "low": mean - half, "high": mean + half, "consistency": consistency,
            "placebo_r": placebo, "placebo_passed": passed_placebo, "found": bool(found), "episodes": len(r)}


def has_path(scm: StructuralCausalModel, source: str, target: str) -> bool:
    """Whether the model's graph has a directed route from ``source`` to ``target``."""
    seen, stack = {source}, [source]
    while stack:
        node = stack.pop()
        for e in scm.graph.edges:
            if e.source == node and e.target not in seen:
                if e.target == target:
                    return True
                seen.add(e.target)
                stack.append(e.target)
    return False


def _histories(twin: Any, n: int = 3) -> list[Array]:
    eps = twin.data.episodes
    return [eps[k * (len(eps) // n)][60:100] for k in range(n)]


def _target_shift(scm: StructuralCausalModel, history: Array, hyp: Hypothesis, delta: float) -> float:
    roll = scm.simulate(history, [(), (Intervention(hyp.source, delta),)], n_samples=20, seed=5)
    series = roll.series(hyp.target)[-10:].mean(axis=(0, 2))
    return float(series[1] - series[0])


def _effect(twin: Any, hyp: Hypothesis, sd: float) -> dict[str, Any]:
    models = [twin.scm, *twin.models]
    values = np.array([np.mean([_target_shift(m, h, hyp, 10.0) for h in _histories(twin)]) for m in models]) / sd
    low, high = float(values.min()), float(values.max())
    found = (low > 0 or high < 0) and abs(float(values[0])) >= MIN_EFFECT_SD
    return {"delta_pct": 10.0, "effect_sd": float(values[0]), "low": low, "high": high, "found": bool(found), "models": len(models)}


def _time_order(hyp: Hypothesis, entries: Sequence[Any]) -> dict[str, Any]:
    first = second = 0
    for e in entries:
        t = dict(e.fingerprint.order)
        if hyp.source in t and hyp.target in t and t[hyp.source] != t[hyp.target]:
            first += t[hyp.source] < t[hyp.target]
            second += t[hyp.source] > t[hyp.target]
    return {"source_first": int(first), "target_first": int(second)}


def suggest_experiment(
    twin: Any, hyp: Hypothesis, history: Array, sd: float, limits: SafetyLimits = DEFAULT_LIMITS
) -> dict[str, Any]:
    """Smallest safe change of the source whose predicted effect on the target is visible."""
    if hyp.source not in ACTIONABLE:
        return {"possible": False, "reason": f"{SPEC_BY_NAME[hyp.source].label} cannot be set by an operator, so no experiment can test this directly."}
    options: list[tuple[float, float]] = []
    for size in (3.0, 5.0, 8.0, 10.0):
        for delta in (size, -size):
            if hard_violations(twin.scm, history, (Intervention(hyp.source, delta),), limits):
                continue
            shift = abs(_target_shift(twin.scm, history, hyp, delta)) / sd
            options.append((delta, shift))
            if shift >= 0.5:
                return {"possible": True, "var": hyp.source, "delta_pct": delta, "predicted_effect_sd": round(shift, 2),
                        "reason": "Smallest safe change predicted to move the target visibly."}
    if not options:
        return {"possible": False, "reason": "Every candidate change would break a hard operating limit."}
    delta, shift = max(options, key=lambda o: o[1])
    return {"possible": True, "var": hyp.source, "delta_pct": delta, "predicted_effect_sd": round(shift, 2),
            "reason": "The model predicts only a small effect; this is the most informative safe change."}


def judge(
    twin: Any,
    hyp: Hypothesis,
    variants: Sequence[Any],
    healthy_sd: Array,
    entries: Sequence[Any] = (),
    history: Array | None = None,
    limits: SafetyLimits = DEFAULT_LIMITS,
) -> dict[str, Any]:
    """Collect the evidence and return the ruling."""
    hyp.validate(twin.names)
    sd = max(float(healthy_sd[list(twin.names).index(hyp.target)]), 1e-6)
    assoc = _association(twin, hyp)
    effect = _effect(twin, hyp, sd)
    share = float(np.mean([has_path(v.scm, hyp.source, hyp.target) for v in variants]))
    forward = has_path(twin.scm, hyp.source, hyp.target)
    reverse = hyp.target != TARGET and has_path(twin.scm, hyp.target, hyp.source)
    order = _time_order(hyp, entries)

    if assoc["found"] and share >= 1.0:
        verdict, why = "supported", "The adjusted association holds across runs and every plausible graph has a route for it."
    elif max(abs(assoc["low"]), abs(assoc["high"])) < MIN_R and share == 0 and not effect["found"]:
        verdict, why = "contradicted", "No detectable effect: the association is near zero and no plausible graph has a route. Weak real links can look like this (about 1 in 4 such rulings was wrong in simulator testing)."
    elif reverse and not forward and not assoc["found"]:
        verdict, why = "contradicted", "The learned direction is the opposite and the claimed direction shows no association."
    elif assoc["found"] and share > 0:
        verdict, why = "insufficient_evidence", "There is an association, but the route depends on an uncertain edge: it vanishes in some plausible graphs."
    else:
        verdict, why = "insufficient_evidence", "The pieces of evidence disagree or are too weak to decide."

    def item(name: str, favours: bool | None, detail: str) -> dict[str, Any]:
        return {"name": name, "favours": favours, "detail": detail}

    evidence = [
        item("Association after adjustment", assoc["found"],
             f"partial r={assoc['r']:+.3f} [{assoc['low']:+.3f}, {assoc['high']:+.3f}] at lag {assoc['lag']}, same sign in {round(100 * assoc['consistency'])}% of {assoc['episodes']} runs"),
        item("Placebo test", assoc["placebo_passed"], f"placebo r={assoc['placebo_r']:.3f} against real r={abs(assoc['r']):.3f}"),
        item("Model effect of do(+10%)", effect["found"],
             f"{effect['effect_sd']:+.2f} healthy SD (range {effect['low']:+.2f} to {effect['high']:+.2f} over {effect['models']} models)"),
        item("Robustness across graphs", share >= 1.0, f"a route exists in {round(100 * share)}% of {len(variants)} plausible graphs"),
        item("Time order in past incidents",
             None if order["source_first"] + order["target_first"] == 0 else order["source_first"] > order["target_first"],
             f"source moved first in {order['source_first']}, target first in {order['target_first']} remembered incidents"),
    ]
    experiment = suggest_experiment(twin, hyp, history, sd, limits) if history is not None else None
    return {
        "label": "Predicted (model)",
        "hypothesis": {"source": hyp.source, "target": hyp.target, "max_lag": hyp.max_lag, "text": hyp.text()},
        "verdict": verdict,
        "reason": why,
        "evidence_lag": assoc["lag"],
        "evidence": evidence,
        "experiment": experiment,
        "note": "Evidence comes from observational training data and the learned model; only an experiment tests the claim directly.",
    }


def run_experiment(sim: Any, hyp: Hypothesis, delta_pct: float, sd: float, n_rollouts: int = 200, steps: int = 60) -> dict[str, Any]:
    """Apply the change on forks of the true simulator and measure the target (Verified (simulator))."""
    control, treated = sim.fork(777, n_rollouts), sim.fork(777, n_rollouts)
    treated.apply_intervention(hyp.source, delta_pct)
    a = control.rollout(steps).series(hyp.target)[-10:].mean(axis=0)
    b = treated.rollout(steps).series(hyp.target)[-10:].mean(axis=0)
    # a failure risk that is already ~0 cannot move whatever is changed
    conclusive = not (hyp.target == TARGET and float(a.mean()) < 0.05 and float(b.mean()) < 0.05)
    diff = (b - a) / sd
    mean = float(diff.mean())
    half = 2.0 * float(diff.std(ddof=1)) / np.sqrt(len(diff))
    return {
        "label": "Verified (simulator)", "var": hyp.source, "delta_pct": delta_pct,
        "effect_sd": round(mean, 3), "low": round(mean - half, 3), "high": round(mean + half, 3),
        "effect_seen": bool(abs(mean) >= MIN_EFFECT_SD and abs(mean) > half),
        "conclusive": conclusive,
    }
