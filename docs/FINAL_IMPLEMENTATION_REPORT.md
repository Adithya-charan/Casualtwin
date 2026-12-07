# Final implementation report

## CURRENT STATUS (2026-12-07) — supersedes the earlier sections below, which are kept as dated history

| Category | Items |
|---|---|
| **Fully implemented and verified** | Simulator with ground-truth DAG, faults, interventions (pytest); causal discovery, SCM, What-If, counterfactual / Preventability / Multiverse, recommender, Safety Guardian, sensor integrity, fingerprints, hypothesis court, fleet diff (pytest 264 passed; evaluation figures in EVALUATION_REPORT.md); multi-machine backend M-01..M-03; natural-language assistant (57 API-level tests, 2 Playwright specs, vitest); landing page and `/twin` showing the robotic production line (Playwright 38/38 and headed Chrome on the RTX 3050); robot pick-and-place and production line (input conveyor, robot, CNC, inspection PASS/FAIL, output conveyor, reject bin; attachment gap 0 mm in headed Chrome); Docker build and run (earlier image, see below) |
| **Implemented but partially verified** | RTX 3050 frame rate (35-57 fps in three single-sample runs; no GPU utilisation / VRAM); Docker image (built and run before the latest frontend changes; not rebuilt); local LLM narrator (optional adapter at checkpoint 40 of 248 planned steps; template text is the default); one intermittent R3F console error was fixed with a null-safe event manager and is supported by passing runs, not proven absent |
| **Not implemented** | Authentication; hosted deployment; demo video; Fleet 3D mini-machines; preventability event timeline with real markers; real PLC / plant integration (none exists, all data is simulated) |
| **Blocked by environment** | None outstanding. (Earlier blockers, the Windows per-app GPU preference and a full C: drive, were resolved.) |
| **Remaining security advisories** | Six development-tooling npm advisories (vite, esbuild, vitest, tinypool, @vitest/mocker, vite-node), deferred because the fixes are major-version upgrades; Python audit clean; see DEPENDENCY_AUDIT.md |

Final regression: pytest 264 passed; ruff and mypy (98 files) clean; tsc clean; vitest 42/42; build OK; Playwright 38/38 (45.4 min). Details, the failures found on the way and their causes: TESTING_REPORT.md.

Known performance finding: `POST /constraints` re-runs discovery and takes 25-70 s per call on the authoring laptop.

---

# History: earlier reports (superseded; statements such as "Docker not done", "RTX 3050 not measured" or "production line not built" no longer hold)

## Industrial digital-twin pass (earlier report)

## What changed
- **3D cell:** `frontend/src/twin/context/{contextMap.ts,ContextScene.tsx}` add a CNC machining centre, a six-axis robot arm, a conveyor with illustrative moving products and safety barriers, all procedural. `twin/panels/ContextInspectionPanel.tsx` shows an honest card for them. New camera presets (Cell Overview, CNC, Robot, Conveyor) in `twin/componentMap.ts`; a "context" toggle in `components/TwinViewport.tsx`.
- **Hierarchy panel:** `components/MachineHierarchy.tsx`, shown left of the 3D view on screens ≥1536 px.
- **Shell:** `App.tsx` groups the sidebar, adds a breadcrumb bar and sets `document.title` per page.
- **Landing:** `landing/Landing.tsx` hero headline and button labels.
- **Earlier in this work:** Safety Guardian verdict surfaced on Compare/Assistant/Overview (display only; Guardian rules untouched), current benchmark wording (78% vs 0%), docs corrections.

## What is real and what is not
- Only **Machine M-01** has simulated telemetry (13 variables, from the simulator). CNC, conveyor and barriers are drawn for context and are labelled "Visual context · no simulated telemetry". Their motion is decorative.
- No PLC, real sensor or maintenance integration exists. Everything runs on simulated data.
- No algorithm (discovery, SCM, counterfactual, recommender, Guardian) was changed in this pass.

## Verification (run once at the end)
- `pytest`: all 192 tests pass. `ruff`: clean. `mypy`: clean (94 files).
- `tsc --noEmit`: clean. `npm run build`: succeeds (large 3D chunks warn about size).
- Browser: all 16 routes load with real content; breadcrumbs, titles and group nav checked; context-object selection and inspection panel checked; labels fixed to a readable size.
- Not verified: frame rate on the target RTX 3050 (the in-app browser uses software rendering and showed the low-FPS prompt); Docker; mobile layouts beyond the existing responsive behaviour.

## Not done / limits
See the status table in `history/IMPLEMENTATION_GAP_AUDIT.md`: per-page redesigns beyond the shell, a real-value preventability event timeline, collapsible regions, Fleet 3D mini-machines, frontend lint/unit tests.

---

# Final feature checklist (completion pass, 2026-12-06)
This section supersedes the counts above (now 207 backend tests, 13 vitest tests, 28 Playwright tests; see `TESTING_REPORT.md` Pass 6).

| Area | Status | Evidence / caveat |
|---|---|---|
| Simulator, ground-truth DAG, faults, interventions | Done | backend tests |
| Causal discovery (own PC1+MCI, bootstrap, constraints) | Done, modest accuracy | F1 0.28-0.31 benchmark; live graph recall 0.10-0.14 |
| SCM, What-If, counterfactual, recommender, Guardian | Done | 78% vs 0% prevented on 41 simulated incidents (SHAP 0% specific to 3 training seeds) |
| Sensor integrity, failure memory, hypothesis court, fleet diff | Done | see EVALUATION_REPORT.md for each measured result and weakness |
| Preventability Window / Multiverse | Done | live fast faults usually report the window closed |
| Multi-machine backend (M-01, M-02, M-03 own runtimes) | Done | e2e covers start, scoping, independent faults; M-02/M-03 are the same simulated factory with another seed |
| 3D factory with several machines | Partial | detailed telemetry-driven M-01 (or selected machine) plus distinct labelled models for M-02/M-03 with backend status; selecting one opens an inspection card and can switch the dashboard (Playwright-tested); no per-model sensor telemetry or fault localisation |
| Machine selection, scoped pages | Done | top-bar selector, `?machine=` scoping |
| 2D fallback, adaptive quality | Done | automatic low-quality and 2D prompt |
| Runs without GPU / local LLM / model files | Done | clean-start check in TESTING_REPORT Pass 6 |
| Local LLM narrator | Optional, partial | adapter is checkpoint 40 of 248 planned steps; template text is the default |
| Installation scripts, demo guide, troubleshooting | Done | `scripts/setup.*`, `scripts/run.*`, `docs/INSTALLATION.md`, `docs/COMPETITION_DEMO_GUIDE.md` |
| Demo rehearsal + reset | Done | `scripts/demo_rehearsal.py`, top-bar Reset |
| RTX 3050 rendering measurement | Not done | needs Windows per-app GPU preference (a system setting) |
| Docker, hosted deployment, demo video | Not done / unverified | compose edited but never built |
| Authentication | Not done | loopback binding only |
| Dependency audit (pip-audit, npm audit) | Not run | needs network/tool installation approval |
