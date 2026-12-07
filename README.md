<div align="center">

<img src="docs/assets/logo.svg" alt="CausalTwin logo" width="620">

### A Causal Digital Twin AI that finds *why* a machine is failing, not just *that* it will fail

  <img alt="Python 3.11+" src="https://img.shields.io/badge/Python_3.11+-3776AB?style=for-the-badge&logo=python&logoColor=white">
  <img alt="FastAPI" src="https://img.shields.io/badge/FastAPI-009688?style=for-the-badge&logo=fastapi&logoColor=white">
  <img alt="React 18" src="https://img.shields.io/badge/React_18-20232A?style=for-the-badge&logo=react&logoColor=61DAFB">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white">
  <img alt="Three.js" src="https://img.shields.io/badge/Three.js-000000?style=for-the-badge&logo=threedotjs&logoColor=white">
  <img alt="Vite" src="https://img.shields.io/badge/Vite-646CFF?style=for-the-badge&logo=vite&logoColor=white">
  <img alt="Tailwind CSS" src="https://img.shields.io/badge/Tailwind_CSS-06B6D4?style=for-the-badge&logo=tailwindcss&logoColor=white">
  <img alt="DuckDB" src="https://img.shields.io/badge/DuckDB-FFF000?style=for-the-badge&logo=duckdb&logoColor=black">
  <img alt="Docker" src="https://img.shields.io/badge/Docker-2496ED?style=for-the-badge&logo=docker&logoColor=white">

<img alt="No API keys" src="https://img.shields.io/badge/API_keys-none-22c55e"> <img alt="Runs offline" src="https://img.shields.io/badge/runs-fully_local-22c55e"> <img alt="Data" src="https://img.shields.io/badge/data-simulated-f59e0b"> <img alt="pytest" src="https://img.shields.io/badge/pytest-264_passed_(local_run)-informational"> <img alt="Playwright" src="https://img.shields.io/badge/Playwright-38_passed_(local_run)-informational">

