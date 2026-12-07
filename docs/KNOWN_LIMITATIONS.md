# Known limitations

## Hosted demo on Vercel (2026-12-07; full list in [DEPLOYMENT.md](../DEPLOYMENT.md))

- State is held in memory per server instance: not persistent, and not shared between instances.
- Visitors on one instance share the simulated machine; there is no login. Editing safety limits, graph constraints,
  refit and upload are locked.
- No local language model; template explanations only.
- Analysis is slow (a recommendation took 14–47 s in testing), so the simulated machine holds while it runs.
- The Docker image was not re-verified and Playwright was not re-run after the deployment changes.

## Current status (2026-12-06; earlier bullets below are history unless they say otherwise)
- **Assistant:** rule-based understanding (weighted patterns, entity extraction, previous-turn context), not a language model; it can misread unusual phrasing and then asks for clarification or says it did not understand. Equipment answers are textbook documentation, labelled as such, never telemetry. The Safety Guardian verdict is quoted from the backend and never upgraded. The assistant has no robot/CNC/conveyor state because the backend has none; it says so.
- **Production line (3D):** a deterministic visual simulation. Only the factory machine has backend telemetry, causal model and risk. Inspection PASS/FAIL follows a fixed rule (every third part fails). The landing page stage shows the line from a fixed camera path; the production-line side card on `/twin` is labelled "Simulated telemetry".
- **Browser verification:** headed Chrome on the RTX 3050 passed the website checks (docs/site-verification); one intermittent console `TypeError ... addEventListener` inside a Provider was seen once during development and not reproduced.
- **Not measured:** GPU utilisation / VRAM, battery and long-duration behaviour, other browsers and operating systems, WebXR on a headset, the LLM path inside Docker.
- **Remaining security advisories:** six development-tooling npm advisories (vite, esbuild, vitest, tinypool, @vitest/mocker, vite-node), deferred because the fixes are major-version upgrades; see `DEPENDENCY_AUDIT.md`. No authentication (loopback only).
- **Slow endpoint:** `POST /constraints` (operator constraints) re-runs causal discovery and took 25-70 s per call on the authoring laptop (fresh backend, empty constraint set included). The UI waits for it; it is not made faster in this release.
- **Headless test speed:** Playwright's headless Chromium renders about 3 frames/s, so robot tests need generous budgets; the animation itself is not affected on a real GPU.
- **Docker:** built and run earlier; not rebuilt after the latest frontend changes (Docker files unchanged).

- The 3D factory shows the detailed machine (the one selected, default M-01) with sensor-level telemetry. The other two live machines (M-02, M-03) appear as distinct simplified procedural models (M-02 vertical-motor pump skid, M-03 twin-motor compressor skid) with a status pad, beacon and label (running/paused/not started, risk, fault) from `GET /machines`; clicking one opens an inspection card with an "Open" button that switches the whole dashboard and diagnosis to that machine. They have no sensor-level 3D telemetry, components or fault localisation in the scene, and are not CAD models. The remaining equipment is visual context only.
- All data is simulator-generated. Tennessee Eastman is a published simulation benchmark. Nothing here is real plant telemetry or industrially validated. No PLC integration and no physical control exist.
- Machine animations on context equipment (conveyor, press stroke, cooling fan) are illustrative loops, not driven by data. The robot arm is an articulated visual simulation (see Robot arm below).
- The factory is now a compact building of about 27 m × 19 m with columns, roof, walls, pipes, trays, walkway and storage, but there is no level of detail, cutaway mode, equipment search or progressive zone loading, and no textures.
- Zones A–J of the master prompt are only partly represented (see INDUSTRIAL_ASSET_INVENTORY.md).
- Landing/dashboard pages other than the shell, hierarchy panel and landing copy were not redesigned. Many buttons already exist (Start/Pause/Reset, Break the System, Break a Sensor, Verify, camera presets, fullscreen, zoom, top/isometric view). The master list of buttons was not audited one by one; no extra confirmation dialogs were added.
- WebXR: an immersive page exists from earlier work. It was not tested on a headset and no XR claim is made.
- [Superseded 2026-12-06: RTX 3050 frame rates are now in `GPU_PERFORMANCE_REPORT.md`; GPU utilisation and VRAM are still unmeasured.] Earlier note: no FPS or memory was measured on the RTX 3050. The in-app browser (software rendering) showed the low-frame-rate prompt. Not investigated in this pass: WebGL context loss, repeated `/preventability/live` polling, WebSocket warnings (reconnect errors appear whenever the backend is restarting).
- [Superseded: vitest (42 tests) and Playwright (see TESTING_REPORT.md) now exist; there is still no frontend lint script.]
- [Superseded: Docker was built and run, see `DOCKER_VERIFICATION_REPORT.md`; the image was not rebuilt after the 2026-12-06 frontend changes.]
- Discovery quality is modest (own PC F1 0.28; PCMCI+ 0.50) and early-warning false alarms are 40%; the 78% vs 0% result is on simulated incidents.

