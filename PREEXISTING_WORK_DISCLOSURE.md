# Pre-existing Work and Third-party Disclosure

## Original work in this repository

Written for this project (with an AI coding assistant working under the author's direction): simulator, ingestion, own PC1+MCI discovery, ridge-quadratic SCM and own refutation checks, what-if engine, recommender, Safety Guardian, Uncertainty Radar, self-correcting registry, Failure Time Machine, Experiment Lab, evaluation scripts, FastAPI service, React/Three.js dashboard, documentation. The specification is in CLAUDE.md; the visual system is in DESIGN.md.

## Existing before the current upgrade phase

The core pipeline (simulator → discovery → SCM → what-if → recommender → SHAP baseline → explanation layer → API → dashboard with 3D twin) and the benchmarks in README.md predate this phase. The upgrade phase added: missing-data and operating-state simulation, insufficient-evidence handling, direct/indirect effects, `no_safe_intervention` verdicts, the Safety Guardian and limits, the Uncertainty Radar, model versioning and drift, the Time Machine, the Experiment Lab, the pages and endpoints for them, the validation scripts (`scm_validation`, `early_warning`), confidence intervals in the recommendation benchmark (completed and reproduced), and the documents in this folder.

## Third-party software and data

| Item | Use | Licence / source |
|---|---|---|
| NumPy, pandas, SciPy, scikit-learn | simulation, statistics | BSD |
| LightGBM, SHAP | correlation baseline | MIT |
| tigramite | PCMCI+ reference method | GPL-3.0 |
| causal-learn | PC reference method | MIT |
| FastAPI, Uvicorn, Pydantic, DuckDB, PyArrow, ReportLab, httpx | API, storage, PDF | MIT/BSD/Apache-2.0 (ReportLab BSD) |
| PyTorch, transformers, peft, bitsandbytes | QLoRA fine-tune (not completed); partial adapter used for the diagnosis paragraph | BSD/Apache-2.0/MIT |
| Qwen3-0.6B | base model for the unfinished fine-tune, whose partial adapter writes the diagnosis paragraph; ungated | Apache-2.0 |
| React, Vite, Tailwind, Zustand, Framer Motion, React Flow, Recharts, Three.js, React Three Fiber, drei, dagre, lucide-react | dashboard | MIT |
| Tennessee Eastman (Rieth et al.) | published Tennessee Eastman simulation benchmark (not plant data) | Harvard Dataverse doi:10.7910/DVN/6C3JR1 |
| Downs & Vogel (1993) | Tennessee Eastman process description | literature |
| PCMCI/PCMCI+ (Runge et al.), PC (Spirtes et al.), SHAP (Lundberg & Lee) | methods we re-implement or compare against | literature |

Not installed or not used in the tested environment: DoWhy, EconML, llama-cpp-python. The own PC1+MCI is our implementation of the published idea, not tigramite's code. The refutation checks are our own.

## Hard rules honoured

No hosted LLM or ML API is called; no API key, token or secret is required; models are ungated open weights; the project's own data are synthetic; the Tennessee Eastman benchmark is third-party simulation data, not plant data.

## Known gaps

CausalExplain-0.6B is not fully trained (partial adapter, step 40 of 248; no GGUF). Narrator evaluation (see EVALUATION_REPORT.md) uses only template-generated cases. Docker images were not built; no hosted deployment; no demo video.
