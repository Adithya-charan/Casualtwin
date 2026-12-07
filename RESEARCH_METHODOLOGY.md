# Research Methodology

This document says what each method does, what it assumes, and where it is weak. Numbers are in EVALUATION_REPORT.md.

## 1. Data

All primary experiments use the built-in simulator (`simulator/spec.py`): 14 variables, one step = one simulated minute, a known lagged DAG with nonlinear mechanisms and Gaussian noise, a hidden-able confounder (`ambient_temp`), correlation traps (`temperature`, `vibration`, `acoustic_noise`, `power_draw`, `coolant_flow`), and four faults. Optional realism: random missing observations, dropout bursts, and operating states. A second dataset, the Tennessee Eastman Process (Rieth et al., doi:10.7910/DVN/6C3JR1), is used only as an out-of-simulator check. A small reproducible sample is in `docs/sample/factory_coolant_fault.csv` (regenerate with the snippet in README.md).

Because the generating process is known, graph recovery and intervention outcomes can be scored against truth. This is also the main limitation: the simulator is stylised and absolute numbers say nothing about real plants.

## 2. Causal discovery

- **Own PC1+MCI** (`discovery/own_pc.py`): PC1-style parent selection with partial-correlation tests, then momentary conditional independence (MCI) tests, restricted to lags 1..τmax; orientation from time order. Bootstrap resampling gives an **edge stability** (the fraction of resamples keeping the edge).
- **PCMCI+** (tigramite, ParCorr) and **PC** (causal-learn on lag-expanded data) are the reference methods. They are slow (PC about 44 s, PCMCI+ about 19 s per run vs 0.08 s for the own method in the benchmark), so the live twin uses the own implementation.
- **Operator constraints** (forbidden / required edges) are passed to discovery.
- **Missing data**: rows with gaps are split into clean segments; lags never cross a gap (`clean_segments`).

Assumptions: causal sufficiency (partly relaxed by modelling `ambient_temp` as observed), stationarity inside a window, approximately linear partial dependence for the CI tests. A fault changes a mechanism and therefore violates stationarity; the live window graph is weaker for that reason and the twin recommends from the graph trained on healthy history (selectable on the Graph page).

## 3. Structural causal model

One ridge regression on linear + quadratic terms of the lagged parents per node; failure probability uses a probability-space mechanism. Inputs are clipped to the observed range + 25% so the model does not extrapolate wildly. Noise is resampled from residuals. Uncertainty comes from bootstrap refits (`scm_bootstraps`). Refutation checks (placebo treatment, random common cause, data subset) are **own implementations**; DoWhy is listed as an optional dependency but is not installed in the tested environment.

**Interventional vs observational.** `do(X)` cuts the incoming edges of X and propagates through the learned graph. What-if results are labelled `prediction_type: interventional` and list assumptions. Direct and indirect effects are derived from routes in the learned graph (`whatif/effects.py`); they are only as good as the graph.

## 4. Recommendation

Candidates are actionable variables × deltas within ±20% (singles and pairs). The objective is minimum cost subject to predicted P(failure) < threshold (default 0.3), using the upper uncertainty bound when judging "meets threshold". Each plan carries side effects, refutation status and a confidence. If no candidate meets the threshold safely, the verdict is `no_safe_intervention`, not a best-effort guess. The ineffective list reports variables whose best change gives negligible improvement.

## 5. Safety Guardian

Hard limits (throughput, power, vibration, temperature, motor current, declared safe ranges) are checked on the model's forecast of the plan against the no-action forecast. A violation already caused by the fault is not attributed to the fix. Verdicts: APPROVED, WARNING (soft trade-off), REJECTED (hard limit would be broken; not executable), HUMAN_REVIEW (thin evidence, failed refutation, or upper bound above threshold).

## 6. Baseline

LightGBM predicts "failure within 50 steps"; SHAP ranks features; the baseline recommendation moves the top actionable feature toward its healthy level within the same ±20% budget. Whether a SHAP baseline falls for the trap depends on its training history (see README: 4/12 acted on a trap variable across 12 histories). The benchmark therefore repeats over many incidents and pair seeds rather than quoting the demo seed.

## 7. Verification protocol

Every claim of "prevented" comes from applying the action to a fork of the true simulator and comparing with no action under shared random numbers (`evaluation/verify.py`). The recommender never sees the truth DAG. Where an oracle (true-system sweep) is used it is a ceiling, not a deployable method.

## 8. Newer components and their evaluation status

| Component | Method | Evaluated how |
|---|---|---|
| Uncertainty Radar | Edge class from bootstrap stability, p-value, sample size, lag alternatives | Class counts and ground-truth membership are shown in the API payload for the simulator |
| Self-correcting twin | Outcome log, drift rule, held-out-gated refit | Unit/API tests of the rule; no long-run study |
| Failure Time Machine | Robust z-score early warning + model counterfactual | `evaluation/early_warning.py` over 20 healthy and 80 faulty runs |
| Experiment Lab | Gaussian outcome models per hypothesis, Monte-Carlo expected information gain, safety screen | Unit tests (symptom intervention has zero information gain; unsafe experiments cannot run); no study of identification accuracy yet |
| Safety Guardian | Rule checks on model forecast | Unit tests and API gate test |

## 9. Threats to validity

Stylised simulator; own implementations validated mostly on that simulator; low recall of the own discovery in both benchmarks (0.17, and 0.29 with the app's algorithm settings on 6,000 samples per seed); the live application's own graph has no saved accuracy measurement; SCM underpredicts risk during active alarms (handled by an observed-risk gap and HUMAN_REVIEW flags); Tennessee Eastman ground truth is an approximate reading of the disturbance list; small per-fault sample sizes for `load_spike` and `bearing_wear_acceleration`.

## Counterfactual and explanation evaluation

True counterfactuals come from cloning the simulator, including its random state, at the branch moment and applying the intervention to the clone. Explanation quality is scored on held-out `facts` (`data/llm/test.jsonl`) by an automatic check of numbers, variable names, the stated change and risk, and format. It does not judge direction words or causal wording, so "faithful" means "passed the check", not "verified correct". The acceptance check was tightened after a live output passed with a wrong unit.
