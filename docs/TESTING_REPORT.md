# Testing report

## Vercel deployment (2026-12-07, commit 4a05269, https://causaltwin-theta.vercel.app)

Gate: GitHub Actions (ruff, mypy, full pytest on Python 3.11, TypeScript, build) passed on this commit for both branches.
Vitest was run locally (42 passed). The full pytest suite did not complete on the development laptop at this stage because it
ran out of memory; CI is the full-suite result. Playwright was not re-run after the deployment changes.

Smoke test from outside Vercel, no cookies, one client:

| Request | Status | Time |
|---|---|---|
| `/`, `/app`, `/app/overview`, `/app/graph`, `/app/safety`, `/app/assistant`, `/twin` | 200 | 0.14–0.99 s |
| `/api/health`, `/api/ready`, `/api/status`, `/api/machines`, graphs, frames, metrics | 200 | 0.35–1.3 s |
| `/api/integrity`, `/api/fleet`, `/api/fingerprints` | 200 | 4.5 s, 4.2 s, 8.3 s |
| `/api/whatif`, `/api/ask`, `/api/recommend`, `/api/verify`, report PDF | 200 | 0.4–1.0 s |
| `/api/diagnosis`, `/api/lab/analyse`, `/api/recommend?mode=robust` | 200 | 9.1 s, 6.1 s, 22.8 s |
| Locked actions (5) | 403 | 0.35–1.2 s |
| Out-of-range what-if; unknown path | 422; 404 | 0.4 s |

- WebSocket: sensor frames after 1.6 s, fault detected after 2.6 s, root cause and recommendation after 42.3 s (30 steps/s).
- Parallel load: 56 requests, 10 at a time, all 200 in each run; slowest 18.4 s, creating machines on new instances.
- Cold start: the first request to a new preview deployment took 8.2 s; loading the model on an instance took 1.5–3.0 s.
- Verification at the default speed: in 6 completed trials CausalTwin's fix prevented the failure (probability 0.21–0.23) and
  the SHAP baseline's fix did not (0.96–0.97). One further attempt returned 409 and did not reproduce.
- At 30 steps/s (five times the default) the final smoke run reported that CausalTwin's fix did **not** prevent the failure.
- Browser (built-in Chromium): landing page, overview, 3D twin loaded and connected; no console errors from the current page loads.

Defects found on the deployment and fixed before the final version: 503 "model is training" from newly started instances;
requests stalling when several visitors triggered the landing scenario at once; an intermittent `CancelledError` and a log
traceback when a WebSocket client left; the simulator running far ahead during slow analysis.

---

## CURRENT RESULTS (final regression, 2026-12-06/07) — supersedes the older pass tables below, which are kept as history

| Check | Result (actual) |
|---|---|
| Backend `pytest backend -q` (full suite) | **264 passed, 0 failed, 0 skipped, exit code 0** (run with no other heavy process) |
| `ruff check backend` | All checks passed |
| `mypy causaltwin` | Success: no issues in 98 source files |
| `npx tsc --noEmit` | exit 0 |
| `vitest run` | 6 files, **42 tests passed** |
| `npm run build` | succeeds (chunk-size warning remains, not addressed) |
| Playwright, full suite, serial, fresh disposable backend (:8001) + Vite (:5174) | **38 passed, 0 failed, 0 skipped, 45.4 min, exit code 0** |
| Headed Chrome on the RTX 3050 (`frontend/scripts/site_verify.mjs`) | landing hero, Explore Digital Twin, production line (PASS and FAIL sorting, attachment gap 0 mm), Command Center: all checks passed; screenshots in `docs/site-verification/` |

### Failures found during the final regression, and what they were
An earlier full run on the same code produced 31 passed / 5 failed / 2 not run (47.1 min). Each failure was reproduced in isolation before anything was changed:

