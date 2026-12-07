# System Architecture

CausalTwin runs entirely on one machine: no API keys, no hosted models, CPU only. Everything below is code in this repository.

```
simulator ──► ingestion ──► discovery ──► SCM ──► what-if ──► recommender ──► Safety Guardian
 (truth DAG)   (CSV/Parquet)  (own PC1+MCI,    (ridge-        (do-operator,   (search, minimum   (hard limits,
                               PCMCI+, PC,      quadratic       direct/indirect  cost, ineffective  4 verdicts)
                               bootstrap)       mechanisms)     effects)         list)                 │
                                   │                │                                                   ▼
                          Uncertainty Radar   Self-correcting twin        explain (facts → template / local LLM → number validator)
                                   │          (drift, guarded refit)                          │
                                   └───────────────► FastAPI + WebSocket ◄──────────────────┘
                                                              │
SHAP baseline (LightGBM) ─ comparison only ────────────────►  React / Three.js dashboard
```

## Modules (`backend/causaltwin/`)

| Package | Responsibility |
|---|---|
| `simulator/` | 14-variable factory line, ground-truth lagged DAG (`spec.py` is the single source of truth), correlation traps, hidden confounder, faults, hard interventions, fork/rollout with shared noise, missing observations and operating states |
| `ingestion/` | CSV/Parquet + event logs → fixed-rate frames → DuckDB store; `discovery/data.py` splits at gaps (`clean_segments`) so lags never span missing data |
| `discovery/` | Own PC1+MCI (`own_pc.py`), PCMCI+ (`pcmci.py`, tigramite), PC (`pc.py`, causal-learn), ensemble, bootstrap stability, operator constraints, `evidence.py` (Uncertainty Radar) |
| `scm/` | Ridge-quadratic mechanism per node (`model.py`), bootstrap bands and refutation checks (`uncertainty.py`), `selfcorrect.py` (outcome log, drift, guarded refit, version history) |
| `whatif/` | `do(X=x)` propagation (`engine.py`), direct/indirect effect routes (`effects.py`), time-to-act (`timing.py`), failure time machine (`timemachine.py`) |
| `recommender/` | Grid and pair search, minimum cost subject to P(failure) < threshold, ineffective-variable report, side effects; verdicts `feasible` / `no_safe_intervention` |
| `safety/` | `limits.py` (operating limits) and `guardian.py` (APPROVED / WARNING / REJECTED / HUMAN_REVIEW; rejected plans are not executable) |
| `experiments/` | Causal Experiment Lab: expected-information-gain ranking of safe experiments between competing fault hypotheses |
| `baseline/` | LightGBM + SHAP; recommends the top actionable SHAP feature |
| `explain/` | Facts builder, deterministic templates, optional llama.cpp runtime, number validator, post-mortem attribution, Q&A |
| `evaluation/` | Graph metrics, verification in the true simulator, benchmarks (discovery, recommendations, SCM validation, early warning, Tennessee Eastman) |
| `api/` | FastAPI app (`main.py`), `TwinService` (state, rolling discovery, incident handling), config, PDF report |

## Data flow in the live demo

1. `TwinService.train()` simulates a failure history (`twin.history_seed`, 30 episodes), learns the graph, fits the SCM and trains the SHAP baseline. The model is cached on disk (about 15 s on first launch).
2. `/simulate/start` streams one step per simulated minute into a ring buffer and over `/ws/stream`. A rolling-window discovery run emits graph-diff events.
3. When the smoothed failure probability crosses `simulator.alert_probability`, an **incident** is created: post-mortem attribution, recommendations (reviewed by the Guardian), baseline recommendation, timing, explanations.
4. `/verify` applies a recommendation to a **fork of the true simulator** and compares it with doing nothing under common random numbers; the outcome is recorded in the model registry (drift tracking). Recommendations the Guardian rejected return HTTP 409.
5. `/lab/analyse` and `/lab/run`, `/timemachine`, `/uncertainty` and `/model/versions` read the same live state.

## Design decisions worth knowing

- **The LLM never computes.** The engine produces a `facts` object; the explainer only phrases it. Every number in LLM output must appear in `facts`, otherwise the template text is used. In this checkout no GGUF model is installed, so the template path is what runs (see CAUSAL_VALIDATION.md and EVALUATION_REPORT.md).
- **Predicted vs verified is always labelled.** Model forecasts carry a `predicted` tag; only simulator outcomes are `verified`.
- **Guardian blame logic.** Limits already broken by the fault are not blamed on the fix; only violations the plan itself causes reject it.
- **Conservative self-correction.** Drift needs 5 recorded outcomes with large, mostly one-sided errors; a refit is accepted only if it beats the old model on held-out recent rows.
- **Frontend** (`frontend/src`): React 18, Vite, Tailwind, Zustand, React Flow, Recharts, React Three Fiber. Pages are lazy-loaded; each fetch has loading, error and empty states; a single `useFetch` hook is used by the newer pages.

## Frontend routes

`/app/overview`, `/app/graph`, `/app/whatif`, `/app/compare`, `/app/postmortem`, `/app/evidence` (Uncertainty Radar + model versions), `/app/safety` (limits + Guardian review), `/app/lab` (Experiment Lab), `/app/timemachine`, `/app/metrics`, and `/twin` (3D factory).

## Deployment

`docker-compose.yml`, two Dockerfiles and an nginx config exist but **have not been built here** (no Docker on the authoring machine). The supported, tested path is the local Python + npm route in README.md.

## Explanation and question layer

`explain/intents.py` (sentence → validated intent) → `explain/qa.py` and the service (engine calls) → answer. `explain/diagnosis.py` builds the structured report (Pydantic). `explain/narrator.py` runs a local transformers model on demand; `check()` accepts its paragraph only if numbers and variables are in the facts, the recommended change and predicted risk are stated in percent, and there is no markdown, currency or truncation. Incident detection never waits for the model. Settings: `llm.hf_model_path`, `llm.adapter_path` in `config.yaml`; empty path disables it.

Generation has a 60 s time limit (`Narrator.max_seconds`, model loading excluded); a timeout, error, missing file or rejected text all show the deterministic template. All orchestration is plain Python behind FastAPI.
