> **Historical development notes (not current status).** Written during the 2026-12 work; the test counts, "not done" lists and open items below describe the project at that time. For the current state see `../TESTING_REPORT.md`, `../FINAL_IMPLEMENTATION_REPORT.md` and `../KNOWN_LIMITATIONS.md`.

# Transformation progress

Done and verified in the browser/tests: grouped navigation + breadcrumbs; landing copy; context models for 10 equipment types; top/isometric views, zoom buttons, overview camera; hierarchy panel; Guardian verdict consistency (Compare/Assistant/Overview); tests: 192 backend pass, ruff, mypy, tsc, build (re-run after the last changes: tsc and build only).
Not done: see ../KNOWN_LIMITATIONS.md. Gap table: IMPLEMENTATION_GAP_AUDIT.md (same folder).
Next priorities: (1) fault → component highlight demo check end-to-end, (2) button audit per page, (3) `/preventability/live` polling review, (4) LOD / equipment search, (5) measure FPS on the target laptop.

## Fault-highlight check (coolant degradation, run in the browser)
Verified live: Break the System → "coolant degradation" injected; sensor values moved (coolant pressure fell to about 3.0 bar, temperature rose, risk 35% → 92%); P1 alarm appeared; after about 30 s the alarm read "Root cause: Coolant Pressure (96% of the risk)"; the Cooling System component was tagged "Root cause" with coolant_pressure and "Fix: −53 pts risk"; Fault Location preset opened that component.
Fixed: the "Fault Location" preset was a fixed motor camera. It now selects the root-cause component (from `rootCauseVar` → `componentOfVariable`). Sensor and causal-path labels were far too large at close range; sensor labels are now fixed-size and path labels scaled down.
Not verified: Guardian verdict card, counterfactual and Assistant steps of the 24-step demo in this run.
Open observation (backend-defined, not changed): at 92% risk the header shows "Window closed" while the risk card shows "Time to failure 22 min" and "Act within 5 min". These come from different calculations (preventability window vs timing forecast) and read as contradictory; needs a wording fix, not a threshold change.

## Factory redesign pass
Rebuilt the 3D plant as a compact connected facility (see INDUSTRIAL_ASSET_INVENTORY.md): new layout with zones A–I plus the instrumented machine M-01 in the centre; machines scaled up and detailed; building shell and infrastructure added; "context" wording removed from 3D labels, toolbar and panels (honest "visual-only, no telemetry" wording kept); default view is a Factory Overview framing the whole plant; Top/Isometric/zoom retained; selection, inspection, hierarchy and fault highlighting unchanged. Verified: tsc, production build, browser renders (overview, CNC close-up). Not verified: frame rate on the RTX 3050 (see KNOWN_LIMITATIONS.md); robot/conveyor/press close-up cameras were reasoned from geometry but not re-inspected visually.

## Performance optimisation pass
- Diagnosed the ~1 FPS pane reading as animation-frame throttling on Intel Iris Xe, not an RTX 3050 result.
- Added static-geometry batching, distance LOD for small parts, progressive zone loading, shadow/pixel-ratio limits, and a performance monitor panel.
- Verified: `tsc --noEmit` clean, `npm run build` succeeds, panel renders in the browser pane (218 draw calls, 32,466 triangles at overview, Intel Iris Xe), close-up CNC view still shows detail.
- Not verified: RTX 3050 numbers (instructions in KNOWN_LIMITATIONS.md); frontend unit tests were not re-run in this pass.

## Completion-mission pass 1 (2026-12-06)
Done:
- Baseline: 192 backend tests passing before changes; 193 after.
- Preventability wording: `PreventableChip` now distinguishes `already_late` ("Failure level reached") and `too_late` ("No single safe fix left") instead of one "Window closed"; tooltips explain that "Act within N min" is a separate timing model for the recommended change. Backend thresholds and calculations unchanged.
- `/preventability/live` polling: one in-flight request at a time, paused while the tab is hidden (still every 6 s while visible).
- Overview "Analysing root cause" stuck state: placeholder now shows analysing / taking longer than expected with a Retry button / "No recommendation produced" / "No action needed" depending on real state.
- Assistant: added a Guardian intent that quotes the backend verdict verbatim (verified live: HUMAN_REVIEW, not executable) + regression test.
- Diagnosis latency traced to local LLM generation (see TESTING_REPORT.md); narration cache added.
- Live fault -> diagnosis -> recommendation -> Guardian -> assistant sequence exercised through the API and the Overview page.
Not done (still open): per-page button audit, multi-machine backend hierarchy, machine inspection beyond M-01, additional departments/machines
from the mission brief, Front/Side views and equipment search, WebXR, Docker/deployment verification, security review, bundle-size reduction,
Playwright/frontend tests, docs 5-9 of the requested list (PROJECT_ARCHITECTURE, AI_AND_CAUSAL_ENGINE, DEPLOYMENT_GUIDE are not written).
Next exact task: button/page audit starting with the What-If, Counterfactual and Safety pages in the browser.