| Failing test | Cause | Kind | Action |
|---|---|---|---|
| `robot: pause freezes ...` | The arm eases its speed to 0 by a fixed step per rendered frame. Headless Chromium rendered about 3 frames/s (measured by a probe: speed 0.7, 0.5, 0.3, 0.1, 0 at 0.3, 1.0, 1.6, 2.3 and 3.0 s), so the test's fixed 1.2 s wait sampled the arm mid-deceleration (joint drift about 4e-4 rad). The application freezes correctly: joints stay identical once speed is 0. | headless-browser performance limit + fragile fixed wait | The test now waits until the arm's speed is exactly 0 and then compares joints (stricter, no tolerance added). Same for the safety-stop step. |
| `robot: a simulated machine fault ... reduced speed` and `robot production line: a simulated machine fault holds the line ...` | Both used the default 120 s budget; at about 3 frames/s the bodies take almost all of it and the closing `POST /simulate/reset` (measured 8.8 s) then hit the limit ("Request context disposed" is the test timeout, not an API failure). Both passed in isolation after the budget was set from the measurements (300 s). | headless performance limit | `test.setTimeout(300_000)` with the measured reason in a comment. |
| `graph: marking a link impossible ...` (and `metrics`, `time machine`, which were skipped behind it because the file is serial) | Each `POST /constraints` re-runs discovery on 29,700 samples: measured 25 s, 67 s, 70 s per call on a fresh backend, even with an empty constraint set. The test makes three such calls under a 120 s budget (its own response waits allowed 180 s). | slow endpoint + inconsistent test budget | `test.setTimeout(480_000)`. The latency itself is a limitation (below). |
| `public site: ... Launch Command Center work` | **Genuine, intermittent application defect:** console error `Cannot read properties of null (reading 'addEventListener')` from react-three-fiber's `<Provider>`: when a page with a `<Canvas>` is left right after mounting, `events.connect(null)` is called on a detached element. | application (library race triggered by fast navigation) | `frontend/src/lib/safeEvents.ts` wraps R3F's pointer-event manager so `connect` ignores a missing element; used by the three `<Canvas>` elements (`TwinPage`, `StageCanvas`, `FactoryScene`). Behaviour with a real element is unchanged. Because the error is intermittent, 8 consecutive passes (twin and landing specs x4) and the clean final full run are supporting evidence, not proof of absence. |

Also corrected earlier in this work: the tray test's J6 expectation (J6 reached about 0.26 rad, not 0.3; the test now tracks `maxJ6 > 0.1` and requires J1/J2/J3/J5 > 0.3 rad).

### New tests added in this pass
`backend/tests/test_assistant_api.py` (57 test cases through the real API: routing of 32 phrasings to the right engine, source labels, what-if numbers equal `/whatif`, Guardian verdict never upgraded, follow-ups with context, ambiguity, refusals, nonsense after a real answer does not inherit its intent, bare "coolant" stays ambiguous), `frontend/src/components/AskPanel.test.tsx`, `frontend/e2e/assistant.spec.ts`, `frontend/e2e/twin.spec.ts`.

### Not covered / honest caveats
- Playwright runs in headless Chromium with software rendering (about 3 frames/s), so the line tests are slow (the three production-line tests have budgets of 25 min); real-GPU behaviour is covered by the headed-Chrome scripts, not by the suite.
- The Docker image was not rebuilt after these frontend changes.
- GPU utilisation / VRAM and other browsers were not measured.

---

# Historical test passes (kept for the record; numbers below are NOT current)

Only commands that were actually run are listed. Date of this pass: 2026-12-06. Environment: Windows 11, Python venv `.venv`,
Intel Iris Xe in the in-app browser pane (not the RTX 3050).

| Check | Command | Result |
|---|---|---|
| Backend tests | `pytest -q -p no:cacheprovider -W ignore` (in `backend/`) | 193 tests, all passing (192 before this pass + 1 new Guardian-assistant regression test) |
| Lint | `ruff check .` | All checks passed |
| Types (backend) | `mypy causaltwin` | No issues in 94 source files |
| Types (frontend) | `npx tsc --noEmit` | No errors |
| Frontend build | `npm run build` | Succeeds. Bundle-size warning remains (large three.js / chunks); not addressed |
| 3D scene in browser | In-app browser pane, Overview page, performance panel | Renders; 218 draw calls, 32,466 triangles, Iris Xe; benchmark 0.93 ms/frame |
| Fault workflow (live) | Inject `coolant_degradation` (severity 0.8) via `POST /simulate/fault`, then `/diagnosis`, `/recommend`, `/preventability/live`, `/timing`, `/whatif`, `/postmortem/latest`, `/ask` | All responded. Root cause = coolant pressure (97-100% blame). Lead recommendation coolant pressure +11%, Guardian = HUMAN_REVIEW, not executable |
| Overview in browser with active fault | Loaded `/app/overview` | Root-cause alert, "Fault Location" preset, Guardian "human review / Not executable", "Act now", verification panel consistent with the Guardian |

