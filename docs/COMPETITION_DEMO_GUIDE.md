# Competition demo guide (about 6 minutes)

Everything shown is **simulated**. Say so at the start. No PLC, plant or real-equipment connection exists; the app never sends a command to a machine.

## Before the demo
1. Use AC power and close heavy apps. Start the backend and dashboard (`scripts/run.ps1`). Wait until the top bar shows **Connected** and the page no longer says "Backend is starting…".
2. Optional rehearsal that prints every step from real backend responses and resets afterwards:
   ```powershell
   .venv\Scripts\python scripts\demo_rehearsal.py --api http://localhost:8000
   ```
   (It resets and pauses the simulator; run it before the audience arrives, not during.)
3. Press **Reset machine** (confirm) so the demo starts from a clean healthy machine. This is the repeat function: after any run, Reset returns to the start.

## The 14 steps
| # | Do | Say / expect (read what is on screen) |
|---|---|---|
| 1 | Open `http://localhost:5173/app/overview` | "A simulated factory line. Everything runs locally, no API keys." |
| 2 | Look at the 3D factory (Factory Overview). | **M-01** is the detailed machine; **M-02** and **M-03** are the other simulated machines of the line, shown as pods whose colour/label come from the backend (`/machines`). They carry no sensor-level telemetry in this view. |
| 3 | Pick a machine in the top-bar **Machine** selector (or click a pod; the pod click uses the same code path but has no automated click test). | Selecting M-02/M-03 starts its own simulator and model (about 30 s the first time). Every page then shows that machine only. Use M-01 for the main demo. |
| 4 | Click **Break the System** (coolant degradation). | "A simulated coolant fault." Temperature, vibration and motor current drift up together. |
| 5 | Watch the sensor panel and the alarm. | Live values; an alarm appears when the failure risk crosses the threshold. |
| 6 | Overview card / **Compare**: causal diagnosis. | Root cause = coolant pressure; chain coolant pressure → motor current → failure. The SHAP baseline recommends cooling the temperature. |
| 7 | **Causal Graph** page. | Learned edges with confidence; toggle the ground-truth overlay (simulator only). Be honest: the live graph recovers few links (precision high, recall low). |
| 8 | Recommended intervention. | e.g. "coolant pressure +8%": predicted risk before → after with an uncertainty range, and cost. |
| 9 | **Safety** page / decision card: Guardian verdict. | Often **human review required** because the upper bound is above the 30% target. That is correct; say what is on screen. It is never turned into an approval. |
| 10 | **What-If**: raise coolant pressure, **Run Simulation**. | Labelled *Predicted (model)*. Temperature or vibration changes barely help. |
| 11 | **Counterfactual** page. | Same run replayed with one change; *Counterfactual (model)*. |
| 12 | **Evidence / Overview chip**: Preventability Window. | Live fast faults are often already past the window; the page says so plainly. Do not claim a window the screen does not show. |
| 13 | **Counterfactual → Multiverse**: actual vs CausalTwin fix vs SHAP-style fix. | Branches reuse the inferred noise. Labelled model predictions. |
| 14 | **Compare → Verify both in simulator**, then **Metrics**. | The fixes are applied to forks of the simulator, not to the running machine. Show saved benchmark numbers: 78% vs 0% on 41 simulated incidents (SHAP's 0% is specific to three training seeds), Tennessee Eastman no edge over a raw-deviation baseline, discovery recall low. |

## Optional extra: the robotic production line (about 2 minutes)
Everything on this line is a **simulation** (no real CNC, inspection or conveyor signals exist; the backend has no such telemetry).
1. 3D view → camera preset **Robot cell**. The panel "Production workflow" shows the stage, robot state, workpiece, CNC, inspection and conveyor states and the counters (machined / passed / rejected).
2. Press **Start** in the robot controls (workflow **Production line**). The arm takes a raw (yellow) part from the input conveyor, loads the CNC (door closes, machining ~5 s at 100 % time-scale, door opens), moves the machined (steel) part to the inspection platform (3 s scan), then puts a PASS (green) part on the output conveyor or a FAIL (red) part into the rejection bin, and returns to repeat. Every third workpiece fails by a fixed rule (deterministic, not a real inspection).
3. **Pause / Resume / Reset** work at any time; the other workflow, **Tray demo (3 slots)**, keeps the earlier three-slot pick-and-place.
4. **Break the System** (coolant fault on the instrumented machine) holds the line: the panel shows the fault and the CNC stops loading and machining until the machine is reset. This link is a simulation rule, not a measured effect.

## Honest talking points
- Simulated machine; absolute numbers do not transfer to real plants.
- Alarm timing: with a severity-0.8 fault the alarm fires when risk is already high (measured in rehearsal: risk 83–100% at alarm), so the preventability window is often reported closed. A weaker fault (severity 0.3) shows `no_failure_projected`.
- Diagnosis paragraph by the local model is optional and only partially trained; the template text is the default and every number is validated against the engine's facts.
- Fleet Causal Diff compares five *simulated* comparison machines (M-1…M-5), which are batch simulations, not the live M-01…M-03.

## If something goes wrong
Reload the page → press **Reset machine** → `POST /simulate/reset`. If the 3D view is slow, **Switch to 2D schematic**. If a diagnosis seems stuck after ~40 s, reload; the incident is already computed.

## 3D toolbar reference
Camera presets (Full Machine, Motor, Cooling, Bearing, Cell Overview, CNC, Robot, Conveyor, Top view, Isometric), Zoom in / Zoom out, Reset camera, context models on/off, 2D/3D switch, Fullscreen. The surrounding cell equipment (hydraulic press, power unit, compressor, cabinets, cooling skid, inspection station) is visual only and has no telemetry.

## Safe alternative path
If the 3D scene is slow, press the 2D schematic button; every other page works without WebGL.
