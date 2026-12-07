# Evaluation Report

Everything here was measured in this repository; raw outputs are in `docs/results/`. Re-run commands are given per table. Nothing is estimated from memory. Where a run did not finish, it is said so.

## Test results

Final validation run (2026-12-06, from `backend/`): `pytest -p no:warnings -q` passed **192 tests**, 0 failed, 0 skipped; `ruff check .` (backend and repository root) and `mypy` (94 source files) were clean; frontend `tsc --noEmit` and `npm run build` succeeded (the build warns that one chunk exceeds 1200 kB). Docker and a hosted deployment were not verified.

## 1. Graph discovery (5 held-out seeds)

`python -m causaltwin.evaluation.discovery_benchmark --json docs/results/discovery_full.json`

These "own" figures come from this earlier benchmark's settings, not the app's algorithm settings. For those see "Discovery: own method vs PCMCI+". The accuracy of the live app's own graph has no saved measurement.

| Method | Precision | Recall | F1 | SHD |
|---|---|---|---|---|
| own PC1+MCI | 0.91 | 0.17 | 0.28 | 18.0 |
| own + constraints | 0.91 | 0.19 | 0.31 | 17.6 |
| causal-learn PC | 0.44 | 0.30 | 0.35 | 22.8 |
| tigramite PCMCI+ | 0.50 | 0.51 | 0.50 | 21.2 |

Edge agreement is not tabulated for this benchmark; the later run with the app's algorithm settings reports 0.37. Short runs (~6k rows); the deployed graph uses more data.

## 2. SCM prediction accuracy

`python -m causaltwin.evaluation.scm_validation` (8 scenarios): observational MAE 0.183, interventional MAE 0.164, effect MAE 0.086, trap-variable effect MAE 0.044. Per-intervention risk error is lowest for coolant pressure (+10% 0.076, +20% 0.039) and **highest for the load intervention (−10%: 0.286)**; see CAUSAL_VALIDATION.md §2 and `scm_validation.json`.

## 3. Intervention benchmark vs SHAP (verified in the simulator)

**Superseded:** this single-seed run predates the Safety Guardian. Quote section 3b. `recommendations.json` (58 incidents, 45 needing a fix)

| Metric | CausalTwin | SHAP baseline |
|---|---|---|
| Failure prevented | 89% | 64% |
| Mean true risk after (no action 0.59) | 0.16 | 0.27 |
| Mean cost | 9.6 | 20.9 |
| Brier score | 0.25 | 0.37 |
| Root-cause accuracy (post-mortem) | 83% | — |
| Cost vs brute-force oracle | 3.0× | — |

Per fault: coolant degradation 97% vs 67% (n=36), load spike 60% vs 40% (n=5), bearing wear 50% vs 75% (n=4). That single-run table has no intervals.

### 3b. Current figures, with confidence intervals (`recommendations_v2.json`, reproduced exactly as `recommendations_v3.json`)

`--per-kind 12 --pair-seeds 6 7 8 --workers 1`: 56 incidents, 41 needing a fix, bootstrap 90% intervals. The v3 reproduction used `--workers 3`.

| Metric | CausalTwin | SHAP baseline |
|---|---|---|
| Failure prevented | 78% (90% CI 68–88%) | 0% (0–0%) |
| Mean true risk after (no action 0.68) | 0.18 | 0.68 |
| Mean cost | 13.5 (11.9–15.3) | 34.7 (27.2–42.5) |
| Root-cause accuracy | 62.5% (52–73%) | 7% (2–13%) |
| Brier | 0.27 | 0.50 |

By fault: coolant 93% (n=29), bearing wear 50% (n=6), load spike 33% (n=6). The Guardian withheld 63% of CausalTwin's candidate plans from execution; no executed plan broke a hard limit. Differences from the first table: this run uses three SHAP-baseline training histories (seeds 6, 7, 8) and the Guardian, and in all of them the baseline acted on a variable whose change did not prevent failure, so its 0% is specific to these seeds. Cost is 3.5× the brute-force oracle; "ineffective variables reported correctly" 78%. All of this is simulated. The bearing-wear and load-spike groups (6 incidents each) are too small to conclude from.

## 4. Early warning (Failure Time Machine)

`python -m causaltwin.evaluation.early_warning` — 20 runs per kind + 20 healthy runs

| Fault | Runs warned before alarm | Median lead (steps) |
|---|---|---|
| coolant degradation | 15/20 | 5 |
| load spike | 13/14 alarmed | 37 |
| bearing wear acceleration | 18/18 alarmed | 104 |
| lubricant leak | 0 alarms in 20 runs | n/a |