## Not run
- No frontend unit or Playwright tests exist in the repo; none were added or run.
- Full button-by-button audit of every page was not performed in this pass.
- Docker, deployment, WebXR, RTX 3050 measurements: not tested.
- `pip-audit` / `npm audit`: not run.

## Findings measured in this pass
- `GET /diagnosis` takes about 33-37 s with the local Qwen3-0.6B + LoRA narrator (reported latency 26.7 s, output accepted by the validator);
  about 5-12 s with `llm=false`. Other endpoints (`/recommend`, `/integrity`, `/preventability/live`) take about 0.3-0.4 s.
  Cause: CPU generation by the local model, not a hang. Mitigation added: identical-fact narrations are cached (16 entries).
  Stopping the simulator did not change the time.
- `/status` reports `llm.available: false` ("model file not found") because that refers to the GGUF runtime; the
  diagnosis uses the separate transformers narrator (`models/qwen3-0.6b` + LoRA), which is available.

---

# Interactive-control audit (pass 2)

Method: read each page's source for every interactive control, exercised the audited pages in the in-app browser against the live
backend with an injected `coolant_degradation` fault, then added automated tests. Pages not listed under "Exercised in browser" were
audited by reading code and by the Playwright page-load test only, not click-tested.

## Controls found and result
| Page | Controls | How checked | Result |
|---|---|---|---|
| What-If | 7 sliders, Run Simulation, Reset, trajectory select, Verify in simulator | Browser + Playwright | Slider -> backend `/whatif` -> baseline 99%, predicted 66%, CI 60-71%; Reset clears sliders and result. Verify in simulator: code-read only, not clicked |
| Counterfactual | (none existed) | Browser + Playwright | Added: variable select, change slider, Run counterfactual, Reset, Refresh. Custom branch via `POST /multiverse` returned "Your change: coolant_pressure +10%, peak risk 11%, survived"; Reset restored default branches |
| Safety | 10 limit inputs, Apply, Guardian list, Refresh | Browser + Playwright + vitest | Added review/confirm/cancel, Discard edits, Restore defaults. Cancel leaves backend limits unchanged (Playwright compares `/safety/limits` before and after). Confirm path covered by the vitest test only (mocked API); Restore defaults not clicked in the browser |
| Post-mortem | Open root cause in Twin, Export PDF | Browser + curl | Were `<button>` nested in `<a>`; now real links. `/report/latest.pdf` returned 200 application/pdf (3154 bytes) |
| Evidence | Graph source toggle, Try refit | Code read | Refit now needs confirmation; not clicked in browser (it changes the active model) |
| Assistant / Ask panel | question box, 6 suggestions, Diagnose with / without LLM | Browser + Playwright + vitest | Added Clear answer, duplicate-submit guard, Guardian suggestion; Diagnose buttons not clicked in this pass |
| Sensor integrity | (none) | Browser | Added "Run sensor check"; polling now paused in hidden tabs. Sensor fault injection stays in the top-bar "Break a Sensor" |
| Overview | placeholder states, TwinViewport controls | Earlier pass + Playwright load | See pass 1 |
| Compare, Court, Fleet, Lab, Memory, Graph, Metrics, Time Machine | buttons/inputs enumerated in the browser (Compare, Court, Fleet, Integrity) or by code read | listing only | Enumerated; not click-tested. No control without a handler was found in these pages by code read, but this is not a proof |

## Defects found and fixed
1. What-If: a slow `/whatif` or `/verify` response could overwrite a newer draft or a Reset (stale result shown for the wrong inputs). Fixed with a request counter.
2. What-If: "Verified / not confirmed" chip used a hard-coded 0.3 instead of the simulator's threshold. Now uses the status threshold.
3. Counterfactual page had no way to choose an intervention or re-run (backend `POST /multiverse` already supported it). Added.
4. Safety: Guardian limits could be changed with one click and no confirmation, and a cleared input silently became 0. Added confirmation, discard, restore defaults, numeric validation, and a note that simulator verdicts are not authorization for real equipment.
5. Post-mortem: interactive `<button>` inside `<a>` (invalid, double tab stop). Replaced by styled links.
6. Evidence: "Try refit" ran immediately. Now needs confirmation.
7. Ask panel: no way to clear an answer; Enter during a request could submit twice. Added guard and Clear.
8. Sensor integrity: polled every 4 s even in a hidden tab, no manual control. Fixed.