- [Historical; see GPU_PERFORMANCE_REPORT.md for RTX 3050 results.] **3D performance was unmeasured on the target GPU when this was written.** The in-app browser renders on an Intel Iris Xe integrated GPU in software-limited mode and ran at about 1 FPS even with the factory equipment hidden, so it says nothing about an RTX 3050. On a hybrid-graphics Windows laptop make sure the browser uses the NVIDIA GPU (Windows Settings → System → Display → Graphics → choose your browser → High performance). If frame rate is low, use the "Hide factory equipment" toggle or the 2D schematic.
- Scene cost grew with this redesign (more meshes, roof/column members, shadows). Mitigation used: cached shared geometries/materials, instancing for repeated parts. Not done: merged static geometry, LOD, shadow culling of small parts.

## 3D performance: what was measured, what was not

**Diagnosis.** The earlier "~1 FPS, even with equipment hidden" reading came from the in-app preview pane, whose
`requestAnimationFrame` is throttled (a non-WebGL page in the same pane also ran at ~1 FPS). That was a measurement
artefact, not evidence about the scene or about the RTX 3050. In that pane Chrome's WebGL renderer is **Intel Iris Xe**
(ANGLE / Direct3D 11, hardware accelerated, not software).

**Changes made (all in `frontend/src/twin`).**
- Static meshes of each equipment model and of the building shell are merged after mount into one mesh per
  (material, shadow, detail) bucket (`useBatch` in `context/kit.tsx`). Animated parts (robot arm, press ram, cooling
  fan, conveyor products, roof fans) are excluded and stay separate. Originals are restored and merged buffers disposed on unmount.
- Distance LOD: tiny parts (gauges, valves, bolts, small pipes) are in separate merged meshes shown only when the
  camera is within ~26 units of the equipment (with hysteresis); zooming in restores full detail. No React re-renders.
- Progressive zone loading: equipment (10 stages) and shell (5 stages) mount in timed steps instead of one frame.
- Shadows only for large parts, shadow map refreshed every 8th frame, pixel ratio capped at 1.5, automatic low-quality
  mode (no shadows, 1x pixels) if FPS stays under 25.
- Performance panel (activity icon in the viewport toolbar): FPS, frame time, draw calls, triangles, geometries/textures,
  canvas size, zones loaded, full-detail objects, renderer string with hardware classification, and a render-cost
  benchmark that times `gl.render` directly and is therefore independent of animation-frame throttling.

**Measured in the preview pane (Intel Iris Xe, Factory Overview camera, high quality; NOT the RTX 3050):**
218 draw calls, 32,466 triangles, 249 geometries / 7 textures, 904x703 canvas at 1.5x pixel ratio; ~30-32 animation
FPS in the pane; benchmark 0.93 ms typical frame, 1.21 ms with shadow refresh. No pre-optimisation draw-call count was
recorded, so no before/after reduction figure is claimed.

**Not measured.** Performance on the RTX 3050 has not been measured by this project. Zone-by-zone draw-call savings
and low-end-device behaviour are untested.

**Check it on your RTX 3050 (Chrome or Edge).**
1. Windows Settings > System > Display > Graphics: add Chrome/Edge and set "High performance" (NVIDIA RTX 3050); restart the browser.
2. Open `chrome://gpu` (or `edge://gpu`): "Graphics Feature Status" should show "Hardware accelerated" and the GL renderer should name NVIDIA, not Intel.
3. Open the app, 3D view, click the activity icon. The Renderer line must say NVIDIA; if it says Intel, step 1 did not take effect.
4. Click "Run benchmark" in Factory Overview, then again after selecting CNC / Robot cell; compare the ms values.
5. Toggle "Hide factory equipment" and "Low quality" to see how much each costs. Record your own numbers; keep them labelled by GPU.

## Controls and tests (after the control audit)
- Frontend tests cover only PreventableChip, SafetyPage and AskPanel (vitest) plus 5 end-to-end flows (Playwright). Most pages have no automated click tests.
- The Playwright suite needs a running backend and dev server and resets/faults the simulator; it is not wired into CI.
- vitest is pinned to 2.x because the project uses Vite 5.
- The Counterfactual page has no replay/timeline control; What-If has no scenario comparison.

