> **Historical development notes (not current status).** Written during the 2026-12 work; the test counts, "not done" lists and open items below describe the project at that time. For the current state see `../TESTING_REPORT.md`, `../FINAL_IMPLEMENTATION_REPORT.md` and `../KNOWN_LIMITATIONS.md`.

# Implementation Gap Audit

Written at the start of the industrial digital-twin transformation (2026-12-06) from the actual repository, then updated as work landed (see the **Status after this pass** column). A pre-change backup of the sources is outside the repository (scratchpad `backup_pre_transform`). The project is not a Git repository.

**Baseline before any change (last verified run, same day):** backend `pytest` 192 passed, 0 failed; `ruff`, `mypy` (94 files), frontend `tsc --noEmit` and `vite build` clean.

Classes: **A** fully implemented and verified · **B** implemented, UI needs improvement · **C** partially implemented · **D** present, not connected to the backend · **E** missing · **F** broken.

## What exists (verified by reading the code)

* Frontend: React + TypeScript + Vite + Tailwind + Framer Motion + React Three Fiber/drei + React Flow + Recharts + Zustand. 16 app routes under `/app/*`, a landing page (`landing/`), and an `immersive/` bay (`/twin`, built earlier; no new work on it here).
* 3D twin (`twin/`): one instrumented machine (motor, shaft/coupling, bearings, driven housing, cooling loop, junction box/beacon) with seven selectable components, four sensor markers, causal-path overlay, fault indicator, intervention animation, camera presets, 2D schematic fallback and a low-FPS prompt. `twin/componentMap.ts` links each component to real backend variables (`motor_current`, `rpm`, `power_draw`, `coolant_pressure`, `coolant_flow`, `bearing_wear`, `vibration`, `lubricant_level`, `load`, `temperature`, `ambient_temp`, `acoustic_noise`, `failure_prob`, `failure_event`).
* Backend: simulator with one machine (13 variables), discovery, SCM, what-if, recommender, Safety Guardian, preventability, multiverse, sensor integrity, fingerprints, hypothesis court, fleet diff, assistant with local model and template fallback, evaluation scripts and saved results.

## Feature classification

| # | Area | Class | Where | Finding / gap | Status after this pass |
|---|---|---|---|---|---|
| 1 | Simulator, telemetry, WebSocket | A | `backend/.../simulator`, `lib/ws.ts` | Single machine only. No CNC, robot or conveyor telemetry exists. | unchanged |
| 2 | Causal discovery, SCM, what-if, recommender, Guardian | A | backend | Verified by 192 tests. Not modified. | unchanged |
| 3 | 3D instrumented machine | A/B | `twin/*` | Works and is wired to the backend. Reads as one pump/motor skid, not a factory. | kept |
| 4 | CNC machining centre | E | none | No model. No backend variables for CNC-specific parts (axes, tool, doors). | context model added, no telemetry (see below) |
| 5 | Six-axis robotic arm | E | none | No model. No robot telemetry in the simulator. | context model added, no telemetry |
| 6 | Conveyor | E | none | No model. No conveyor telemetry. | context model added, no telemetry |
| 7 | Safety barriers, floor layout | E | none | Floor and grid only. | added |
| 8 | Component-to-sensor mapping | A | `twin/componentMap.ts` | Real mapping exists for the 7 instrumented components. **No mapping may be invented** for CNC/robot/conveyor; they are labelled "no simulated telemetry". | enforced in UI |
| 9 | Camera presets, focus, reset | A | `MachineCameraControls`, `TwinViewport` | Five presets for the machine only. | line-level presets added |
| 10 | Hover/selection/inspection | A | `parts.tsx`, `ComponentInspectionPanel` | Works for instrumented parts. Needs an honest panel for context models. | added |
| 11 | Reduced quality mode | E | none | Only a 2D fallback and a low-FPS prompt. | context toggle added |
| 12 | Design tokens | B | `tailwind.config.js`, `index.css` | Dark neutral palette (ISA-101 style) already exists; semantic colours exist. No documented token sheet. | documented in the report |
| 13 | Navigation shell | B | `App.tsx` | Flat list of 16 links, no grouping, no breadcrumbs or page titles. | grouped sidebar, titles added |
| 14 | Overview layout | B | `pages/Overview.tsx` | Large 3D viewport, right status column, bottom sensor strip. No machine hierarchy / component health panel on the left. | hierarchy panel added |
| 15 | Causal graph page | A/B | `CausalGraphPage.tsx` | Real graph, lag, confidence. Layout improvements not attempted in this pass. | unchanged |
| 16 | What-If | A | `WhatIfPage.tsx` | Seven sliders verified in the browser; live graph updates keep node metadata (fixed earlier). | unchanged |
| 17 | Counterfactual / preventability / multiverse | B/C | `CounterfactualPage.tsx` | Real data. The preventability window is a cost curve plus a point-of-no-return line; no event timeline (onset, detection, warning, last effective fix, failure). | see "Not done" |
| 18 | Sensor integrity | A/B | `IntegrityPage.tsx` | Real data. | unchanged |
| 19 | Recommendations + Guardian presentation | A | `DecisionCard`, `Guardian.tsx`, `ComparePage` | Guardian verdict shown from the backend; Assistant made consistent in the previous pass. | unchanged |
| 20 | Hypothesis Court, Fingerprints (Memory), Fleet | A/B | `CourtPage`, `MemoryPage`, `FleetPage` | Real data. Fleet 3D mini-machines not built (documented earlier). | unchanged |
| 21 | Metrics | A | `MetricsPage.tsx` | Reads `recommendations_v3.json` (78% vs 0%). | unchanged |
| 22 | Assistant | A | `AssistantPage`, `explain/*` | Grounded; fallback tested. Free-text chat is limited to the existing intents. | unchanged |
| 23 | Landing page | B | `landing/Landing.tsx` | Scroll-driven 3D story exists. Heading differs from the requested copy; secondary button says "Enter VR". | copy updated where safe |
| 24 | Alarms / Maintenance pages | E | none | No backend maintenance data. Alarms exist only as a banner and a feed. | not created (no data source) |
| 25 | Resizable/collapsible panels | E | none | Fixed grid. | not done |
| 26 | Frontend lint / tests | C | `package.json` | No `lint` script and no frontend test runner. Only `tsc` and `vite build` are available. | documented |