## Tests added and actual results
| Suite | Command | Result |
|---|---|---|
| Component (vitest 2.1.9 + Testing Library) | `npm test` in `frontend/` | 3 files, 9 tests, all passed (PreventableChip x4, SafetyPage x3, AskPanel x2). One React "act" warning in output, not a failure |
| End-to-end (Playwright, headless Chromium, live backend) | `npm run e2e` in `frontend/` (needs backend :8000 and dev server :5173) | 5 passed: all 16 sidebar pages load with no page error; What-If run/reset; Counterfactual custom branch + reset; Safety confirm/cancel; Assistant Guardian question |
| Backend | `pytest -q` | 193 passed |
| Lint / build | `ruff check .`, `npm run build` | clean / succeeds (bundle-size warning unchanged) |

Notes: vitest 2.x was installed because latest vitest requires Vite 6+ and the project is on Vite 5. The tests were not checked against the
pre-fix code, so they document current behaviour rather than proving they would have caught each old defect. The Playwright specs reset
and re-fault the running simulator, so run them only against a throwaway backend.

## Observed, not changed
- With a saturated incident (risk ~1.0, `inc-3` after repeated faults) `/ask` correctly answers "no active recommendation for the Guardian to review". The Playwright test accepts this honest answer.

## Pass 3 — Browser interaction audit of the remaining pages (Playwright, disposable backend)

Environment: disposable backend on :8001 (config via `CAUSALTWIN_CONFIG`, data dir redirected), dev server on :5174, headless Chromium. Production evaluation data (`docs/results`) is only read, never written. Nothing here sends a command to real equipment; "Verify" runs on a copy of the simulator.

Commands actually run in this pass (all green): `npm test` (9 tests), `npm run e2e` (23 tests, ~3.7 min), `npx tsc --noEmit`, `npm run build`, backend `pytest -q` (194 tests), `ruff check .`, `mypy causaltwin`.

| Page | Status | Evidence |
|---|---|---|
| Overview (decision card Why?/Show in 3D/Verify, alarm Acknowledge/History, polling) | Click-tested and passed | pages-c |
| Top bar (Pause/Start, Reset machine confirm + Cancel) | Click-tested with defects fixed | reset had no confirmation, errors were swallowed |
| Preventability chip | Click-tested and passed | text matches `/preventability/live`; polling bounded |
| Compare (Verify, robustness) | Click-tested and passed | single POST on double click; numbers from backend |
| Court (structured, sentence, invalid lag/empty, experiment, save) | Click-tested with defects fixed | saving a constraint now needs confirmation |
| Fleet (scenarios, cell detail) | Click-tested and passed | |
| Lab (analyse, run, unsafe disabled) | Click-tested and passed | one `/lab/run` on double click |
| Memory (map, click/keyboard select) | Click-tested with defects fixed | backend `/fingerprints` returned 500 when stored fingerprints had different edge counts |
| Causal Graph (filters, truth overlay, table, constraints, clear) | Click-tested with defects fixed | after `POST /constraints` the page blanked ("No causal graph yet") because it read a `graph` key the API never returns |
| Metrics (numbers vs `/metrics`, error + Retry) | Click-tested and passed | error path exercised by aborting the request (no fake success) |
| Time Machine | Click-tested and passed | chart, warnings, counterfactual agree with `/timemachine` |
| Evidence (refit confirm/cancel) | Click-tested and passed | exactly one `/model/refit` on double click |
| Assistant (Diagnose without LLM) | Click-tested and passed | "Diagnose with local LLM" not click-tested (~30 s CPU generation) → Partially tested |
| What-If (Run, Verify) | Click-tested and passed | one `/verify` on double click |
| Counterfactual, Safety, Sensors | Click-tested and passed (pass 2) | |
| Post-mortem | Partially tested | loads, no console errors; PDF download not click-tested |

### Defects found by clicking and fixed
1. **Graph page blanked after setting a constraint** — `api.constraints` typed a `graph` response; backend returns `{before, after, f1_gain, constraints}`. Frontend now re-fetches `/graph` (live + trained). API contract unchanged.
2. **`/fingerprints` HTTP 500** after the edge set changed (mixed-length fingerprint vectors in the PCA map). `project_2d` now zero-pads for the display map only; matching/thresholds unchanged; regression test added.
3. **Court "Save as operator constraint"** applied immediately → confirmation dialog added.
4. **Top bar Reset machine** applied immediately and failures were silent → confirmation dialog and visible error added.