## Pass 3 additions
- Browser tests run against a disposable backend and mutate its simulator, constraints and fingerprint library; never point `E2E_API_URL` at a backend whose state matters.
- "Diagnose with local LLM" is not click-tested (slow CPU generation); the no-LLM path is.
- Compare lets a user verify a Guardian-blocked fix on a simulator copy; the Decision card does not. Not harmonised yet.
- The e2e suite is ~4 minutes; it is serial because specs share one simulator.
- Hierarchy registry is descriptive only: the live twin, alarms and recommendations still cover `M-01` alone; no machine selection exists in the UI yet.
- `M-02`/`M-03` each train their own model on first start (about 30 s; cached afterwards), but from the same simulated factory with a different history seed — they are not different physical configurations. A refit or constraint change on one machine is not propagated to the others.
- The Assistant and Diagnosis answer for the machine selected in the top bar; a question naming another machine gets a clarification, not an answer about the wrong machine.
- Switching machine reloads the tab by design; several machines cannot be viewed side by side yet, and the 3D scene still draws one machine.
- Performance numbers depend heavily on power state: on battery (Balanced plan) the same code was ~2.5× slower. Quote only AC-power figures.
- RTX 3050 rendering performance is unmeasured; the 3D benchmark ran on the Intel Iris Xe and is display-limited at ~60 FPS.
- Cache-miss diagnosis latency (~18 s with the local model) is a single sample; the first call after start also pays an ~8 s model load.
- Benchmark scripts need a visible browser window; a backgrounded or occluded window is throttled to ~1 FPS and the script marks such runs invalid.

## Pass 6 additions
- 3D pods: the pod click that opens a machine has no automated click test; pods are low-contrast from the top camera; placement was checked visually in one browser only.
- The live fault alarm lags the fast fault dynamics (see TESTING_REPORT Pass 6): the Preventability Window is usually reported closed on a severity-0.8 live fault.
- `docker compose` and the Dockerfile were edited (loopback ports, no LLM extras) and are still unbuilt and untested.
- No authentication. The scripts and compose file bind to 127.0.0.1; do not expose the API.
- `app-debug.apk` sits in the repository root; it is not produced by or used by this project's build and its origin was not investigated.

## Robot arm (articulated pick-and-place)
Implemented in `frontend/src/twin/robot/` (`kinematics.ts`, `robotStore.ts`, `RobotArm.tsx`, `RobotControls.tsx`):
- Six separate joint groups, each turning about its own pivot: J1 base (Y), J2 shoulder, J3 elbow and J5 wrist bend (Z), J4 forearm roll and J6 flange roll (along the link axis). Two gripper fingers open and close; a small workpiece is gripped, carried and set on an output tray.
- Cycle (about 30 s at 100% speed): HOME, rotate toward the conveyor, approach the pick station, lower onto the waiting workpiece, close the gripper (the part attaches to the gripper), lift, carry it about 3-4.5 m across the cell and over the 1.0 m fence, lower into tray slot 0..2, open the gripper (the part stays in the tray), lift, return HOME, repeat. Targets are computed from the real layout (`robot/layout.ts`: conveyor, pick station, tray) by a closed-form inverse kinematics solve (tool pointing down); an unreachable target throws instead of being clamped. Minimum-jerk easing gives smooth acceleration and deceleration; joint speed limits set the segment durations. Time uses the frame delta (clamped to 50 ms), so speed does not depend on frame rate.
- Controls in the robot's inspection panel (select the robot in the 3D view): Start Robot, Pause Robot, Resume Robot, Reset Position, Automatic Mode, Manual Mode (per-joint sliders within joint limits and a gripper slider), and a status chip: Idle, Moving, Picking, Carrying, Placing, Returning, Paused, Safety stop.
- Animation state is a plain mutable object, not React state; React state changes only when the status changes (the joint readout in the panel refreshes four times a second).
- The animation is independent of the Low/Medium/High quality setting; the arm uses no extra lights or shadows beyond the existing ones. The arm stops when the equipment models are hidden or the 2D schematic is shown, because the scene is unmounted, and continues from its last pose when it returns.