False alarms on healthy runs: 8/20 (40%).

## 5. Tennessee Eastman benchmark

A published Tennessee Eastman simulation benchmark (not plant data).

6 disturbances × 10 runs: own method 67% vs raw-deviation baseline 72% top-1 root-cause hit rate. No advantage shown.

## 6. Explanation layer

Template explainer on 496 held-out pairs: numeric faithfulness 100%, hallucination 0%, uncertainty compliance 100% (it is the generator of the training targets, so this only confirms the validator pipeline). **CausalExplain-0.6B is not fully trained.** There were two attempts on 20 November 2026. Run 1 (262 steps, no checkpoint saving) ran out of GPU memory after step 176 and saved nothing; its log was later overwritten, so this rests on the development session record. Run 2 (248 steps, saving every 40) was last logged at step 62; why it stopped is not recorded. Its step-40 checkpoint is the partial adapter. Details: `docs/results/training_history.md`. No GGUF was produced and `llama-cpp-python` is not installed. Incident cards use the validated template; the partial adapter writes only the on-demand diagnosis paragraph, with the template as fallback. See "Explanation model" below.

## 7. Innovation layer (counterfactuals)

**Counterfactual core** (`counterfactual/core.py`): on a linear structural model with a known answer, abduction recovers the true noise exactly, an empty plan reproduces the observation, and `do()` branches equal the hand-computed counterfactual (`tests/test_counterfactual.py`, 5 tests).

**Preventability Window** (`evaluation/preventability_eval.py`, `docs/results/preventability.json`; 15 simulated incidents, 8 with a model point of no return, 7 excluded because the run never reached failure level or the model judged it too late from the start): the model's point of no return was within 0–2 min of the brute-force simulator search in all 8 (mean absolute error 37.5 s, exact in 5). The model's own fix, applied in the simulator at that moment, prevented failure in 6/8 (75%); "no candidate works 2 min later" held in 6/8; both checks held in **4/8 (50%)**. The two failures of the fix check are boundary cases where the model's risk after the fix was ≈0.30, the threshold. Fault kinds: coolant 5/5 had a point of no return, bearing wear 2/5, load spike 1/5 (most did not fail). Small sample; the simulator averages over fresh noise while the model replays the inferred noise of one run.
Latency: 7–9 s cold for a full curve with 3 bootstrap models on a loaded laptop (11 s through the API), 0.3 s cached. **The 3 s target is not met.**
Live use: the window can only be forecast while risk is still low; once risk is above 0.4 the live endpoint reports "window closed". In a live coolant fault the chip showed "preventable for 10 min" about 14 min before failure, then closed.

