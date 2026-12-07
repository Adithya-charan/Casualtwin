# CausalTwin

**A Causal Digital Twin AI that finds *why* a machine is failing, not just *that* it will fail.**

CausalTwin learns a cause-and-effect graph from time-series data, separates real causes from mere correlations, simulates
"what-if" interventions, and recommends the smallest intervention that prevents or mitigates a failure, with confidence
scores, a Safety Guardian verdict and plain-language explanations. It runs entirely on your computer: **no API keys, no hosted
models, no cloud services.**

> **Everything in this repository is simulated.** All machine data comes from a stochastic simulator with a known ground-truth
> causal graph. There is no connection to real industrial equipment, no PLC or plant integration, and the application never sends a
> command to a machine. The robotic production line in the 3D view is a visual simulation. Results are not industrially validated.

## Problem

Most predictive systems say *what* will happen. When many variables move together (temperature, vibration, pressure and motor
current all rise before a failure), a conventional model such as gradient boosting with SHAP can point at a variable that is
**correlated** with the failure but is only a symptom. Cooling a symptom does not prevent the failure.

## Solution

CausalTwin learns a lagged causal graph, fits a structural causal model on it, and answers interventional questions
(`do(X = x)`) instead of correlational ones. In the main demo, a LightGBM + SHAP baseline recommends cooling the machine
(temperature is its top feature) and the failure risk does not change; CausalTwin traces
`coolant_pressure -> motor_current -> failure_prob`, calls temperature a symptom, and recommends a small coolant-pressure increase. Both
recommendations are then applied to forks of the true simulator to check which one works (numbers and caveats in [Evaluation results](#evaluation-results)).

## Architecture

```
simulator -> ingestion -> discovery (own PC + MCI, bootstrap) -> SCM -> what-if -> recommender -> Safety Guardian
                                                                           |            |
                                  SHAP baseline (comparison) ---------------+            v
                                                          explain (facts -> template/LLM -> number validator)
                                                                           v
                                                         FastAPI + WebSocket -> React / Three.js dashboard
```

Backend packages (`backend/causaltwin/`): `simulator`, `ingestion`, `discovery`, `scm`, `whatif`, `recommender`, `safety`, `baseline`,
`counterfactual`, `integrity`, `memory`, `hypothesis`, `fleet`, `hierarchy`, `experiments`, `explain` (including the rule-based assistant),
`evaluation`, `api`. Frontend (`frontend/src/`): `pages`, `components`, `twin` (3D machine, factory cell, robot production line),
`immersive` (the `/twin` page), `landing`, `state`, `lib`. Full description: [SYSTEM_ARCHITECTURE.md](SYSTEM_ARCHITECTURE.md).

## Technology stack

| Layer | Technology |
|---|---|
| Backend | Python 3.11+, NumPy, pandas, SciPy, scikit-learn, FastAPI, Pydantic, Uvicorn, WebSockets, DuckDB, PyArrow, ReportLab |
| Causal and ML | own PC1+MCI discovery implementation, optional tigramite (PCMCI+) and causal-learn (PC), own SCM, LightGBM + SHAP baseline |
| Optional local language model | Qwen3-0.6B (ungated) with a partially trained LoRA adapter, transformers / peft / PyTorch; optional llama-cpp-python runtime. Template text is the default |
| Frontend | React 18, TypeScript, Vite 5, Tailwind CSS, Zustand, React Flow, Recharts, Framer Motion |
| 3D | three.js, React Three Fiber, drei (procedural geometry, no external assets) |
| Quality | pytest, ruff, mypy, Vitest, Playwright, GitHub Actions workflow (written; not run on GitHub yet) |
| Packaging | Docker and docker-compose (loopback-bound ports) |

## Building phases

The project was built in six phases. **These are reconstructed development milestones that group the existing code by theme; they are
not historical Git commits** (the repository history starts with the six commits of this first publication, created on the day of
publication). Detailed file mapping: [docs/DEVELOPMENT_PHASES.md](docs/DEVELOPMENT_PHASES.md).

| Phase | Milestone |
|---|---|
| Day 1 | Initial project architecture and foundation |
| Day 2 | Industrial simulator and backend |
| Day 3 | Causal discovery and intelligence engine |
| Day 4 | Counterfactual reasoning and Safety Guardian |
| Day 5 | 3D industrial production line and robot simulation |
| Day 6 | Testing, optimization and final integration |

## Core AI capabilities

| Capability | What it does | Where |
|---|---|---|
| Causal discovery | Lagged causal graph from time series: own PC1+MCI with bootstrap edge stability and operator constraints; PCMCI+ / PC wrappers | `discovery/` |
| Structural causal model | One fitted mechanism per node; `do()` interventions, refutation checks, bootstrap intervals | `scm/` |
| What-If | Propagates an intervention through the graph over a forecast horizon; labelled *Predicted (model)* | `whatif/` |
| Recommender | Cheapest single or pair intervention (within +/-20%) that brings failure risk under the target; also lists ineffective changes | `recommender/` |
| Safety Guardian | Quotes a verdict (for example "human review required") from side effects, safe ranges and uncertainty; never turned into approval by the assistant | `safety/` |
| Counterfactual layer | Preventability Window, Multiverse Rewind, post-mortem attribution, time-to-act | `counterfactual/`, `recommender/` |
| Reliability layer | Sensor Truth Check, robust-across-graphs recommendations, Causal Fingerprints, Hypothesis Court, Fleet Causal Diff | `integrity/`, `memory/`, `hypothesis/`, `fleet/` |
| Baseline | LightGBM + SHAP "top feature" recommendation, used for the side-by-side proof | `baseline/` |
| Assistant | Rule-based natural-language understanding (weighted intent patterns, entity extraction, previous-turn context) that routes a question to the engine that owns the answer and labels the source. It is not a language model and cannot override the Guardian | `explain/assistant.py`, `explain/knowledge.py` |
| Explanation layer | Facts -> deterministic template (always available) -> optional local LLM -> number validator that discards text with numbers not in the facts | `explain/` |

## Industrial digital-twin functionality

- **Multi-machine backend:** M-01 starts with the service; M-02 and M-03 start on demand, each with its own simulator seed, history, learned graph, faults and incidents. Every endpoint and the WebSocket accept `?machine=`; unstarted machines answer 409 and unknown ones 404 (no silent fallback).
- **Dashboard** (`/app/*`): Overview with the 3D machine, Causal Graph, What-If, Compare (CausalTwin vs SHAP, verified in the simulator), Counterfactual / Multiverse, Post-mortem, Evidence, Safety, Sensor Integrity, Memory, Hypothesis Court, Fleet, Experiment Lab, Time Machine, Metrics, Assistant. "Break the System" injects a simulated fault live.
- **Immersive twin** (`/twin`): a 3D environment with Cinematic, Walk and optional VR modes, component selection and inspection, and a side card with the selected machine, its simulated sensor readings and alarms.
- **Landing page** (`/`): explains the problem and links to the twin ("Explore Digital Twin") and the dashboard ("Launch Command Center").
- Only the instrumented factory machine has backend telemetry, a causal model and a failure risk. The surrounding cell equipment has none and is labelled as visual only.

## Robot production-line workflow

A six-axis robotic arm (closed-form inverse kinematics, joint limits, and unit-tested clearance checks against the station solids) runs a deterministic simulated cell:

```
Input conveyor -> robot pickup -> CNC loading -> processing -> unloading -> inspection station -> PASS: output conveyor / FAIL: reject bin
```

The workpiece is attached to the gripper while carried and the cycle repeats. Inspection is a fixed rule (every third part fails), not a quality
measurement. Pause, Resume, Reset and a simulated safety fault work at any time, and an active simulated machine fault slows the arm and holds the line.
There is no robot, CNC or conveyor telemetry in the backend. Evidence: [docs/line-verification](docs/line-verification), [docs/robot-verification](docs/robot-verification),
[docs/GPU_PERFORMANCE_REPORT.md](docs/GPU_PERFORMANCE_REPORT.md).

## Installation and running locally

Requirements: Python 3.11+, Node.js 20+ (22 recommended), about 1.5 GB of disk, a current Chrome / Edge / Firefox. No GPU, no language model and no account is needed.

Quick path (Windows PowerShell):

```powershell
powershell -ExecutionPolicy Bypass -File scripts\setup.ps1
powershell -ExecutionPolicy Bypass -File scripts\run.ps1
```

Linux / macOS: `scripts/setup.sh` then `scripts/run.sh`.

Manual path, from the repository root:

```powershell
python -m venv .venv
.venv\Scripts\python -m pip install -e ".[dev,api,discovery]"
.venv\Scripts\python -m uvicorn causaltwin.api.main:app --host 127.0.0.1 --port 8000     # first start trains the twin (about 15-60 s)
cd frontend; npm install; npm run dev                                                      # dashboard on http://localhost:5173
```

Docker: `docker compose up --build` (ports bound to 127.0.0.1; the local-LLM path is not included). Requirements, optional assets and troubleshooting: [docs/INSTALLATION.md](docs/INSTALLATION.md).
No `.env` file or key is needed. Sample data: `docs/sample/factory_coolant_fault.csv` (uploadable through `POST /ingest`).
Optional extras: `.[narrator]` (local diagnosis paragraph, needs the Qwen3-0.6B weights in `models/`), `.[te]` (Tennessee Eastman benchmark, data not shipped).

## Testing

```powershell
.venv\Scripts\python -m pytest backend -q          # 264 tests
.venv\Scripts\python -m ruff check backend
cd backend; ..\.venv\Scripts\python -m mypy causaltwin
cd frontend; npx tsc --noEmit; npm run test; npm run build
npx playwright test                                  # needs a DISPOSABLE backend on :8001 and the dev server on :5174 (see docs/TESTING_REPORT.md)
```

Latest recorded results (final regression, 2026-12-07; details in [docs/TESTING_REPORT.md](docs/TESTING_REPORT.md)): pytest 264 passed; ruff and mypy (98 files) clean;
tsc clean; Vitest 42 passed; production build succeeds; Playwright 38 passed in 45.4 min (headless Chromium, software rendering). Headed Chrome on an RTX 3050 laptop GPU
verified the landing page, the production line and navigation (screenshots below). The Playwright specs reset and fault the simulator, so never point them at a backend whose state matters.

## Screenshots

Captured in headed Chrome on an NVIDIA RTX 3050 Laptop GPU (the 3D scene is simulated; no real equipment is shown).

| | |
|---|---|
| ![Landing hero](docs/site-verification/01-landing-hero.png) | ![Landing production cell](docs/site-verification/02-landing-production-cell.png) |
| ![Twin production line](docs/site-verification/03-twin-production-line.png) | ![Robot loading the CNC](docs/site-verification/04-twin-robot-loading-cnc.png) |
| ![Inspection PASS](docs/site-verification/06-twin-inspection-pass.png) | ![Inspection FAIL](docs/site-verification/07-twin-inspection-fail.png) |
| ![Full line after a run](docs/site-verification/08-twin-full-line-after-run.png) | ![Command Center](docs/site-verification/09-command-center.png) |

## Evaluation results

Generated by the scripts in `backend/causaltwin/evaluation/`; the dashboard Metrics page reads the JSON in `docs/results/`.

**Graph discovery vs ground truth** (`python -m causaltwin.evaluation.discovery_benchmark --json docs/results/discovery.json`, mean of 5 held-out seeds, short fault-free-style runs):

| Method | Precision | Recall | F1 | SHD |
|---|---|---|---|---|
| own PC1+MCI | 0.91 | 0.17 | 0.28 | 18.0 |
| own PC1+MCI + operator constraints | 0.91 | 0.19 | 0.31 | 17.6 |

Precision is high but **recall is low** in this benchmark; the graph the twin trains on in the live app
(more data, 30 episodes) has no saved accuracy measurement. For the later comparison with PCMCI+ see EVALUATION_REPORT.md.

**Recommendations, verified in the simulator** (`python -m causaltwin.evaluation.recommend_eval --per-kind 12 --pair-seeds 6 7 8 --json ../docs/results/recommendations_v3.json` from `backend/`, 56 incidents, 41 needing a fix; reproduces `recommendations_v2.json` exactly). An older single-seed run reported 89% vs 64% (`recommendations.json`); it predates the Safety Guardian and was not reproduced, so it is superseded. The baseline's 0% is specific to these three training seeds:

| | CausalTwin | SHAP baseline |
|---|---|---|
| Failure prevented | 78% (90% CI 68–88%) | 0% |
| Mean intervention cost | 13.5 | 34.7 |
| Brier score | 0.27 | 0.50 |

CausalTwin by fault, all simulated: coolant 93% (n=29), bearing wear 50% (n=6), load spike 33% (n=6). The bearing-wear and load-spike groups (6 incidents each) are too small to conclude from.

**Tennessee Eastman** (Rieth et al. training set, Harvard Dataverse doi:10.7910/DVN/6C3JR1; `python -m causaltwin.evaluation.tennessee_eastman`): own PC1+MCI graph (164 edges, 52 variables) from 20 fault-free runs, ridge mechanisms, blame = variable whose mechanism is most violated after onset. Top-1 hit rate over 6 faults x 10 runs: **67%** versus **72%** for ranking by raw deviation, so the causal method showed no advantage here. It hit the reactor-cooling, A-feed and C-header faults and missed both condenser-cooling faults. Ground truth is my approximate reading of the Downs & Vogel disturbance list, not an official label, and 6 faults is a small sample.

Root-cause accuracy (post-mortem top blame) 62.5%; CausalTwin cost is 3.5x the brute-force oracle's.


Caveats: the simulator is stylised, so absolute numbers say nothing about real plants; the live
sliding-window graph recovers only a few links because fault data is dominated by one regime, so the
twin recommends from the graph trained on healthy history (selectable on the Graph page). In the
Compare page's last verified run the causal fix was predicted at 27% and verified at 36%, i.e.
improved but slightly above the 30% target; 78% of incidents were prevented in the verified benchmark, not 100%.
The Compare page does not replay the 3D machine side by side.

## Counterfactual and reliability layer

| Feature | Question | Method | Measured result |
|---|---|---|---|
| Preventability Window (`/preventability/{id}`, `/preventability/live`) | Until when could this failure have been prevented? | Abduction of the run's noise, then counterfactual `do()` from each earlier moment; cheapest safe fix per moment; binary search for the point of no return | Within 0–2 min of a brute-force simulator search on 8 incidents (mean error 37.5 s); both verification checks held on 4 of 8; cold latency 7–11 s (target 3 s not met) |
| Multiverse Rewind (`POST /multiverse`) | What would have happened with a different action? | Counterfactual branches that reuse the inferred noise; actual vs CausalTwin fix vs SHAP fix vs fix 10 min earlier | Failure-risk path error vs simulator: 0.042 (safe fix), 0.121 (SHAP-style fix); 0.4 s per call |
| Sensor Truth Check (`GET /integrity`, `POST /simulate/sensor-fault`, `/app/integrity`) | Is this reading a real change or a lying sensor? | Compares each reading with what its causes predict and what the sensors it drives report; flagged sensors are replaced by a model-inferred value (marked *Inferred (model)*) before recommending | 62% recall / 82% precision on injected faults; 4/12 physical-fault runs falsely flagged (bearing wear → vibration); recommendation success 33% with a faulty sensor → 58% after correction (75% clean); 3D markers not built |
| Robust-across-graphs (`GET /recommend?mode=robust`, Compare page) | Does the fix still work if the learned graph is partly wrong? | Refits the model with each uncertain edge removed or added and picks the cheapest safe plan that works in every variant | Robust plan prevented failure 7/7 vs standard 6/7 (cost 11.9 vs 7.6); no robust plan in 4/11 incidents; 10–20 s per call |
| Causal Fingerprints (`GET /fingerprints*`, `/app/memory`) | Have we seen this failure before, and what fixed it? | Fingerprint = order in which sensors left their healthy band, edge-correlation changes and deviation signature; weighted similarity, matched while the incident develops | Fault type right in 40/40 simulated incidents, early confident match right in 39/39 (chance 25%); four easily separated simulated fault types only |
| Hypothesis Court (`POST /hypothesis`, `/app/court`) | Is my belief that A causes B right? | Adjusted partial correlation per run, placebo, model `do()` effect, graph variants, time order in past incidents; optional simulator experiment | Supported right 9/9, Contradicted right 77% (144 pairs); supports only 19% of true links; rule tightened after a wrong ruling, measured on the same pairs |

Fleet Causal Diff (`GET /fleet`, Fleet page): per-machine effect comparison on a simulated 5-machine fleet. 0/20 healthy fleets flagged; the changed link was found in 56% of changes on links the learned graph contains, 26% over all mechanisms.

Not yet built: Fleet 3D mini-machines and fly-to; and for Multiverse the 3D ribbons, ghost machines, VR lever and landing-page section (the current view is a 2D timeline at `/app/counterfactual`). Details and caveats: `docs/innovation-plan.md`, `EVALUATION_REPORT.md` §7. Every number from these features is labelled *Counterfactual (model)*, *Predicted (model)* or *Observed*; *Verified (simulator)* is used only for simulator re-runs.

## The correlation-trap result

```powershell
.venv\Scripts\python -m causaltwin.evaluation.correlation_trap            # one incident
.venv\Scripts\python -m causaltwin.evaluation.correlation_trap --suite 8  # 8 new incidents
.venv\Scripts\python -m causaltwin.evaluation.correlation_trap --picks 12 --workers 6
```

Demo baseline (AUC 0.98) facing a coolant-degradation incident, outcomes verified in the simulator:

| | Action | P(failure within 50 min) |
|---|---|---|
| No action | none | 80.2% |
| SHAP baseline | cool the machine: `temperature −20%` | **80.2%** (no change) |
| True fix (oracle) | `coolant_pressure +9%` | **26.9%** |

Over 8 new incidents the demo baseline acted on temperature every time and prevented 0% of
failures. The true best single fix (`coolant_pressure`, +3% to +18%) brought risk under 30% in 6/8;
in the other 2 (severity ≥ 0.87, risk ~100%) **no single change within ±20% suffices**, which is the
case for combined interventions and acting early (Tier A features 3 and 4).

### Caveats: read before quoting these numbers

- **The demo baseline is selected, not typical.** Whether a SHAP baseline falls for the trap
  depends on its training history. Across 12 baselines trained on different failure histories,
  **4/12 acted on a trap variable (temperature), 5/12 found the root cause, 3/12 picked another
  real but weaker cause** (`--picks 12`). `DEMO_SEED = 6` is the instance whose SHAP ranking puts
  temperature first. The population statistic is the honest one.
- **The trap depends on the history.** The historical fault mix has coolant degradation at 10%
  (`HISTORICAL_FAULT_MIX`). Coolant pressure is an early, clean indicator, so a model that has seen
  enough coolant failures ranks it highly: with a 25% share (`--picks 12 --coolant-share 0.25`) the
  baseline found it in 10/12 runs and fell for a trap in only 1/12. A conventional model is most
  misleading on a *novel* failure mode, which is the realistic case, but that is an assumption of
  this demo, not a general property of SHAP.
- The "oracle" uses the true simulator; it is a ceiling, not something deployable. The Day 3
  causal recommender must reach it using only observed data.
- The simulator is deliberately stylised (14 variables, lags 1-3, risk calibrated by hand, see
  `RISK_*` in `mechanisms.py`), so absolute numbers say nothing about real plants.
- The original project specification wrote the path as `coolant pressure → motor current → temperature → failure`, but it
  also required temperature to be a *non-cause*. The simulator follows the second rule: temperature is an effect of motor
  current and does not drive failure.

### Simulator, baseline and evaluation modules (reference)

**Simulator** (`backend/causaltwin/simulator/`): a steppable 14-variable factory line (one step =
one minute) with a known ground-truth DAG of lagged edges, nonlinear mechanisms and noise.

- `spec.py` is the single source of truth for variables and edges; tests trace the real
  structural equations and fail if they ever disagree with the declared DAG or edge signs.
- Root cause: `coolant_pressure → motor_current → failure_prob` (lag 2 + 2), with a second path
  through `bearing_wear`. Hidden confounder: `ambient_temp` (can be dropped with
  `hide_confounder=True`).
- Correlation traps, strongly associated with failure but *not causes*: `temperature`,
  `vibration`, `acoustic_noise`, `power_draw`, `coolant_flow`.
- Faults: `coolant_degradation`, `bearing_wear_acceleration`, `load_spike`, `lubricant_leak`
  (`inject_fault(kind, start_t, severity)`).
- Interventions: `apply_intervention(var, delta_pct)` is a hard `do(X = X·(1+δ))` that holds the
  variable. `fork(seed, n_rollouts)` clones the live state into parallel futures that share noise,
  so "no action" vs "apply fix" are compared under common random numbers.
- `failure_prob` is the probability of a failure within the next 50 steps; `failure_event` is
  drawn from the matching per-step hazard.

**Baseline** (`baseline/`): LightGBM predicts "failure within 50 steps" from sensor snapshots;
SHAP ranks features; the recommendation is to move the top-ranked *actionable* feature back toward
its healthy level (capped at ±20%, the same budget the causal recommender gets).

**Evaluation** (`evaluation/`): `verify` applies actions to a forked simulator; `oracle_sweep`
tries every actionable single fix in the true system (the yardstick for the Day 3 recommender).

## Known limitations

Full list: [docs/KNOWN_LIMITATIONS.md](docs/KNOWN_LIMITATIONS.md). The main ones:

- **Simulated data only.** The simulator is stylised, so absolute numbers say nothing about real plants. No PLC, plant or maintenance-system integration exists.
- **Discovery quality is modest** (own PC1+MCI F1 0.28-0.31 in the benchmark; the live graph recovers few links) and the SHAP baseline's 0% prevention is specific to its three training seeds.
- **The Tennessee Eastman benchmark showed no advantage** over a raw-deviation baseline (67% vs 72% top-1 on 6 faults).
- **Safety Guardian** frequently returns "human review required" when the uncertainty bound exceeds the target; this is intended behaviour.
- **Local language model:** the CausalExplain adapter is partially trained (checkpoint 40 of 248 planned steps); the template explainer is the default and the number validator always runs.
- **Production line:** deterministic visual simulation; inspection is a fixed rule; the backend has no robot/CNC/conveyor state, and the assistant says so when asked.
- **Performance:** `POST /constraints` re-runs discovery and took 25-70 s per call on the authoring laptop; diagnosis with the optional local model takes about 18 s uncached.
- **Security:** no authentication (loopback only); six development-tooling npm advisories (vite, vitest and dependencies) are deferred because the fixes are major-version upgrades ([docs/DEPENDENCY_AUDIT.md](docs/DEPENDENCY_AUDIT.md), [docs/SECURITY_REVIEW.md](docs/SECURITY_REVIEW.md)).
- **Not done:** hosted deployment, demo video, Fleet 3D mini-machines, GPU utilisation / VRAM measurements, a Docker rebuild after the latest frontend changes, a first GitHub Actions run.

## Future improvements

- Finish training the CausalExplain adapter and publish its evaluation (numeric faithfulness, hallucination rate, uncertainty compliance).
- Speed up constraint re-discovery and cold counterfactual latency (the 3 s target for the Preventability Window is not met).
- Preventability timeline with real event markers; Fleet 3D mini-machines; Multiverse 3D visualisation.
- Upgrade the Vite / Vitest toolchain as a separate, fully tested change; rebuild and re-verify the Docker image.
- Evaluate on real or third-party industrial data before any claim beyond the simulator.

## Documentation

[SYSTEM_ARCHITECTURE](SYSTEM_ARCHITECTURE.md) · [RESEARCH_METHODOLOGY](RESEARCH_METHODOLOGY.md) · [CAUSAL_VALIDATION](CAUSAL_VALIDATION.md) · [EVALUATION_REPORT](EVALUATION_REPORT.md) · [API_DOCUMENTATION](API_DOCUMENTATION.md) · [DEMO_SCRIPT](DEMO_SCRIPT.md) · [DESIGN](DESIGN.md) · [PREEXISTING_WORK_DISCLOSURE](PREEXISTING_WORK_DISCLOSURE.md) · [Development phases](docs/DEVELOPMENT_PHASES.md) · [Installation](docs/INSTALLATION.md) · [Competition demo guide](docs/COMPETITION_DEMO_GUIDE.md) · [Testing report](docs/TESTING_REPORT.md) · [Final implementation report](docs/FINAL_IMPLEMENTATION_REPORT.md) · [Known limitations](docs/KNOWN_LIMITATIONS.md) · [Security review](docs/SECURITY_REVIEW.md) · [Docker verification](docs/DOCKER_VERIFICATION_REPORT.md) · [GPU performance](docs/GPU_PERFORMANCE_REPORT.md) · [Dependency audit](docs/DEPENDENCY_AUDIT.md) · [Innovation plan](docs/innovation-plan.md) · [Historical notes](docs/history)

## Credits & Disclosures

Third-party libraries, models and datasets used by this project:

- NumPy, pandas, SciPy, scikit-learn: simulation and statistics
- LightGBM, SHAP: the correlation baseline
- pytest, ruff, mypy, pandas-stubs: quality tooling
- FastAPI, Uvicorn, Pydantic, DuckDB, PyArrow, ReportLab: API, storage, PDF export
- tigramite, causal-learn: optional PCMCI+ / PC reference implementations
- Qwen3-0.6B (Apache-2.0, ungated): local base model, used with a partially trained adapter
- PyTorch, transformers, peft, bitsandbytes: local model training and inference
- llama-cpp-python: optional local LLM runtime, not installed in the tested environment
- Tennessee Eastman simulation data (Rieth et al., doi:10.7910/DVN/6C3JR1): external benchmark
- React, Vite, Tailwind, Three.js, React Three Fiber, drei, Framer Motion, Zustand, React Flow, Recharts, dagre, lucide-react: dashboard

The project's own data are synthetic and generated locally. Third-party data and model weights are the Tennessee Eastman simulation benchmark (not plant data) and Qwen3-0.6B, run locally. No hosted models or APIs are used.
