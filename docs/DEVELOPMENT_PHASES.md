# Development phases

CausalTwin was built in six phases. The names below are fixed. **The phases are reconstructed milestones that group the existing code by theme.
They are not historical Git history:** this repository was first initialised on 2026-12-07 and its six commits were all created on that day, with their
real creation timestamps. Nothing here is back-dated, and no commit date should be read as the date the work was done.

## How the six commits were assembled

- Every tracked file is added exactly once, in its **final form**. Nothing was reconstructed or edited to look earlier than it is.
- The code is strongly interconnected (for example `backend/causaltwin/api/service.py` imports every engine, and `frontend/src/App.tsx` imports every page).
  A glue file is placed in the phase that introduces its layer (the backend API in Day 2, the app shell in Day 1). Consequently **intermediate commits are thematic
  groupings and are not individually runnable or testable snapshots**. Only the Day 6 commit (the complete tree) is the tested, working application.
- Large local assets are not committed: `data/` (generated caches, the DuckDB store, the optional Tennessee Eastman files) and `models/` (language-model weights and adapter) are
  listed in `.gitignore` and are regenerated or downloaded as described in [INSTALLATION.md](INSTALLATION.md).

## Mapping

| Phase | Milestone | What it contains (by directory) |
|---|---|---|
| Day 1 | Initial project architecture and foundation | Design system (`DESIGN.md`, `docs/ui-audit.md`, `docs/design-references.md`); packaging and tooling (`pyproject.toml`, `config.yaml`, Dockerfiles, `docker-compose.yml`, `.github/workflows/ci.yml`, install and run scripts); backend skeleton (`api/config.py`, `ingestion/`); frontend foundation (`package.json`, Vite / TypeScript / Tailwind configuration, app shell `main.tsx` + `App.tsx`, `lib/`, `state/`, UI primitives, Overview, Metrics and the dashboard pages that only display backend results); test fixtures |
| Day 2 | Industrial simulator and backend | `simulator/` (ground-truth DAG, mechanisms, faults, sensors, scenarios, interventions), machine hierarchy registry, multi-machine runtime service, FastAPI application and WebSocket stream (`api/main.py`, `api/service.py`, `twin.py`, PDF report), their tests |
| Day 3 | Causal discovery and intelligence engine | `discovery/` (own PC1+MCI, bootstrap, ensemble, constraints, PCMCI+ / PC wrappers), `scm/`, `whatif/`, `recommender/search.py`, `baseline/` (LightGBM + SHAP), `explain/` (facts, templates, validator, local LLM runtime, assistant, equipment knowledge), `memory/` (Causal Fingerprints), `hypothesis/` (Hypothesis Court), `fleet/` (Fleet Causal Diff), `experiments/`, `llm/` training pipeline, discovery / recommendation / LLM evaluation code and saved results, the corresponding dashboard pages and tests |
| Day 4 | Counterfactual reasoning and Safety Guardian | `counterfactual/` (abduction-action-prediction, Preventability Window, Multiverse Rewind), `safety/` (Guardian, limits), `integrity/` (Sensor Truth Check), `recommender/robust.py` and `recommender/constraints.py`, their evaluation code and saved results, the corresponding pages and components (Counterfactual, Compare, Safety, Sensor Integrity, Guardian, robust panel), tests |
| Day 5 | 3D industrial production line and robot simulation | `frontend/src/twin/` (instrumented machine, factory cell, CNC, six-axis robot arm and kinematics, conveyors, inspection station, reject bin, production-line simulation), `frontend/src/immersive/` (the `/twin` page), `frontend/src/landing/`, 3D-specific unit tests and Playwright specs, the headed-Chrome verification scripts and their screenshots (`docs/robot-verification`, `docs/line-verification`, `docs/site-verification`), industrial asset and architecture notes, GPU performance report |
| Day 6 | Testing, optimization and final integration | Remaining Playwright specs and configuration, performance work (latency profiling and benchmark scripts), security and dependency reviews, Docker verification, the README and the architecture / methodology / evaluation / API documents, testing and limitation reports, demo scripts, the historical notes in `docs/history/` |

## What this is not

- It is not a record of when features were written or in which order. The project directory had no Git history before 2026-12-07.
- It does not claim that each commit builds or passes tests by itself; see above.
- A later, seventh commit adds the project logo, screenshots, the recorded GIF and the interactive README for publication. It is not one of the six phases.