**[🌐 Live demo](https://causaltwin-theta.vercel.app)** &nbsp;·&nbsp; **[▶ Quick start](#installation-and-running-locally)** &nbsp;·&nbsp; **[📸 Screenshots](#screenshots)** &nbsp;·&nbsp; **[🧠 How it works](#architecture)** &nbsp;·&nbsp; **[📊 Results](#evaluation-results)** &nbsp;·&nbsp; **[⚠️ Limitations](#known-limitations)**

<img src="docs/assets/production-line.gif" alt="Recording of the simulated robotic production line in the 3D twin" width="760">

<sub>Recorded from the running application: the simulated six-axis arm, CNC cell and inspection station on the <code>/twin</code> page (frames played faster than real time).</sub>

</div>

---

CausalTwin learns a cause-and-effect graph from time-series data, separates real causes from mere correlations, simulates
"what-if" interventions, and recommends the smallest intervention that prevents or mitigates a failure, with confidence
scores, a Safety Guardian verdict and plain-language explanations. It runs entirely on your computer: **no API keys, no hosted
models, no cloud services needed.** A [hosted demo](https://causaltwin-theta.vercel.app) runs on Vercel with some differences
(template explanations only, a few actions locked, state not persistent); see [DEPLOYMENT.md](DEPLOYMENT.md).

> **Everything in this repository is simulated.** All machine data comes from a stochastic simulator with a known ground-truth
> causal graph. There is no connection to real industrial equipment, no PLC or plant integration, and the application never sends a
> command to a machine. The robotic production line in the 3D view is a visual simulation. Results are not industrially validated.

<details>
<summary><b>📚 Table of contents</b></summary>

[Problem](#problem) · [Solution](#solution) · [Architecture](#architecture) · [Technology stack](#technology-stack) · [Building phases](#building-phases) · [Core AI capabilities](#core-ai-capabilities) · [Digital twin](#industrial-digital-twin-functionality) · [Production line](#robot-production-line-workflow) · [Installation](#installation-and-running-locally) · [Testing](#testing) · [Screenshots](#screenshots) · [Results](#evaluation-results) · [Counterfactual layer](#counterfactual-and-reliability-layer) · [Correlation trap](#the-correlation-trap-result) · [Limitations](#known-limitations) · [Future work](#future-improvements) · [Documentation](#documentation) · [Credits](#credits--disclosures)

</details>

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

```mermaid
flowchart TD
  A[Factory simulator<br/>known ground truth] --> B[Ingestion<br/>DuckDB]
  B --> C[Causal discovery<br/>own PC1+MCI + bootstrap]
  C --> D[Structural causal model]
  D --> E[What-If<br/>do operator]
  E --> F[Recommender<br/>smallest fix]
  F --> G{Safety Guardian}
  B --> H[LightGBM + SHAP<br/>baseline]
  H -. compared in the simulator .-> F
  G --> I[Explanations<br/>facts, template, number validator]
  I --> J[FastAPI + WebSocket]
  J --> K[React + Three.js dashboard]
```

**The idea in one picture** (the dotted link is a correlation, not a cause):

```mermaid
flowchart LR
  P["Coolant pressure<br/>(root cause)"] --> M["Motor current"]
  M --> F["Failure"]
  M --> T["Temperature<br/>(symptom)"]
  T -. "correlated, not causal" .- F
```

Backend packages (`backend/causaltwin/`): `simulator`, `ingestion`, `discovery`, `scm`, `whatif`, `recommender`, `safety`, `baseline`,
`counterfactual`, `integrity`, `memory`, `hypothesis`, `fleet`, `hierarchy`, `experiments`, `explain` (including the rule-based assistant),
`evaluation`, `api`. Frontend (`frontend/src/`): `pages`, `components`, `twin` (3D machine, factory cell, robot production line),
`immersive` (the `/twin` page), `landing`, `state`, `lib`. Full description: [SYSTEM_ARCHITECTURE.md](SYSTEM_ARCHITECTURE.md).

## Technology stack

| Layer | Technology |
|---|---|
| Backend | Python 3.11+, NumPy, pandas, SciPy, scikit-learn, FastAPI, Pydantic, Uvicorn, WebSockets, DuckDB (also for Parquet), ReportLab |
| Causal and ML | own PC1+MCI discovery implementation, optional tigramite (PCMCI+) and causal-learn (PC), own SCM, LightGBM + SHAP baseline |
| Optional local language model | Qwen3-0.6B (ungated) with a partially trained LoRA adapter, transformers / peft / PyTorch; optional llama-cpp-python runtime. Template text is the default |
| Frontend | React 18, TypeScript, Vite 5, Tailwind CSS, Zustand, React Flow, Recharts, Framer Motion |
| 3D | three.js, React Three Fiber, drei (procedural geometry, no external assets) |
| Quality | pytest, ruff, mypy, Vitest, Playwright, GitHub Actions (runs on every push), Vercel (hosted demo) |
| Packaging | Docker and docker-compose (loopback-bound ports) |

## Building phases

The project was built in six phases. **These are reconstructed development milestones that group the existing code by theme; they are
not historical Git commits** (the repository history starts with six phase commits created on the day of first
publication, followed by a documentation commit). Detailed file mapping: [docs/DEVELOPMENT_PHASES.md](docs/DEVELOPMENT_PHASES.md).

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

```mermaid
flowchart LR
  A[Input conveyor] --> B[Robot pickup] --> C[CNC loading] --> D[Processing] --> E[Unloading] --> F{Inspection}
  F -- PASS --> G[Output conveyor]
  F -- FAIL --> H[Reject bin]
```

The workpiece is attached to the gripper while carried and the cycle repeats. Inspection is a fixed rule (every third part fails), not a quality
measurement. Pause, Resume, Reset and a simulated safety fault work at any time, and an active simulated machine fault slows the arm and holds the line.
There is no robot, CNC or conveyor telemetry in the backend. Evidence: [docs/line-verification](docs/line-verification), [docs/robot-verification](docs/robot-verification),
[docs/GPU_PERFORMANCE_REPORT.md](docs/GPU_PERFORMANCE_REPORT.md).

## Installation and running locally

Requirements: Python 3.11+, Node.js 20+ (22 recommended), about 1.5 GB of disk, a current Chrome / Edge / Firefox. No GPU, no language model and no account is needed.

```powershell
git clone https://github.com/Adithya-charan/Casualtwin.git
cd Casualtwin
```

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

All images are captured from the running application in Chrome. Every value shown is **simulated**; click any image for full size.

<table>
<tr>
<td width="50%"><a href="docs/screenshots/overview-fault.jpg"><img src="docs/screenshots/overview-fault.jpg" alt="Overview during a fault"></a><br><sub><b>Overview during a fault</b>: 3D plant, live failure risk, time to failure and sensor streams</sub></td>
<td width="50%"><a href="docs/screenshots/compare.jpg"><img src="docs/screenshots/compare.jpg" alt="The correlation trap"></a><br><sub><b>The correlation trap</b>: SHAP says cool the machine; CausalTwin says raise coolant pressure; both are verified in the simulator</sub></td>
</tr>
</table>

In the captured incident the causal fix lowered verified risk from 76% to 36% (still above the 30% target) while the SHAP fix left it at 76%. Single runs vary; the benchmark figures are under [Evaluation results](#evaluation-results).

<details open>
<summary><b>🧠 Causal analysis</b></summary>

<table>
<tr>
<td width="50%"><a href="docs/screenshots/causal-graph.jpg"><img src="docs/screenshots/causal-graph.jpg" alt="Causal graph"></a><br><sub><b>Causal graph</b>: links learned from healthy history, with lags</sub></td>
<td width="50%"><a href="docs/screenshots/what-if.jpg"><img src="docs/screenshots/what-if.jpg" alt="What-If simulator"></a><br><sub><b>What-If simulator</b>: predicted risk, side effects and trajectories</sub></td>
</tr>
<tr>
<td width="50%"><a href="docs/screenshots/counterfactual.jpg"><img src="docs/screenshots/counterfactual.jpg" alt="Counterfactual analysis"></a><br><sub><b>Counterfactual analysis</b>: Preventability Window and Multiverse branches</sub></td>
<td width="50%"><a href="docs/screenshots/metrics.jpg"><img src="docs/screenshots/metrics.jpg" alt="Evaluation metrics"></a><br><sub><b>Evaluation metrics</b>: recorded results, including unfavourable ones</sub></td>
</tr>
</table>

</details>

<details>
<summary><b>🛡️ Safety and reliability</b></summary>

<table>
<tr>
<td width="50%"><a href="docs/screenshots/safety-guardian.jpg"><img src="docs/screenshots/safety-guardian.jpg" alt="Safety Guardian"></a><br><sub><b>Safety Guardian</b>: human review or rejection, with reasons</sub></td>
<td width="50%"><a href="docs/screenshots/assistant.jpg"><img src="docs/screenshots/assistant.jpg" alt="Grounded assistant"></a><br><sub><b>Grounded assistant</b>: every answer names the engine it came from</sub></td>
</tr>
<tr>
<td width="50%"><a href="docs/screenshots/sensor-integrity.jpg"><img src="docs/screenshots/sensor-integrity.jpg" alt="Sensor Truth Check"></a><br><sub><b>Sensor Truth Check</b>: real change or lying sensor?</sub></td>
<td width="50%"><a href="docs/screenshots/fleet.jpg"><img src="docs/screenshots/fleet.jpg" alt="Fleet Causal Diff"></a><br><sub><b>Fleet Causal Diff</b>: which machine behaves differently</sub></td>
</tr>
</table>

</details>

<details>
<summary><b>🏭 Landing page and 3D production line</b></summary>

<table>
<tr>
<td width="50%"><a href="docs/site-verification/01-landing-hero.png"><img src="docs/site-verification/01-landing-hero.png" alt="Landing page"></a><br><sub><b>Landing page</b>: entry point to the twin and the Command Center</sub></td>
<td width="50%"><a href="docs/site-verification/03-twin-production-line.png"><img src="docs/site-verification/03-twin-production-line.png" alt="Immersive twin"></a><br><sub><b>Immersive twin</b>: the full simulated line</sub></td>
</tr>
<tr>
<td width="50%"><a href="docs/site-verification/04-twin-robot-loading-cnc.png"><img src="docs/site-verification/04-twin-robot-loading-cnc.png" alt="CNC loading"></a><br><sub><b>CNC loading</b>: the robot places a part in the machine</sub></td>
<td width="50%"><a href="docs/site-verification/06-twin-inspection-pass.png"><img src="docs/site-verification/06-twin-inspection-pass.png" alt="Inspection PASS"></a><br><sub><b>Inspection PASS</b>: part continues to the output conveyor</sub></td>
</tr>
<tr>
<td width="50%"><a href="docs/site-verification/07-twin-inspection-fail.png"><img src="docs/site-verification/07-twin-inspection-fail.png" alt="Inspection FAIL"></a><br><sub><b>Inspection FAIL</b>: part goes to the reject bin</sub></td>
<td width="50%"><a href="docs/site-verification/09-command-center.png"><img src="docs/site-verification/09-command-center.png" alt="Command Center"></a><br><sub><b>Command Center</b>: the dashboard entry</sub></td>
</tr>
</table>

</details>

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

<details>
<summary><b>Simulator, baseline and evaluation modules (reference)</b></summary>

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

</details>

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

- [DEPLOYMENT.md](DEPLOYMENT.md): hosted demo on Vercel, redeploying, limitations

[SYSTEM_ARCHITECTURE](SYSTEM_ARCHITECTURE.md) · [RESEARCH_METHODOLOGY](RESEARCH_METHODOLOGY.md) · [CAUSAL_VALIDATION](CAUSAL_VALIDATION.md) · [EVALUATION_REPORT](EVALUATION_REPORT.md) · [API_DOCUMENTATION](API_DOCUMENTATION.md) · [DEMO_SCRIPT](DEMO_SCRIPT.md) · [DESIGN](DESIGN.md) · [PREEXISTING_WORK_DISCLOSURE](PREEXISTING_WORK_DISCLOSURE.md) · [Development phases](docs/DEVELOPMENT_PHASES.md) · [Installation](docs/INSTALLATION.md) · [Competition demo guide](docs/COMPETITION_DEMO_GUIDE.md) · [Testing report](docs/TESTING_REPORT.md) · [Final implementation report](docs/FINAL_IMPLEMENTATION_REPORT.md) · [Known limitations](docs/KNOWN_LIMITATIONS.md) · [Security review](docs/SECURITY_REVIEW.md) · [Docker verification](docs/DOCKER_VERIFICATION_REPORT.md) · [GPU performance](docs/GPU_PERFORMANCE_REPORT.md) · [Dependency audit](docs/DEPENDENCY_AUDIT.md) · [Innovation plan](docs/innovation-plan.md) · [Historical notes](docs/history)

## Credits & Disclosures

Third-party libraries, models and datasets used by this project:

- NumPy, pandas, SciPy, scikit-learn: simulation and statistics
- LightGBM, SHAP: the correlation baseline
- pytest, ruff, mypy, pandas-stubs: quality tooling
- FastAPI, Uvicorn, Pydantic, DuckDB, ReportLab: API, storage, PDF export
- tigramite, causal-learn: optional PCMCI+ / PC reference implementations
- Qwen3-0.6B (Apache-2.0, ungated): local base model, used with a partially trained adapter
- PyTorch, transformers, peft, bitsandbytes: local model training and inference
- llama-cpp-python: optional local LLM runtime, not installed in the tested environment
- Tennessee Eastman simulation data (Rieth et al., doi:10.7910/DVN/6C3JR1): external benchmark
- React, Vite, Tailwind, Three.js, React Three Fiber, drei, Framer Motion, Zustand, React Flow, Recharts, dagre, lucide-react: dashboard

The project's own data are synthetic and generated locally. Third-party data and model weights are the Tennessee Eastman simulation benchmark (not plant data) and Qwen3-0.6B, run locally. No hosted models or APIs are used.
