"""Causal Experiment Laboratory: which experiment can tell competing root-cause hypotheses apart?

Hypotheses are the simulator's fault mechanisms (what could have broken the machine). Each
hypothesis is rendered as a family of *hypothesis worlds* (severity x age) simulated with the
digital twin's own structural equations. The observed sensors weight those worlds (Bayes), and every
candidate experiment ``do(var, delta)`` is simulated in every plausible world. From the resulting
outcome distributions we compute, per experiment:

* the **expected information gain** about the hypothesis, ``I(H; Y)`` in nats (Monte-Carlo over a
  Gaussian outcome model per hypothesis);
* the **Bayes identification accuracy** (how often the maximum-posterior hypothesis is right);
* pairwise **Bhattacharyya distances** between hypothesis outcome distributions;
* intervention **cost** and a **safety** verdict (hard operating limits on the simulated trajectories).

Everything here is a *simulated* experiment on the digital twin; it is not real-world evidence.
An experiment whose expected information gain is below ``MIN_EIG`` is rejected as
uninformative - e.g. cooling a symptom (temperature) looks identical under every hypothesis.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

import numpy as np
from numpy.typing import NDArray
from scipy.stats import multivariate_normal

from causaltwin.recommender.search import plan_cost
from causaltwin.safety.limits import DEFAULT_LIMITS, SafetyLimits, throughput
from causaltwin.scm.model import Intervention
from causaltwin.simulator import FactorySimulator
from causaltwin.simulator.faults import FAULT_KINDS
from causaltwin.simulator.spec import SPEC_BY_NAME

Array = NDArray[np.float64]

MIN_EIG = 0.05  # nats; below this an experiment cannot meaningfully separate the hypotheses
RESOLVED_POSTERIOR = 0.95  # observation alone already identifies the hypothesis
DEFAULT_OBSERVED = ("temperature", "vibration", "failure_prob")
HORIZON = 30
AVG_FROM = 15  # outcome = mean over steps AVG_FROM..HORIZON of the effect vs doing nothing
TEMPER = 0.25  # likelihood tempering: the hypothesis worlds are an imperfect model of the live machine
PRE = 100  # healthy steps before the fault in every hypothesis world
SEVERITIES = (0.5, 0.75, 1.0)
AGES = (40, 90, 160)

DEFAULT_EXPERIMENTS: tuple[tuple[str, float], ...] = (
    ("coolant_pressure", 15.0),
    ("coolant_flow", 15.0),
    ("lubricant_level", 25.0),
    ("load", -15.0),
    ("rpm", -10.0),
    ("temperature", -20.0),
    ("vibration", -30.0),
)


def experiment_name(var: str, delta: float) -> str:
    """Stable id of an experiment, e.g. ``do(coolant_pressure +15%)``."""
    return f"do({var} {delta:+g}%)"


@dataclass
class World:
    """One hypothesis world: a fault kind at a severity and age, with its posterior weight."""

    kind: str
    severity: float
    age: int
    log_lik: float = 0.0
    weight: float = 0.0
    sim: Any = field(default=None, repr=False)


@dataclass
class ExperimentResult:
    """Information analysis of one experiment."""

    name: str
    var: str
    delta_pct: float
    eig: float
    bayes_accuracy: float
    cost: float
    safety: str  # safe | unsafe
    safety_detail: str
    predicted: dict[str, dict[str, dict[str, float]]]  # hypothesis -> sensor -> {mean, sd}
    pairwise: list[dict[str, Any]]
    outcome_sensors: tuple[str, ...] = ()
    recommendation: str = ""
    reason: str = ""
    score: float = 0.0

    def to_dict(self) -> dict[str, Any]:
        """JSON-friendly form."""
        return {
            "name": self.name, "var": self.var, "delta_pct": self.delta_pct,
            "expected_information_gain": round(self.eig, 4), "bayes_accuracy": round(self.bayes_accuracy, 4),
            "cost": round(self.cost, 2), "safety": self.safety, "safety_detail": self.safety_detail,
            "outcome_sensors": list(self.outcome_sensors), "predicted_outcomes": self.predicted, "distinguishability": self.pairwise,
            "recommendation": self.recommendation, "reason": self.reason, "score": round(self.score, 4),
            "evidence_type": "simulated experiment on the digital twin (not real-world evidence)",
        }


@dataclass
class LabAnalysis:
    """Result of analysing the competing hypotheses and a set of experiments."""

    analysis_id: str
    observed_sensors: tuple[str, ...]
    hypotheses: tuple[str, ...]
    prior: dict[str, float]
    posterior: dict[str, float]
    experiments: list[ExperimentResult]
    resolved: bool
    models: dict[str, dict[str, tuple[Array, Array]]] = field(default_factory=dict, repr=False)
    _worlds: list[World] = field(default_factory=list, repr=False)

    @property
    def entropy(self) -> float:
        """Remaining uncertainty about the hypothesis (nats)."""
        p = np.array(list(self.posterior.values()))
        p = p[p > 0]
        return float(-(p * np.log(p)).sum())

    def to_dict(self) -> dict[str, Any]:
        """JSON-friendly form."""
        best = next((e for e in self.experiments if e.recommendation == "recommended"), None)
        return {
            "analysis_id": self.analysis_id,
            "observed_sensors": list(self.observed_sensors),
            "hypotheses": [{"kind": h, "description": FAULT_KINDS[h].description, "variable": FAULT_KINDS[h].variable,
                            "prior": round(self.prior[h], 4), "posterior": round(self.posterior[h], 4)} for h in self.hypotheses],
            "uncertainty_nats": round(self.entropy, 4),
            "resolved_by_observation": self.resolved,
            "min_information_gain": MIN_EIG,
            "experiments": [e.to_dict() for e in self.experiments],
            "best_experiment": best.name if best else None,
            "message": (
                "The observed sensors already single out one hypothesis." if self.resolved
                else (f"Best experiment: {best.name}." if best else "No candidate experiment can separate the hypotheses safely.")
            ),
        }


def _vec(frame_row: Any, sensors: tuple[str, ...]) -> Array:
    return np.array([float(frame_row[s]) for s in sensors])


def _sd_floor(sensor: str) -> float:
    spec = SPEC_BY_NAME[sensor]
    return 0.05 if sensor == "failure_prob" else max(0.04 * abs(spec.nominal), 1e-3)


def _build_worlds(hypotheses: tuple[str, ...], observed: Array, sensors: tuple[str, ...], seed: int) -> list[World]:
    worlds: list[World] = []
    sds = np.array([_sd_floor(s) for s in sensors])
    for hi, kind in enumerate(hypotheses):
        for si, sev in enumerate(SEVERITIES):
            for ai, age in enumerate(AGES):
                sim = FactorySimulator(seed=seed + 1000 * hi + 10 * si + ai, burn_in=150)
                sim.inject_fault(kind, PRE, sev)
                frame = sim.run(PRE + age)
                window = frame.tail(20)
                mu = np.array([float(window[s].mean()) for s in sensors])
                sd = np.sqrt(sds**2 + np.array([float(window[s].std()) for s in sensors]) ** 2)
                ll = float(-0.5 * TEMPER * np.sum(((observed - mu) / sd) ** 2))
                worlds.append(World(kind, sev, age, ll, 0.0, sim))
    likelihood_log = np.array([world.log_lik for world in worlds])
    weights = np.exp(likelihood_log - likelihood_log.max())
    weights /= weights.sum()
    for world, wi in zip(worlds, weights, strict=True):
        world.weight = float(wi)
    return worlds


def _outcomes(world: World, var: str, delta: float, sensors: tuple[str, ...], n: int, seed: int) -> tuple[Array, Any, Any]:
    """Effect samples ``(n, len(sensors))`` of ``do(var, delta)`` vs doing nothing, plus both rollouts."""
    a = world.sim.fork(seed, n)
    b = world.sim.fork(seed, n)
    b.apply_intervention(var, delta, force=True)
    ra, rb = a.rollout(HORIZON), b.rollout(HORIZON)
    cols = []
    for s in sensors:
        x = rb.series(s)[AVG_FROM:] - ra.series(s)[AVG_FROM:]  # (steps, rollouts)
        cols.append(x.mean(axis=0))
    return np.stack(cols, axis=1), ra, rb


def _gaussian_models(
    samples: dict[str, list[tuple[float, Array]]], sensors: tuple[str, ...]
) -> dict[str, tuple[Array, Array]]:
    meas = np.array([SPEC_BY_NAME[s].measurement_sd for s in sensors])
    noise = np.diag((meas**2) * 2.0 / max(1, HORIZON - AVG_FROM))
    out: dict[str, tuple[Array, Array]] = {}
    for h, parts in samples.items():
        w = np.concatenate([np.full(len(y), wt / len(y)) for wt, y in parts])
        y = np.vstack([y for _, y in parts])
        w = w / w.sum()
        mu = (w[:, None] * y).sum(axis=0)
        d = y - mu
        cov = (w[:, None, None] * d[:, :, None] * d[:, None, :]).sum(axis=0) + noise
        floor = np.diag([(_sd_floor(s) * 0.1) ** 2 for s in sensors])
        out[h] = (mu, cov + floor)
    return out


def _info(models: dict[str, tuple[Array, Array]], post: dict[str, float], rng: np.random.Generator, n: int = 3000) -> tuple[float, float]:
    """Monte-Carlo expected information gain (nats) and Bayes identification accuracy."""
    hyps = [h for h in models if post.get(h, 0.0) > 1e-9]
    p = np.array([post[h] for h in hyps])
    p = p / p.sum()
    pick = rng.choice(len(hyps), size=n, p=p)
    ys = np.vstack([rng.multivariate_normal(*models[hyps[k]], size=1) for k in pick])
    logp = np.stack([multivariate_normal(models[h][0], models[h][1], allow_singular=True).logpdf(ys).reshape(n) for h in hyps], axis=1)
    joint = logp + np.log(p)[None, :]
    log_mix = np.logaddexp.reduce(joint, axis=1)
    eig = float(np.mean(logp[np.arange(n), pick] - log_mix))
    acc = float(np.mean(np.argmax(joint, axis=1) == pick))
    return max(0.0, eig), acc


def _bhattacharyya(m1: tuple[Array, Array], m2: tuple[Array, Array]) -> float:
    cov = 0.5 * (m1[1] + m2[1])
    d = m1[0] - m2[0]
    term1 = 0.125 * float(d @ np.linalg.solve(cov, d))
    term2 = 0.5 * float(np.log(np.linalg.det(cov) / np.sqrt(np.linalg.det(m1[1]) * np.linalg.det(m2[1]))))
    return term1 + term2


def _safety(var: str, delta: float, ra: Any, rb: Any, limits: SafetyLimits) -> tuple[str, str]:
    """Hard operating limits on the simulated trajectories of the leading hypothesis world."""
    problems = []
    tp_a = throughput(ra.mean_series("rpm"), ra.mean_series("load"))
    tp_b = throughput(rb.mean_series("rpm"), rb.mean_series("load"))
    if tp_b.min() < limits.min_throughput and tp_b.min() < tp_a.min() - 0.01:
        problems.append(f"throughput falls to {tp_b.min():.2f} pu (limit {limits.min_throughput})")
    for name, lim in (("power_draw", limits.max_power_kw), ("vibration", limits.max_vibration), ("temperature", limits.max_temperature), ("motor_current", limits.max_motor_current)):
        a, b = float(ra.mean_series(name).max()), float(rb.mean_series(name).max())
        if b > lim and b > a + 0.01 * lim:
            problems.append(f"{name} reaches {b:.3g} (limit {lim:g})")
    return ("unsafe", "; ".join(problems)) if problems else ("safe", "")


def analyse(
    observed: dict[str, float],
    hypotheses: tuple[str, ...] | None = None,
    sensors: tuple[str, ...] = DEFAULT_OBSERVED,
    experiments: tuple[tuple[str, float], ...] = DEFAULT_EXPERIMENTS,
    limits: SafetyLimits = DEFAULT_LIMITS,
    seed: int = 0,
    n_rollouts: int = 30,
    analysis_id: str = "lab-1",
) -> LabAnalysis:
    """Weigh the hypotheses by the observed sensors and rank candidate experiments."""
    hyps = tuple(hypotheses) if hypotheses else tuple(FAULT_KINDS)
    for h in hyps:
        if h not in FAULT_KINDS:
            raise ValueError(f"unknown hypothesis {h!r}; choose from {sorted(FAULT_KINDS)}")
    if len(hyps) < 2:
        raise ValueError("need at least two competing hypotheses")
    for s in sensors:
        if s not in SPEC_BY_NAME or s not in observed:
            raise ValueError(f"sensor {s!r} is not observed")
    obs = np.array([float(observed[s]) for s in sensors])
    worlds = _build_worlds(hyps, obs, sensors, seed)
    post = {h: float(sum(w.weight for w in worlds if w.kind == h)) for h in hyps}
    total = sum(post.values())
    post = {h: v / total for h, v in post.items()}
    prior = {h: 1.0 / len(hyps) for h in hyps}
    rng = np.random.default_rng(seed)
    leading = max(worlds, key=lambda w: w.weight)
    results: list[ExperimentResult] = []
    models_by_exp: dict[str, dict[str, tuple[Array, Array]]] = {}
    for var, delta in experiments:
        if var not in SPEC_BY_NAME:
            raise ValueError(f"unknown variable {var!r}")
        # The intervened variable is excluded from the outcome: its own response is fixed by the
        # intervention and only reveals the starting state, not the mechanism behind the fault.
        sens_e = tuple(s for s in sensors if s != var)
        name = experiment_name(var, delta)
        if not sens_e:
            results.append(ExperimentResult(name, var, delta, 0.0, max(post.values()), plan_cost((Intervention(var, delta),)), "safe", "", {}, [], ()))
            continue
        samples: dict[str, list[tuple[float, Array]]] = {h: [] for h in hyps}
        for h in hyps:
            top = sorted((w for w in worlds if w.kind == h), key=lambda w: -w.weight)[:2]
            for k, w in enumerate(top):
                y, _, _ = _outcomes(w, var, delta, sens_e, n_rollouts, seed + 7 + k)
                samples[h].append((max(w.weight, 1e-12), y))
        models = _gaussian_models(samples, sens_e)
        models_by_exp[name] = models
        eig, acc = _info(models, post, rng)
        names = list(hyps)
        pairs = [
            {"a": names[i], "b": names[j], "bhattacharyya": round(float(_bhattacharyya(models[names[i]], models[names[j]])), 4)}
            for i in range(len(names)) for j in range(i + 1, len(names))
        ]
        _, ra, rb = _outcomes(leading, var, delta, sens_e, 10, seed + 99)
        status, detail = _safety(var, delta, ra, rb, limits)
        predicted = {
            h: {s: {"mean": round(float(models[h][0][i]), 4), "sd": round(float(np.sqrt(models[h][1][i, i])), 4)} for i, s in enumerate(sens_e)}
            for h in hyps
        }
        results.append(ExperimentResult(name, var, delta, eig, acc, plan_cost((Intervention(var, delta),)), status, detail, predicted, pairs, sens_e))
    resolved = max(post.values()) >= RESOLVED_POSTERIOR
    for r in results:
        if r.safety == "unsafe":
            r.recommendation, r.reason = "rejected", f"unsafe: {r.safety_detail}"
        elif resolved:
            r.recommendation, r.reason = "not_needed", "the observed sensors already identify the hypothesis"
        elif r.eig < MIN_EIG:
            r.recommendation = "rejected"
            r.reason = ("no observed outcome other than the changed variable itself; " if not r.outcome_sensors else "") + f"cannot distinguish the hypotheses: expected information gain {r.eig:.3f} nats is below {MIN_EIG}"
        else:
            r.recommendation, r.reason = "acceptable", f"expected information gain {r.eig:.2f} nats"
        r.score = r.eig / (1.0 + r.cost / 10.0) if r.recommendation == "acceptable" else 0.0
    ranked = sorted(results, key=lambda r: (-r.score, -r.eig))
    for r in ranked:
        if r.recommendation == "acceptable":
            r.recommendation = "recommended"
            r.reason += ", best information per unit cost"
            break
    out = LabAnalysis(analysis_id, sensors, hyps, prior, post, ranked, resolved)
    out.models = models_by_exp
    out._worlds = worlds
    return out


def posterior_after(analysis: LabAnalysis, experiment: str, outcome: Array) -> dict[str, float]:
    """Bayes update of the hypothesis posterior after observing ``outcome`` for ``experiment``."""
    models = analysis.models[experiment]
    logp = {h: float(multivariate_normal(m[0], m[1], allow_singular=True).logpdf(outcome)) + np.log(max(analysis.posterior[h], 1e-12)) for h, m in models.items()}
    top = max(logp.values())
    w = {h: float(np.exp(v - top)) for h, v in logp.items()}
    z = sum(w.values())
    return {h: v / z for h, v in w.items()}


def execute(analysis: LabAnalysis, live: FactorySimulator, experiment: str, seed: int = 0) -> dict[str, Any]:
    """Run the experiment on a fork of the live simulator (one rollout) and update the posterior."""
    result = next((e for e in analysis.experiments if e.name == experiment), None)
    if result is None:
        raise LookupError(f"experiment {experiment!r} was not part of this analysis")
    if result.recommendation == "rejected" and result.safety == "unsafe":
        raise PermissionError(f"{experiment} is unsafe and cannot be executed: {result.safety_detail}")
    a = live.fork(seed + 1, 1)
    b = live.fork(seed + 1, 1)
    b.apply_intervention(result.var, result.delta_pct, force=True)
    ra, rb = a.rollout(HORIZON), b.rollout(HORIZON)
    rng = np.random.default_rng(seed + 5)
    y = np.array([
        float((rb.series(s)[AVG_FROM:] - ra.series(s)[AVG_FROM:]).mean())
        + float(rng.normal(0.0, SPEC_BY_NAME[s].measurement_sd * np.sqrt(2.0 / (HORIZON - AVG_FROM))))
        for s in result.outcome_sensors
    ])
    post = posterior_after(analysis, experiment, y)
    top = max(post, key=lambda h: post[h])
    return {
        "experiment": experiment,
        "observed_effect": {s: round(float(v), 5) for s, v in zip(result.outcome_sensors, y, strict=True)},
        "posterior_before": {h: round(v, 4) for h, v in analysis.posterior.items()},
        "posterior_after": {h: round(v, 4) for h, v in post.items()},
        "most_plausible": top,
        "confidence": round(post[top], 4),
        "informative": result.eig >= MIN_EIG,
        "evidence_type": "simulated experiment on the digital twin (not real-world evidence)",
    }