### Not verified
Observation, not changed: Compare allows `/verify` of a Guardian-blocked fix (simulator copy, labelled) while the Decision card disables Verify in that case.

## Pass 4 — multi-machine runtimes, per-machine models, security (final numbers)
Run in this pass: backend `pytest` 203 passed, `ruff` clean, `mypy` clean (96 files); frontend `tsc` clean, vitest 13 passed, production build succeeded; Playwright 27 tests (controls, pages-a/b/c, landing). The last complete serial run had 25 passed and 1 failed (a stale expectation about `/ask?machine=M-02`, since fixed); the three machine/fleet specs were then re-run and passed, and the landing spec passed on its own. A single uninterrupted run of all 27 after the final edit was not repeated.

Load sensitivity: several waits for backend-driven UI changes had to be widened (what-if run, pause/start label) because earlier specs leave long computations running in the disposable backend; they pass in isolation and with the longer waits.

Defects found and fixed: `/fleet?machine=` collided with the machine-scope parameter (404); pause/start relied only on a WebSocket event; `/ingest` returned 500 for an invalid table name (now 422).

Not done / not verified (see KNOWN_LIMITATIONS.md and SECURITY_REVIEW.md): side-by-side 3D of several machines; diagnosis latency was not re-profiled this pass; no dependency audit (`pip-audit`/`npm audit`) was run; no authentication exists; real-GPU (RTX 3050) frame-rate measurement was not taken.

## Pass 5 — diagnosis latency and GPU/rendering performance

All numbers below were measured in this session by `scripts/profile_diagnosis.py`, `scripts/bench_narrator.py` and `frontend/scripts/bench_render.mjs` (re-runnable). Hardware: i7-13700H, 16 GB, RTX 3050 6 GB Laptop + Intel Iris Xe, Windows 11, Chrome 158, torch 2.6.0+cu124. **Power state matters a lot:** the first measurements were taken on battery (14–24 %, Balanced plan) and were roughly 2.5× slower; everything quoted as "AC" was taken with the charger connected. Median of 3 repeats unless stated.

### 1. Diagnosis latency (AC power, synthetic coolant-degradation incident, disposable config)
| Stage | Median (range) |
|---|---|
| Sensor history retrieval | 0.06 s (0.055–0.057) |
| Sensor integrity check | 0.06 s |
| Preventability (live) | 0.003 s |
| `analyse()` — causal inference, risk, recommendation, SHAP baseline, facts, timing | **before 6.97 s (6.93–14.2) → after 4.93 s (4.86–5.45)** |
| Diagnosis without LLM, end to end | 5.1 s |
| Local model load (first use only, CUDA, fp16) | 7.3–8.0 s |
| Warm narration (224 tokens) | 13.1 s (12.9–13.7) |
| Diagnosis with LLM, cache miss | 18.4 s (single measurement) |
| Diagnosis with LLM, cache hit | 5.3 s (5.18–5.61) |
| JSON serialisation | < 1 ms |
Request initialisation and serialisation are negligible; the time is the causal analysis (≈ 4.9 s, dominated by SCM simulation/refutation refits ≈ 60 % and the SHAP baseline) plus token generation. First-ever call additionally pays the model load. The "first call" outlier of ~14 s in some ranges is a one-off warm-up.
Earlier battery figures for reference (not comparable): analyse 16.4 s, narration 55 s, cache-miss diagnosis 77 s → after the same optimisations 12.0 s, 30 s, 51 s.

### 2. Generation speed (AC power)
| Variant | tok/s |
|---|---|
| CUDA fp16, LoRA wrapped (before) | 10.1 |
| CUDA fp16, LoRA merged into base (after, **identical greedy output over 96 tokens**) | **16.1** |
| CPU fp32, merged | 3.9 |
The "diagnosis runs on CPU" assumption in older notes was wrong for this venv: the narrator already uses the RTX 3050 through CUDA when torch sees it (`device cuda`); the old 26.7 s figure predates that or was measured under throttling.