## Interactive-control audit (pass 2, 2026-12-06)
Done: audit of What-If, Counterfactual, Safety, Post-mortem, Evidence, Assistant/Ask, Sensor integrity; 8 defects fixed (list in TESTING_REPORT.md);
vitest (9 tests) and Playwright (5 tests) added and passing; backend 193 passing; build and ruff clean.
Not done: click-testing of Compare, Court, Fleet, Lab, Memory, Causal Graph (constraints), Metrics, Time Machine, Verify in simulator, Diagnose buttons,
Refit confirm, Restore defaults; Overview/Preventability controls were only covered in pass 1; no replay/timeline control exists on the Counterfactual page
(the Time Machine page was not audited); "Compare scenarios" does not exist as a feature on What-If.
Next highest-priority mission: finish click-testing the unverified pages above (Causal Graph constraints, Compare/verify, Court, Fleet, Lab) with Playwright specs,
then the multi-machine backend hierarchy so more than M-01 can be inspected.

## Pass 3 — remaining pages click-tested (done)
23 Playwright tests cover every sidebar page's meaningful controls; 4 real defects fixed (graph blank after constraint, `/fingerprints` 500, Court save and Reset machine confirmations). Full regression green (see TESTING_REPORT.md). Next: multi-machine backend hierarchy.

## Multi-machine backend hierarchy (started)
Added `backend/causaltwin/hierarchy/` — one backend source of truth for Factory → Zone → Machine → Component → Sensor, built from the simulator's `VARIABLES` and cross-checked by a test against `frontend/src/twin/componentMap.ts`. Endpoints: `GET /hierarchy`, `GET /hierarchy/machines/{id}` (404 for unknown ids). The Fleet endpoint now takes its machine ids from the same registry.
- `M-01` is the only `live_simulator` machine (live stream, alarms, recommendations).
- `M-1…M-5` are `simulated_comparison` batch simulations used by Fleet Causal Diff; they are not M-01 and have no live telemetry.
- Verified: backend `pytest` (198 tests incl. 4 new), `ruff`, `mypy`.
- Not done yet: a frontend consumer (machine picker / hierarchy tree), per-machine live twins (the service still monitors one machine), and visual-only factory equipment is not in the registry.

## Multi-machine runtimes (done, simulated only)
- `TwinService.spawn_machine` creates an additional simulated machine that **shares the trained model** (twin, SHAP baseline, language models, one incident library) but has its own simulator seed, rolling history, graph window, faults and incidents. Live-capable machines: `M-01` (starts with the service), `M-02`, `M-03` (started on demand; capped at three because each stream costs CPU).
- API: `GET /machines`, `POST /machines/{id}/start` (idempotent), `POST /machines/{id}/stop`; every existing endpoint and `/ws/stream` accept `?machine=`. An unstarted machine answers 409, an unknown one 404 — never a silent fallback to `M-01`. `/fleet` stays line-wide (its own `machine` parameter names the perturbed comparison machine). `/ask` and `/diagnosis` answer for `M-01` only and return 422 for other machines instead of mislabelling.
- Frontend: a Machine selector in the top bar starts the chosen machine, remembers it for the tab (`sessionStorage`) and reloads, so no store, fetch or stream mixes machines.
- Defects found and fixed while doing this: `/fleet?machine=M-3` collided with the new scope parameter (returned 404 — caught by the full e2e run); Pause/Start button relied on a WebSocket event instead of the response it already received.
- Verified: backend `pytest` (202), `ruff`, `mypy`; vitest (13); Playwright (25) incl. select M-02 → one start, scoped requests, fault on M-02 leaves M-01 untouched.
- Fleet page now has a "Live machines" panel: per-machine started/running state, failure risk, step, incident and active faults straight from `GET /machines` (polled every 5 s, paused when the tab is hidden), with Start-and-open / Open buttons. Covered by a Playwright test. The 3D scene still shows one machine.

## Per-machine models and machine-aware assistant (done)
- `spawn_machine` now trains each extra machine on its own simulated failure history (history seed offset per machine): own causal graph, SHAP baseline, simulator and incidents; language models and the incident library stay shared. First start ~30 s, cached afterwards; the UI says so while it starts.
- Assistant (`/ask`) and `/diagnosis` answer for the selected machine and say which machine they refer to; a question naming a different machine is clarified, never answered for the wrong one (the earlier 422 guard was removed).
- Not done: side-by-side 3D view of several machines (the scene draws one machine; the Fleet page shows the others as status cards).

## Diagnosis latency and GPU performance (done, measured)
- Profiled the full diagnosis pipeline with repeats (`scripts/profile_diagnosis.py`). On AC power: causal analysis 4.9 s (was 7.0 s before the SHAP-importance cache), warm LLM narration 13 s (was ~22 s at 10 tok/s before merging the LoRA adapter; now 16 tok/s on the RTX 3050 via CUDA), cache-miss diagnosis ~18 s, cache hit ~5 s. Determinism, thresholds, Guardian behaviour and the template fallback are unchanged; regression tests added.
- Rendering measured in headed Chrome (`frontend/scripts/bench_render.mjs`): ~61 FPS (display-limited) in every scene on the **Intel Iris Xe** with 52–218 draw calls and ≤ 33 k triangles; no rendering change was justified. The RTX 3050 was **not** measured (Chrome kept choosing the integrated GPU and changing the Windows per-app graphics setting was declined).
- Full regression green: pytest 207, ruff, mypy, tsc, vitest 13, build, Playwright 27/27.