## Hard limits found

* The simulator models **one** machine. A CNC enclosure, a six-axis arm and a conveyor can only be **visual context**: any sensor reading, health state or fault on them would be invented, which the project rules forbid. They are therefore drawn, selectable and labelled "no simulated telemetry".
* There is no maintenance schedule or work-order data in the backend, so a Maintenance page would be empty or fabricated.
* A preventability event timeline needs fault-onset and detection times per incident; the backend exposes the point of no return and a cost curve, and the alarm time is known to the frontend. Any further event would be inferred.

## Regression risks watched

`twin/parts.tsx` and `useVisual.ts` are shared by every assembly; context models use their own light components and do not touch them. `selectedComponent` is typed `string | null`, so context ids (`ctx:*`) coexist with `ComponentId` values but must never reach `COMPONENTS[...]` lookups (guarded in the inspection panel and viewport).

---

## Status after the implementation pass

| Item | Result |
|---|---|
| Industrial 3D cell (CNC, six-axis robot, conveyor, barriers) | Done as **visual-context models** (procedural, no assets). Selectable, labelled, camera presets. No telemetry, health or causal links, because the backend models one machine. |
| 3D ↔ backend linking | Unchanged for the instrumented machine (7 components, real variables). Context objects deliberately have **no** variable mapping. |
| Plant hierarchy + component health panel (Overview, ≥1536 px wide) | Done. Health = latest simulator value vs backend safe range only. |
| Grouped navigation, breadcrumbs, page titles | Done (MAIN / CAUSAL INTELLIGENCE / RELIABILITY / INSIGHTS). All 16 routes unchanged. |
| Landing page headline and buttons | Done ("Discover Why Machines Fail. Prevent What Happens Next.", "Explore Digital Twin", "Launch Command Center"; renamed from "Launch Platform" on 2026-12-06). The 12 existing sections were kept. |
| Per-page redesign of every page | **Partial.** Pages keep their existing layouts; they gained the shell, breadcrumbs and titles only. |
| Preventability event timeline with real alarm/point-of-no-return markers | **Not done.** |
| Collapsible dashboard regions, 3D mini-machines on Fleet | **Not done.** |
| Frontend lint/unit-test scripts | **Do not exist** in the project (only `tsc` and `vite build`). |
