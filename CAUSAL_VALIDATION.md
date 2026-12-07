# Causal Validation

How we check that the system's causal claims are not just correlations, what passed, and what did not. All results come from `docs/results/*.json` produced by scripts in `backend/causaltwin/evaluation/`.

## 1. Is the graph right?

`discovery_benchmark.py`, mean over 5 held-out simulator seeds, lagged-edge scores against the ground-truth DAG:

| Method | Precision | Recall | F1 | SHD | Time per run |
|---|---|---|---|---|---|
| own PC1+MCI | 0.91 | 0.17 | 0.28 | 18.0 | 0.08 s |
| own PC1+MCI + operator constraints | 0.91 | 0.19 | 0.31 | 17.6 | 0.08 s |
| causal-learn PC | 0.44 | 0.30 | 0.35 | 22.8 | 43.8 s |
| tigramite PCMCI+ | 0.50 | 0.51 | **0.50** | 21.2 | 18.9 s |

Reading: the own method is precise but misses most edges at this sample size; PCMCI+ has the best F1. Failure-path recall (the edges leading to `failure_prob`) is low for every method (0.06 to 0.33). The accuracy of the graph the live app trains on (30 episodes of 1,000 steps) has no saved measurement. A later run with the app's algorithm settings, on 6,000 samples per seed, is in EVALUATION_REPORT.md (`discovery_v2.json`).

## 2. Does the SCM predict interventions?

`scm_validation.py`: 8 scenarios; predicted = SCM `do()` failure probability, actual = the simulator's hard intervention from the same state over 300 shared-noise futures.

| Quantity | Mean absolute error |
|---|---|
| Observational risk (no action) | 0.183 |
| Interventional risk | 0.164 |
| Effect of the change vs no action | 0.086 |
| Effect for correlation-trap variables | 0.044 |

Per intervention (risk error): coolant pressure +10% 0.076, +20% 0.039; lubricant +20% 0.174; vibration −30% 0.183; temperature −20% 0.235; load −10% 0.286. The model is accurate exactly where it matters (coolant pressure) and weakest on load. It **underpredicts risk during active alarms** (observational MAE 0.18); the recommender therefore tracks an observed-risk gap and sends low-evidence plans to HUMAN_REVIEW.

## 3. Does it separate symptoms from causes?

- Temperature, vibration, acoustic noise and power draw are correlated with failure but are effects of `motor_current` / `bearing_wear`. In the SCM validation, intervening on `temperature −20%` and `vibration −30%` leaves the true risk essentially unchanged (e.g. 0.98 → 0.98 in the coolant-fault scenario), and the model predicts a small change (trap effect MAE 0.044), i.e. it does not credit symptoms with large effects.
- Test suite (`test_scientific_validation.py`) checks that the trap association vanishes given its common cause, that intervening on the trap does not change failure while intervening on the cause does, that adjusting for the confounder moves the estimate toward the interventional effect, that constant sensors and independent noise yield no edges, and that long gaps split the series.
- Direct/indirect effect routes (`whatif/effects.py`) report which graph path carries an effect; `test_effects.py` checks that routes are acyclic, that lag sums match, and that a trap intervention has negligible failure effect.

## 4. Do recommendations work in the (true) system?

`recommend_eval.py --per-kind 12 --pair-seeds 6 7 8` (`recommendations_v2.json`, reproduced as `recommendations_v3.json`): 56 simulated incidents, 41 needing a fix, outcomes verified on forks of the true simulator, bootstrap 90% intervals.

| | CausalTwin | SHAP baseline |
|---|---|---|
| Failure prevented (risk < 0.3) | 78% (68–88%) | 0% (0–0%) |
| Mean true risk after (no action 0.68) | 0.18 | 0.68 |
| Mean cost | 13.5 | 34.7 |
| Brier score | 0.27 | 0.50 |

By fault kind (CausalTwin): coolant degradation 93% (n=29); **bearing wear 50% (n=6); load spike 33% (n=6)**; the baseline prevented none. The 0% is specific to these three baseline training seeds, not a general statement about SHAP. Cost is 3.5× the brute-force oracle (not minimal). The "ineffective variables reported correctly" rate is 78%. The Safety Guardian withheld 63% of CausalTwin's candidate plans from execution. The non-coolant groups are too small to conclude from.

**Superseded:** an earlier single-seed run (`recommendations.json`, 58 incidents, 45 needing a fix) reported 89% vs 64%. It predates the Safety Guardian and was not reproduced.

## 5. Failure Time Machine / early warning

`early_warning.py`: robust z-score ≥ 6 for 5 steps; 20 runs per fault kind plus 20 healthy runs.

- **False alarms: 8 of 20 healthy runs (40%)** — slow ambient swings trigger it. Too high for unattended use.
- Median lead before the failure alarm: coolant degradation 5 steps (15/20 runs warned earlier), load spike 37, bearing wear 104; lubricant leak 0 of 20 runs alarmed within the run, so no lead can be claimed.

## 6. External benchmark check: Tennessee Eastman

This is a published Tennessee Eastman simulation benchmark (not plant data). 6 disturbances × 10 runs; top-1 root-cause hit rate **67%** (own graph, mechanism residuals) vs **72%** for ranking by raw deviation. No advantage over the simple baseline; condenser-cooling faults were missed. Ground truth is an approximate reading of the Downs & Vogel list.

## 7. Claims we do not make

- No claim of real-world causal validity: all intervention results are in a simulator built by the same authors.
- Uncertainty Radar classes describe statistical support, not proof; hidden confounders cannot be excluded by any statistic.
- Experiment Lab results are simulated experiments on the twin and are labelled so; its identification accuracy has not been measured over many cases.
- Refutation checks are our own implementations of the placebo / random-common-cause / data-subset ideas, not DoWhy's.

## 8. Update: discovery stability, counterfactual truth, benchmark

Measured tables are in EVALUATION_REPORT.md (`discovery_v2.json`, `counterfactual.json`, `recommendations_v3.json`). The current recommendation figure is 78% prevented (see section 4 above). Counterfactuals match the simulator well for coolant pressure and load; they assign a small false effect to the temperature trap. All of it is observational learning plus simulator experiments: no link is experimentally supported on a real machine.