Limits and honesty:
- **The robot is not part of the backend.** There is no robot machine ID, sensor or fault. Nothing is read from or sent to equipment; no PLC or physical control is implied.
- **Visual interlock policy (frontend rule, not a backend rule):** a *simulated* cell safety fault (button in the panel) stops the arm with a half-second ramp; while the simulator has an active machine fault (for example a coolant fault) the arm runs at 40% speed. The Safety Guardian verdict shown in the panel is the one for the instrumented machine's recommended fix, not for the robot.
- The conveyor now runs through an opening in the cell fence; workpieces queue on the belt, stop at a stopper at the pick station, and the arm waits ("Waiting for part at pick station") until one is there. The robot picks that same object (single object whose location changes belt -> gripper -> tray; no hide/show swapping). When the 3-slot tray is full, an operator step is simulated by returning the parts to the feeder end. The belt, parts and tray are illustrative: no conveyor or robot telemetry exists. The old static cable on the arm was removed because a fixed cable would pass through the moving links.
- J4 is not used by the automatic cycle (the placing poses do not need a forearm roll); it moves in manual mode only. With J4 away from zero the wrist bend leaves the arm's vertical plane (as on a real arm), and the cycle's pick and place poses assume J4 = 0.
- Collision avoidance is by design of the path, not a collision solver: transit happens at 1.1 m grip height above the 0.9 m fence, and unit tests check that the grip stays inside the cell below fence height and that the wrist stays out of the base turret. Manual mode has joint limits but no collision checking, so a user can drive the arm into the fence or the base.
- Verification evidence: unit tests (5-cycle headless run: grab and place error under 5 mm, carry distance over 3 m, floor/fence/guard checks), and a headed Chrome run on the RTX 3050 (`frontend/scripts/robot_verify.mjs`, output `docs/robot-verification/`): 3 consecutive cycles, picked 3 / placed 3, grab error <= 0.07 mm, place error <= 0.22 mm, max carry 4.46 m, 52 fps, no console errors. Manual mode has no collision checks.
- Performance measured in headed Chrome on Intel Iris Xe (not the RTX 3050): overview about 229 draw calls and 33,754 triangles versus 218 and 32,466 before this change; frame rate stayed display-limited at about 59 FPS in the cleanest run (a second back-to-back run measured 51-59 under load). The change adds about 11 draw calls (the arm's moving parts cannot be merged). No before/after FPS difference larger than run-to-run noise was measured.
- Pods for M-02 and M-03 were moved next to M-01 (z = 3.3) so they no longer overlap the robot cell fence.

## Production line (robot cell workflow)
Implemented in `frontend/src/twin/robot/` (`layout.ts`, `kinematics.ts`, `cell.ts`, `line.ts`, `flow.ts`, `lineView.ts`, `ProductionPanel.tsx`) and `frontend/src/twin/context/` (`ContextScene.tsx`, `LineStations.tsx`). Default workflow in the robot panel; the original three-slot pick-and-place is kept as "Tray demo (3 slots)".
- Cycle (32 plan segments): take a workpiece from the input conveyor; carry it to the CNC door; load it on the fixture; stand by at home while the CNC runs (door closes, table slides in, spindle lowers and spins, sparks, door reopens: "Processing complete"); unload it; set it on the inspection platform; stand by while the scanner sweeps (3 s); take it back; PASS goes to the output conveyor, FAIL goes to the rejection bin (3 slots); return home; repeat. One workpiece is handled at a time.
- Layout changes made to put every station inside the arm's reach: the CNC model was moved from the west end of the factory (about 16 m from the robot) to the west side of the robot cell with its loading door facing the robot (its loading door lifts instead of sliding sideways so the forearm can pass); the inspection station was moved from over the input conveyor to a platform inside the cell; zone labels and floor pads were updated. The "Robot cell" and "CNC" camera presets were retuned.
- **Everything about the line is simulated.** The backend has no CNC, inspection, conveyor or robot telemetry. Machine states, counts and workpiece IDs come from a deterministic frontend simulation (`line.ts`). Nothing is read from or sent to real equipment; no PLC, no physical control.
- **The inspection result is a rule, not a measurement:** every third workpiece (serial 3, 6, ...) fails. No vision system exists.
- **Fault interlock is a visualisation rule:** while the simulator has an active fault, the simulated CNC shows "Fault hold", machining freezes, the arm will not enter the CNC, and the arm runs at 40% speed. It is not tied to a real CNC fault; the fault belongs to the instrumented machine M-01. A "cell safety fault" or Pause stops the arm, the belts and the machines together. The Safety Guardian line in the panel shows the verdict for the instrumented machine's recommended fix, not for the CNC.
- **Loop closure is not physical:** when three passed parts have collected on the output conveyor (or three failed parts in the bin), they are returned to the feeder end of the input conveyor (scaled in) so the demonstration keeps running; this simulates downstream pick-up / an operator. Workpiece numbers restart at the next pick. The counters (processed / passed / rejected) are not reset by this.
- Collision avoidance is by design of the path plus a unit test that samples elbow, forearm and wrist (and the tool tip in transit) along every motion against simplified boxes (CNC body with its door opening, inspection platform and post, output conveyor, bin). It is a centre-line check, not a full-mesh collision solver; manual mode still has no collision checking.
- The CNC does not machine anything: the part only changes colour (yellow to steel) when "processed"; PASS tints it green, FAIL red.
- Parts at stations are positioned from the state each frame; only the carried part follows the real gripper marker. A part never changes owner except through the gripper events (checked by tests and by the headed-browser run).
- Playwright runs headless at a few frames per second, so the three-cycle line test takes several minutes.