**Multiverse fidelity** (`evaluation/multiverse_eval.py`, `multiverse.json`; 6 coolant incidents, branch 12 min before failure): MAE of the failure-probability path between the model counterfactual and the simulator mean is **0.042** for the cheapest safe fix and **0.121** for the SHAP-style "cool the machine" fix (the model over-states that branch's peak risk: 0.65–0.82 vs 0.29–0.77). Branch latency 0.4 s through the API (target 1.5 s met).

**Sensor Truth Check** (`evaluation/sensor_eval.py`, `docs/results/sensor_truth.json`; simulator-injected faults, 3 seeds):

| Check | Result |
|---|---|
| Healthy runs flagged as sensor fault | 0/3 |
| Physical-fault runs flagged as sensor fault | **4/12** (a follow-up probe of the same seeds attributes them to bearing-wear acceleration → `vibration` in all 3 seeds and one load-spike → `bearing_wear`) |
| Sensor-fault recall (right sensor named, 96 runs, 8 sensors × 4 kinds × 3 seeds) | 62.5% (drift 79%, offset 62.5%, spike 62.5%, stuck 46%) |
| Precision (healthy, physical and wrong-sensor flags all count as false) | 82% |
| Recommendation prevents failure when applied to the true machine (12 incidents, sensor fault + coolant fault) | clean history 75%, faulty history **33%**, corrected history **58%** |

Reading: a lying sensor halves the recommender's success; imputation recovers about 60% of the loss, not all of it. The check misses stuck-at faults when the true value barely moves (not observable) and some spikes. Its main weakness is false alarms on bearing-wear faults, where the model under-predicts vibration so a real change looks inconsistent with its causes. Small sample, simulator only; 3D sensor markers are not built.

**Robust-across-graphs** (`evaluation/robust_eval.py`, `docs/results/robust.json`; 11 alarming incidents from coolant, load-spike and bearing-wear faults, 10 graph variants): in the 7 incidents where both a standard and a robust plan existed, the robust plan prevented failure in the true simulator in 7/7 and the standard plan in 6/7; mean cost 11.9 vs 7.6; the plans differed in 6 of 7, and the standard plan cleared the threshold in 86% of graph variants on average. In 4 incidents (load spike, bearing wear, one coolant) no robust plan existed. The robust plan is checked against hard limits, action size and cost only, not the confidence/refutation review, so many standard plans that the Guardian withheld were still compared here (best standard plan, executable or not). Tiny sample; one trained twin; the sample is dominated by coolant faults. Latency 10–20 s (variants cached after the first call).

**Causal Fingerprints** (`evaluation/fingerprint_eval.py`, `docs/results/fingerprints.json`; library of 12 simulated incidents, 40 new test incidents with other seeds, 4 fault types, chance 25%): best match at the end of the run had the right fault type in 40/40; a confident early match appeared in 39/40 and was right every time; median lead before failure 960 s of simulated time (n=11 incidents that went on to fail). A first version scored 92.5% / 84% but flagged 16 of 40 *healthy* windows as anomalous; the band was raised (|z|>4 for 6 steps, reference from 20 healthy runs), chosen on healthy runs only (0/40 flagged), then re-measured. A perfect score here mostly shows that the four simulated fault types are easy to tell apart: library and tests share one simulator, and it says nothing about unseen faults or real plants. Similarity is not a probability.

**Hypothesis Court** (`evaluation/court_eval.py`, `docs/results/court.json`; all 144 ordered variable pairs, truth = directed route in the simulator graph, 47 true): *Supported* 9 rulings, 9 right; *Contradicted* 102 rulings, 79 right (77%, against 67% for always saying "no link"); *Insufficient* 33. Only 19% of true links are supported. Of 21 true *direct* links: 6 supported, 5 contradicted, 10 open. The rule "Supported needs a route in every plausible graph" was added after the UI showed "temperature causes failure" as Supported (the correlation trap); it was then re-measured on the same pairs (before: 13 of 16 right), so this precision is not an independent test. "Contradicted" means "no detectable effect". An experiment on a healthy machine cannot test a link to failure risk and now says "inconclusive".

## Fleet Causal Diff

`python -m causaltwin.evaluation.fleet_eval` → `docs/results/fleet.json`. Five simulated machines; one mechanism on one machine scaled by 0.3 or 2.0 (38 cases, failure-risk links excluded).

| Measure | Result |
|---|---|
| Healthy fleets with a false flag | 0/20 |
| Changed link identified, link present in learned graph (18 cases) | 56% |
| Changed machine found, all 38 cases | 26% |
| Comparison check: average sensor reading more than 1 sd from the fleet | 0% |

The low overall rate comes mostly from the learned graph missing links. The sensor-average check is a deliberately simple comparison, not a tuned anomaly detector.

New machine, skeleton F1 (mean of 5): alone 0.32 / 0.41 / 0.44 / 0.44 / 0.51 at 300 / 600 / 1200 / 2400 / 4800 samples; with the fleet graph as prior 0.60 / 0.61 / 0.61 / 0.61 / 0.62. At 300 samples the prior beats discovery alone at 4800 (at least 4500 samples saved). The flat curve shows the gain is almost entirely the prior itself, and the new machine here shares the fleet's structure; this does not test a machine whose structure differs.

## Discovery: own method vs PCMCI+

`python -m causaltwin.evaluation.discovery_eval` → `docs/results/discovery_v2.json`; synthetic, 5 held-out seeds, 6,000 samples per seed. The live app trains on more data (30 episodes of 1,000 steps), so these are not measurements of its graph. (The raw file labels the first row "own (deployed settings)".)

| Method | Precision | Recall | F1 | Orientation | Stability (Jaccard across seeds) | s/run |
|---|---|---|---|---|---|---|
| own (deployed algorithm settings, 6,000 samples) | 0.75 | 0.29 | 0.41 | 0.93 | 0.63 | 0.1 |
| PCMCI+ | 0.50 | 0.51 | 0.50 | 1.00 | 0.52 | 15 |
| PCMCI+ with BH false-discovery control | 0.55 | 0.48 | 0.51 | 1.00 | 0.62 | 17 |

Edge agreement own vs PCMCI+: 0.37. PCMCI+ finds more true links; the own method with the app's settings is more precise and far faster. The deployed graph was not changed, because every downstream result was measured on it.

## Counterfactuals against the simulator's true counterfactual

`python -m causaltwin.evaluation.counterfactual_eval` → `docs/results/counterfactual.json`; 8 seeds, 4 interventions, 20 steps. Factual replay error ≤ 1e-12 sd; variables not downstream of the change stay unchanged; 6 ms per counterfactual.

| Intervention | Risk error, model | Risk error, assuming no effect |
|---|---|---|
| coolant pressure +10% | 0.031 | 0.373 |
| load −10% | 0.045 | 0.150 |
| lubricant +10% | 0.010 | 0.010 (no risk effect to find) |
| temperature −15% (trap) | 0.061 | 0.000 (**the model predicts a small effect that does not exist**) |

For lubricant, the model's error over all variables (0.128) is worse than assuming no effect (0.076).

## System measurements (laptop, RTX 3050 6 GB)

Load/train from cache 4.8 s; recommendation 1.9 s, with refutation checks 4.7 s; robust variants 2.5 s once, robust search 10 s; backend memory about 660 MB without the language model. Recommendation latency was profiled but not optimised in this round.

## Explanation model

`python -m causaltwin.evaluation.narrator_eval`, 30 held-out template-generated cases, RTX 3050 6 GB. "Accepted" means it passed the automatic check, not that a person verified it.

| Result | Status | Source in `docs/results/` | Accepted | Coverage (4 key facts) | Median / p95 |
|---|---|---|---|---|---|
| First run, base | complete | `narrator_first_run.json` | 0/30 | 77.5% | 14.3 / 18.6 s |
| First run, partial adapter | complete | `narrator_first_run.json` | 30/30 | 100% | 23.6 / 30.7 s |
| Extended run, base | complete | `narrator_extended.json` | 0/30 | 77.5% | 14.3 / 20.1 s |
| Extended run, partial adapter | complete | `narrator_extended.json` | 29/30 | 100% | 24.0 / 34.1 s |

Extended run, base: all 30 rejected for markdown or currency formatting; 0 outputs with unsupported numbers or variables; fault correct 93%, components 93%, **intervention 30%**; all 36 explicit causal arrows correct (only 14 outputs had any); with changed numbers 0/15 accepted, intervention 33%.

Extended run, partial adapter: 29/30 accepted, 1 rejected because the output was cut off; 0 outputs with unsupported numbers or variables; fault correct 29/30, components 30/30, intervention 30/30; 64 explicit causal arrows, none unsupported; direction stated in 30 outputs, all correct. With changed numbers 15/15 accepted, and fault, components and intervention correct in 15/15.

Side by side on the same cases (extended run):

| | Base | Partial adapter |
|---|---|---|
| Accepted | 0/30 | 29/30 |
| Fault correct | 28/30 | 29/30 |
| Components correct | 28/30 | 30/30 |
| Intervention correct | 9/30 | 30/30 |
| Changed numbers: accepted | 0/15 | 15/15 |
| Changed numbers: intervention correct | 5/15 | 15/15 |

The base model's rejections were all for formatting (markdown or currency), so the acceptance gap mostly reflects output format; the intervention row is a difference in content. No test facts or answers appear in the training split, but they come from the same template generator. Unfamiliar wording was not tested. The raw file is a copy of `narrator.json` from this run.

The first run's `unsupported_rate: 1.0` was a misnamed field meaning "not accepted". It is not an unsupported-claim rate.

The adapter is **not fully trained**. Its test cases come from the same template generator it learned from (one training fault kind, three variables), so these figures say nothing about real-world accuracy.

Docker: **unverified** (not installed on the authoring machine).

## 8. Not measured

Narrator behaviour on unfamiliar wording or fault types outside the template generator; Experiment Lab identification accuracy over many cases; Guardian false-reject rate; self-correction over long runs; live-latency profile; Docker build; hosted deployment; headset/VR behaviour.

## Reproducing

Run from `backend/`. Output names below are new so historical results are not overwritten.

```powershell
..\.venv\Scripts\python -m pytest -q -p no:warnings
..\.venv\Scripts\python -m causaltwin.evaluation.discovery_benchmark --json ..\docs\results\discovery_rerun.json
..\.venv\Scripts\python -m causaltwin.evaluation.recommend_eval --per-kind 12 --pair-seeds 6 7 8 --workers 1 --json ..\docs\results\recommendations_rerun.json
..\.venv\Scripts\python -m causaltwin.evaluation.narrator_eval --n 30 --json ..\docs\results\narrator_rerun.json
```