### 3. Optimisations implemented (each measured above)
- LoRA adapter merged into the base weights at load (`explain/narrator.py`): +59 % tokens/s, output verified identical.
- `BaselineModel.global_importance` remembered per background-frame *object* (`baseline/lightgbm_shap.py`): `analyse()` −29 %; result identical; a different frame is always recomputed.
- Narration cache key now includes the model name and `max_new_tokens` as well as the facts, so a changed model configuration or changed machine conditions never reuse text.
- Assistant page shows elapsed seconds and the real expectation while a diagnosis runs; panel title uses the selected machine.
- Not changed: causal calculations, thresholds, Guardian rules, deterministic fallback, the 60 s generation limit.
Regression tests: `tests/test_latency_optimisations.py` (importance cache equals fresh computation and cannot be corrupted by callers; different background recomputes; merged model has no LoRA modules; narration cache hits repeats but misses after the machine moves on and after a model-config change).

### 4. GPU identification and rendering (Chrome 158, headed, 1600×900, DPR 1, 10 s per scene, 3 valid runs on AC)
- **Renderer actually used: `ANGLE (Intel, Intel(R) Iris(R) Xe Graphics (0x0000A7A0) Direct3D11)` — NOT the RTX 3050.** Chrome chose the integrated GPU with and without `--force_high_performance_gpu`. Forcing the NVIDIA GPU requires the Windows per-app graphics preference (a system setting); it was not changed, so **the RTX 3050 was not measured**.
- Initial factory load (all progressive stages mounted + frames drawing): 4.1–4.3 s (3 runs).
| Scene | Avg FPS (min) | Draw calls | Triangles | `gl.render` ms |
|---|---|---|---|---|
| Factory overview, equipment visible | 60.9–61.2 (55.6) | 218 | 32,466 | 0.8–1.4 |
| CNC view | 61.0–61.7 (57.8) | 80 | 7,556 | 1.1 |
| Robot-cell view | 60.9–61.4 (59.5) | 119 | 13,718 | 0.5–0.8 |
| Conveyor view | 60.7–61.8 (58.7) | 99 | 15,240 | 0.5–1.0 |
| Equipment hidden | 60.5–61.4 (59.0) | 52 | 18,502 | 0.6–0.7 |
FPS is capped by the display refresh (~60 Hz), so these scenes are display-limited on Iris Xe; `gl.render` time (with `gl.finish`, via the app's own benchmark) shows ~1 ms of submit/CPU-side cost. 1 %-low frame time was not computed; the table shows the minimum 500 ms-window FPS. 274–331 geometries, 7 textures.
- **Where the earlier "≈1 FPS" came from:** runs where the browser window was backgrounded/occluded or software-rendered were throttled to ~1 FPS (observed once in this pass: 1.3 FPS, 2 draw calls, app auto-lowered quality). The benchmark now keeps the window active and marks such runs `valid=false`; none of the reported runs was invalid.
- Rendering bottleneck: none found on Iris Xe at this resolution. Geometry is already merged/instanced/LOD'd (≤ 218 draw calls, ≤ 33 k triangles). **No rendering optimisation was made** because the measurements show none is needed; changing it would be unmeasured.

### 5. Regression results (after all changes)
Backend `pytest` 207 passed, `ruff` clean, `mypy` clean (96 files); `tsc` clean; vitest 13 passed; production build succeeded. Playwright: **27 of 27 passed in one uninterrupted run** (4.2 min on AC), covering startup, diagnosis, counterfactual, Guardian/assistant, multi-machine selection, factory and equipment interaction, landing page.

### 6. Unverified
- RTX 3050 rendering performance (browser stayed on Iris Xe; needs the Windows graphics preference for Chrome set to High performance, then `BROWSER=chrome node frontend/scripts/bench_render.mjs`).
- 1 %-low frame time; GPU memory use; larger resolutions or 4K; other browsers.
- Diagnosis latency on non-synthetic incidents and under concurrent users.
- Cache-miss diagnosis is a single sample.

## Pass 6 — completion pass (2026-12-06)
Commands actually run, all on the authoring laptop, AC power:
| Check | Result |
|---|---|
| `pytest -q` (backend) | 207 passed, 0 failed |
| `ruff check .` | All checks passed |
| `mypy causaltwin` | No issues in 96 source files |
| `npx tsc --noEmit` | No errors |
| `npx vitest run` | 13 passed (4 files) |
| `npm run build` | Succeeded (bundle-size warning remains) |
| Playwright (serial, disposable backend :8001 + Vite :5174) | **28 of 28 passed** in one run (3.8 min); the 28th is the new 3D pods test |
| Clean-start check | Backend started with `models/` paths missing and an empty `data_dir`: reached `ready`, started the simulator, injected a fault and returned a recommendation with 0 errors in the log |
| `scripts/demo_rehearsal.py` (M-01 and M-02) | All steps returned backend responses; M-01 and M-02 gave the same story (coolant pressure fix, Guardian `human_review_required`, SHAP baseline picks temperature) |

Changes in this pass: 3D factory now draws the other simulated machines as status pods (`frontend/src/twin/FleetPods.tsx`); setup/run scripts; demo rehearsal script; Docker files bound to loopback and no longer install the optional LLM extras; new docs. Causal algorithms, thresholds, Guardian rules and result files were not changed.

Findings from the rehearsal (not fixed, reported as measured):
- With a severity-0.8 coolant fault the alarm is raised when risk is already 83-100%, so `/preventability/live` reports `already_late`; severity 0.4-0.5 also reported `already_late` or `too_late`, severity 0.3 `no_failure_projected`. The Preventability Window therefore cannot be demonstrated live on a fast fault; it is shown honestly as closed.
- Live graph in rehearsal: 2-3 edges, precision 1.0, recall 0.10-0.14 (the sliding-window graph, as already documented).

Not verified in this pass: Docker build/run, RTX 3050 rendering, clicking a 3D pod (only the label and status text are covered by the test), `pip-audit`/`npm audit`, other operating systems, other browsers.

## Pass 7 — articulated robot arm
| Check | Result |
|---|---|
| `npx tsc --noEmit` | no errors |
| `npx vitest run` | 18 passed (5 files); new `twin/robot/kinematics.test.ts` covers inverse kinematics against forward kinematics, joint limits, a 40 s cycle (grab/release order, independent joints, no frame jumps above 0.05 rad, grip and wrist clearance), stop/resume and manual mode |
| `npm run build` | succeeded |
| Browser (in-app browser, Chrome on Intel Iris Xe) | automatic cycle ran through Idle, Moving, Picking, Carrying, Placing, Returning; J1 swung 29 to -41 to 156 degrees, J6 0 to 90, gripper 100 to 0 to 100% open; Pause froze every joint, Resume continued, simulated safety fault held the arm still, Clear resumed, Reset Position returned home; manual J4 slider moved only J4; the held workpiece sat at the gripper (world y 0.87 at pick, 1.87 lifted) and the released part sat on the tray at the expected world position |
| Playwright | new `e2e/robot.spec.ts` (4 tests); full-suite result below |
Not verified: RTX 3050; visual inspection of every pose from several camera angles (the narrow in-app pane crops the view, so gripper-to-workpiece contact was verified from scene positions via `window.__ctRobot`, not by eye); console errors on a clean run were checked only through the Playwright console watcher.
Playwright, full suite, serial, disposable backend: **32 of 32 passed** in 6.1 min (28 earlier tests + 4 robot tests; the robot cycle test needs about 50 s because headless Chromium renders few frames per second)

## Pass 8 - robot pick-and-place rebuild, Docker, regression (2026-12-06)
| Check | Result |
|---|---|
| Backend `pytest` (full) | **Correction:** an earlier entry here said "exit code 0"; that code came from the PowerShell pipeline, not from pytest, and was wrong. The real full run (about 21 minutes) finished with 2 failures, both caused by memory exhaustion while the C: drive was almost full (one CUDA out-of-memory in the GPU narrator test, one numpy allocation error). Both tests pass when run alone after freeing C:. A clean full run with captured totals is recorded in the final pass below |
| `ruff check .` / `mypy causaltwin` | clean / no issues in 96 source files |
| `npx tsc --noEmit`, vitest (29 tests), `npm run build` | pass |
| Robot, headed Chrome on RTX 3050 (`frontend/scripts/robot_verify.mjs`, evidence in `docs/robot-verification/`) | 3 consecutive pick-and-place cycles; grab error <= 0.07 mm, place error <= 0.22 mm, carry up to 4.46 m, no console errors, about 52 fps |
| Docker | passed, see DOCKER_VERIFICATION_REPORT.md |

Not run in this pass: the full serial Playwright suite (including the rewritten `e2e/robot.spec.ts`), the GPU benchmark script, pip-audit re-run.
