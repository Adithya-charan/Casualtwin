# DESIGN.md — CausalTwin

> UI/UX design system, 3D digital-twin specification and screen specs for CausalTwin.
> Every frontend component must follow this document.

**North star:** *"This is not just an AI dashboard. It is an interactive industrial digital twin that discovers causal failure mechanisms, simulates interventions, and visually demonstrates their consequences."*

---

## 1. Design Principles

1. **Cause over correlation, visually.** Root causes, symptoms and the failure target are always distinguishable by color, shape and position — in 2D and in 3D.
2. **The machine tells the story.** A real-time 3D machine shows what is happening inside, which component causes the problem, what is affected downstream, what the AI recommends, and whether it works.
3. **Functional, not decorative.** Every 3D effect and animation represents real backend state or a real state transition. Nothing moves just to look impressive.
4. **Action first.** The recommended intervention is always the most prominent element in its view.
5. **Honest uncertainty.** Confidence accompanies every number. Predicted improvement is visually distinct from verified simulation success.
6. **Backend is the single source of truth.** The UI never invents sensor values, probabilities, causal links, outcomes, confidence or health states.
7. **Engineered, not flashy.** Comparable to premium industrial engineering / aerospace control software.

---

## 2. Visual Identity

**Mood:** next-generation industrial digital twin × aerospace/manufacturing control center × engineering simulation tool × premium enterprise AI analytics.

### 2.1 Use / Avoid

| Use | Avoid |
|---|---|
| Deep charcoal & dark graphite backgrounds | Excessive neon |
| Subtle glass-like panels (low blur, low opacity) | Heavy glassmorphism |
| Realistic metallic PBR materials | Cartoon or toy-like 3D models |
| Soft environment lighting, controlled shadows | Gaming HUD aesthetics |
| Restrained cyan/blue highlights | Glowing borders everywhere |
| Amber/red reserved for warnings and faults | Random floating particles |
| Precise technical typography | Overloaded dashboards, generic AI dashboard layouts |
| Purposeful, smooth motion | Placeholder cubes as final machine geometry |

### 2.2 Color Tokens

| Token | Hex | Use |
|---|---|---|
| `--bg` | `#0A0D12` | App background (deep charcoal) |
| `--bg-graphite` | `#10151C` | 3D viewport backdrop, section backgrounds |
| `--surface` | `#131A23` | Cards, panels |
| `--surface-glass` | `rgba(19,26,35,0.72)` + `backdrop-blur(12px)` | Floating panels over the 3D viewport only |
| `--surface-2` | `#1A2230` | Hover, nested panels, inputs |
| `--border` | `#243041` | Dividers, card borders (1px) |
| `--text` | `#E6EDF3` | Primary text |
| `--text-muted` | `#8B98A9` | Labels, secondary text |
| `--accent` | `#3B82F6` | Primary actions, focus, selection |
| `--cause` | `#22D3EE` | **Root causes** (cyan) |
| `--symptom` | `#A78BFA` | **Symptoms / correlated-only** (violet) |
| `--target` | `#F43F5E` | **Failure target** |
| `--success` | `#22C55E` | Verified fix, risk reduced, refutation passed |
| `--predicted` | `#60A5FA` | **Predicted** (not yet verified) improvement |
| `--warning` | `#F59E0B` | Medium risk, low confidence, side effects |
| `--danger` | `#EF4444` | High risk, active fault, safety violation |
| `--edge-pos` | `#38BDF8` | Positive causal effect |
| `--edge-neg` | `#FB923C` | Negative causal effect |

- **Risk scale:** `0–30%` success · `30–60%` warning · `60–100%` danger.
- **Predicted vs verified:** predicted = `--predicted` with dashed outline + "Predicted" label; verified = `--success` solid + ✓ "Verified in simulation".
- WCAG AA contrast (≥ 4.5:1). Color is never the only signal — always pair with icon, shape or label.

### 2.3 Typography

| Role | Font | Size / Weight |
|---|---|---|
| UI text | Inter | 14 / 400; labels 12 / 500 uppercase, tracking 0.04em |
| Headings | Inter | H1 24/600 · H2 18/600 · H3 15/600 |
| Numbers & metrics | JetBrains Mono | Tabular figures; KPI 32/600 |
| Variable / code names | JetBrains Mono | 13 |

Human names ("Coolant Pressure") with code name (`coolant_pressure`) on hover. Fonts self-hosted.

### 2.4 Spacing, Shape, Elevation
- 4px grid; spacing 8 / 12 / 16 / 24 / 32.
- Radius: panels 12px, buttons/inputs 8px, chips 999px.
- Elevation: 1px border + `0 1px 2px rgba(0,0,0,.4)`; glass panels add `0 8px 24px rgba(0,0,0,.35)`. No glows.
- Icons: Lucide, 16px inline / 20px buttons, stroke 1.75.

---

## 3. Frontend Stack

Preserve the existing stack and add only what the 3D twin needs:

| Library | Purpose |
|---|---|
| React + Vite + TypeScript + Tailwind | Existing app shell |
| **Three.js + React Three Fiber** | 3D digital twin |
| **@react-three/drei** | Controls, environment, helpers, `useGLTF`, `Instances`, `Html` |
| **Framer Motion** | UI transitions, panels, number tweening |
| React Flow + dagre | Analytical causal graph |
| Recharts | Sensor analytics |
| **Zustand** | Shared visualization state (3D ↔ graph ↔ panels) |
| lucide-react | Icons |

No other new dependencies. All assets self-hosted; no external CDNs or API keys.

---

## 4. App Layout (Command Center)

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ CausalTwin · Factory ▾ · Machine ▾ · ● Live sim · ● Connected · ⚡Break · ⚙ │
├────────┬──────────────────────────────────────────────────┬─────────────────┤
│ Nav    │                                                  │ Failure risk    │
│        │           3D FACTORY VIEWPORT                    │ Time to failure │
│Overview│   (machine, sensor markers, fault markers,       │ Graph confidence│
│Graph   │    causal path, camera presets bar)              │ Recommended     │
│What-If │                                                  │  intervention   │
│Compare │                                                  │ Verification    │
│Post-   ├──────────────────────────────────────────────────┤ Alerts          │
│mortem  │ Temperature │ Pressure │ Vibration │ Motor current│                 │
│Metrics │   (synced cursor sensor charts)                  │                 │
└────────┴──────────────────────────────────────────────────┴─────────────────┘
```

- Desktop target 1440px: nav 220px, right panel 360px, charts strip ~200px.
- 1024–1439px: nav collapses to icons.
- 768–1023px: right panel becomes bottom sheet; charts become a swipeable row.
- < 768px: single column; 3D viewport 60vh with fullscreen toggle; 2D fallback offered by default on low-power devices.
- Top bar connection status: `Connected` (success), `Reconnecting…` (warning, spinner), `Disconnected` (danger, banner across viewport).

---

## 5. 3D Digital Twin

### 5.1 Machine Composition
A realistic industrial machine (e.g. motor-driven pump/compressor skid) containing:

| # | Component | Linked variables |
|---|---|---|
| 1 | Electric motor | `motor_current`, `rpm`, `power_draw` |
| 2 | Cooling system (heat exchanger / radiator) | `coolant_pressure`, `coolant_flow` |
| 3 | Coolant pipes (transparent sections) | `coolant_flow`, `coolant_pressure` |
| 4 | Bearings (front/rear housings) | `bearing_wear`, `vibration` |
| 5 | Rotating shaft + coupling | `rpm`, `load` |
| 6 | Machine housing / base frame | `temperature`, `ambient_temp` |
| 7 | Temperature sensors | `temperature` |
| 8 | Vibration sensors (accelerometers on bearing caps) | `vibration` |
| 9 | Pressure sensors (inline gauges) | `coolant_pressure` |
| 10 | Motor-current monitoring (junction box indicator) | `motor_current` |

- **Mapping lives in one file:** `src/twin/componentMap.ts` — component id ↔ backend variable names ↔ camera preset ↔ mesh names. The causal graph and the 3D scene both read from it.
- **Geometry:** optimized GLB models (Draco/meshopt compressed, ≤ 3 MB total) where available and properly licensed; otherwise **detailed procedural geometry** (lathe-turned motor body with cooling fins, torus flanges, tube-geometry pipes, bolted bearing caps). Placeholder cubes are never the final representation.
- **Materials (PBR):** brushed steel (metalness 0.9, roughness 0.35), painted housing in dark graphite blue-grey (metalness 0.2, roughness 0.6), copper junctions, rubber hoses, transparent pipe glass (transmission 0.9, roughness 0.05) with tinted coolant inside.
- **Lighting:** HDRI studio/warehouse environment (self-hosted, low-res, ≤ 1 MB), one key directional light with soft shadows, fill + rim lights, `ContactShadows` under the machine. Floor: dark matte concrete with subtle grid.
- **Post-processing:** none or minimal (light SMAA only). No bloom-heavy neon.

### 5.2 Component Health States (material overlays)

| State | Visual |
|---|---|
| Normal | Base PBR material |
| Hovered | Thin outline (`--accent`, 1px equivalent) + tooltip with name & live value |
| Selected | Outline `--accent` + camera focus + inspection panel |
| Root cause | Cyan (`--cause`) emissive tint at low intensity + cyan outline |
| Symptom | Violet (`--symptom`) outline, no fill tint |
| Failure target | Red (`--target`) outline + slow pulse (1.5s) |
| Degraded / faulted | Amber or red tint proportional to severity |
| Predicted recovery | Dashed blue (`--predicted`) outline |
| Verified recovery | Solid green (`--success`) outline, settles to Normal after 3s |

### 5.3 Sensor Markers
- Small physical sensor meshes (probe, accelerometer, gauge) at realistic mount points.
- Floating `Html` label (drei) showing: name, live value + unit, status dot. Labels declutter by zoom level (only selected/faulted labels at far zoom).
- Status ring color follows risk scale; stale data (> 3s without update) shows grey with "stale" label.

### 5.4 Camera
- Orbit, smooth damped zoom, pan; min/max distance and polar limits so the camera never goes under the floor.
- **Presets bar** (bottom-left of viewport): Full Machine · Motor Assembly · Cooling System · Bearing Assembly · **Fault Location** (enabled only during an active fault).
- Reset camera button; double-click component → focus.
- Preset transitions: 800ms ease-in-out camera + target interpolation.

### 5.5 Real-Time Animations (all driven by backend data)

**A. Machine operation**
- Shaft and fan rotate at speed derived from `rpm`.
- Bearing housings vibrate with amplitude mapped from `vibration` (capped, subtle).
- Coolant flows through transparent pipes via scrolling texture/flow particles inside the pipe only; speed mapped from `coolant_flow`.
- Sensor labels update continuously; values tween (Framer Motion / lerp) between updates.
- State changes blend over 300–600ms — no snapping.

**B. Fault detection** (on `fault_injected` / `fault_detected` WebSocket events)
1. Affected sensor marker switches to warning/danger.
2. Affected component gets fault tint.
3. A causal signal pulse travels along downstream components (following the *discovered* graph edges) at ~600ms per hop.
4. Component health indicators update.
5. Failure target outline activates.
6. Toast + alert feed entry: "Fault detected: coolant pressure drop at Cooling System."
7. "Fault Location" camera preset becomes available.

**C. Root-cause highlighting** (on `root_cause_found` / graph update)
- Root component cyan, symptoms violet, failure target red (per §5.2).
- **CausalPath3D:** curved tube/line through the involved components with animated dash flow in the causal direction; thickness = effect strength, opacity = confidence.
- Small label on each hop: effect size + confidence. Click a hop → relationship drawer (same data as React Flow edge drawer).
- Correlated-only variables (e.g. temperature) never receive a causal path segment toward failure — they show a violet "symptom" badge instead.

**D. Intervention (What-If)**
1. Capture baseline snapshot from backend.
2. Highlight the selected intervention component.
3. Animate the parameter change (gauge needle / slider-linked indicator).
4. Request `/whatif` → render backend-returned trajectories.
5. Update machine behavior (rpm, flow, vibration) from returned predicted state.
6. Show downstream effects along the causal path.
7. Update sensor labels to predicted values (marked "Predicted").
8. Display new risk estimate; side-by-side baseline vs intervention panel.

**Never** animate an outcome the backend did not return.

**E. Verified recovery** (on `/verify` result)
- Components transition from predicted (dashed blue) to verified (solid green).
- Risk counter tweens to the verified value; verified causal path highlighted.
- Result card shows **Predicted** vs **Verified** values side by side with the difference.
- If verification fails: components return to fault state, card shows "Prediction not confirmed" with actual numbers.

**Reduced motion:** with `prefers-reduced-motion`, disable rotation/vibration/flow loops and pulses; use instant state swaps with opacity fades.

### 5.6 Component Inspection Panel
Opens on component click (glass panel docked right of viewport, or drawer on mobile):
- Component name + icon, health status badge.
- Current sensor values (mono, units).
- Historical trend sparkline (last 5 min, from backend).
- Causal parents and children (chips; click to select).
- Effect on failure probability (with CI).
- Actionability (Actionable / Not actionable) + intervention cost.
- Safe operating range bar with current value marker.
- Actions: "Show in graph", "Run what-if on this", "Focus camera".

### 5.7 2D Fallback
- Auto-offered when WebGL is unavailable, device memory is low, or FPS < 25 for 5s; manual toggle in settings.
- Fallback: a clean 2D SVG schematic (P&ID style) of the same components with identical color states, markers and causal path overlay — same `componentMap`.

---

## 6. Screens

### 6.1 Overview
- Main: 3D factory viewport (machine state, live sensor markers, fault markers, camera presets).
- Right panel: Failure probability gauge · Time to failure · Graph confidence · Recommended intervention (compact decision card) · Verification status · Alerts.
- Bottom: synced charts — Temperature, Pressure, Vibration, Motor current (shared cursor; hovering a chart highlights the matching sensor in 3D).
- Balanced layout; no extra cards beyond these.

### 6.2 Causal Graph
- React Flow remains the analytical source of truth.
- Custom nodes: cause (cyan rounded square), symptom (violet circle), failure (red hexagon), non-actionable (dashed border), hidden confounder (ghost node).
- Animated edges: thickness = strength, opacity = confidence, color = sign, lag chip (`t−3`), animated dash on the active root-cause path.
- Controls: ground-truth overlay, method filter (PCMCI+ / PC / Own PC / Ensemble), confidence threshold, operator constraints (right-click edge → Mark impossible / required).
- Node/edge inspection drawer.
- **Optional synced 3D mini-view** (toggle, bottom-right picture-in-picture): selecting a node highlights the physical component and vice versa.

### 6.3 What-If Simulator
- **Left:** actionable variables with current value, slider (−20…+20%), safe range shading, proposed change.
- **Center:** 3D machine with live component state and intervention animation.
- **Right:** baseline risk, predicted risk, CI, side effects, intervention cost, safety status.
- Primary **Run Simulation** button (sliders preview the change; the backend call runs on click). Secondary: "Verify in simulator", "Reset".

### 6.4 Compare (Correlation Trap)
| Conventional ML + SHAP | CausalTwin |
|---|---|
| Top correlated features (bar chart) | Discovered causal path |
| Suggested intervention | Suggested intervention |
| Simulated outcome, risk before → after | Simulated outcome, risk before → after |
- **Synchronized 3D replay:** two viewports side by side with linked cameras, playing both backend-verified scenarios on one shared timeline (play / pause / scrub).

### 6.5 Post-Mortem
- Failure timeline with event markers (fault, detection, recommendation, intervention, verification).
- Sensor history (synced charts), causal chain, root cause, contributing factors (stacked blame bar %).
- Intervention history and verification results.
- **Time scrubber → 3D machine shows its state at that moment** (from stored backend snapshots).
- Export PDF.

### 6.6 Metrics
- Graph: precision, recall, F1, SHD (per method comparison).
- Intervention effect MAE, failure prevention rate (CausalTwin vs SHAP baseline), Brier score.
- LLM numeric faithfulness, hallucination rate (base Qwen3 vs CausalExplain vs template).
- Tennessee Eastman benchmark table.
- Clean bar/line charts; every chart has a one-line takeaway caption.

---

## 7. Core UI Components

- **Risk Gauge:** semicircle, mono numeral, risk-scale color, trend arrow.
- **Time-to-Act Chip:** `⏱ Act within 9 min`; warning < 10 min, danger < 3 min.
- **Decision Card:**
```
┌───────────────────────────────────────────────┐
│ RECOMMENDED ACTION                 ⏱ 9 min    │
│ Raise Coolant Pressure  +7%                    │
│ Risk 82% ──► 31%  (CI 26–37%)  · Predicted     │
│ Path: Coolant Pressure → Motor Current → Fail  │
│ ✓ Placebo ✓ Random cause ✓ Subset   Conf 0.86  │
│ Side effects: Power draw +4% (within limits)   │
│ Not effective: Temperature (−2%), Vibration    │
│ "Explanation from CausalExplain…"   [AI]       │
│ [Verify in simulator]  [Why?]  [Show in 3D]    │
└───────────────────────────────────────────────┘
```
  Explanation source badge: **AI** (validated LLM) or **Template** (fallback).
- **Confidence Badge:** High ≥ 0.8 · Medium 0.6–0.8 · Low < 0.6 (⚠ + tooltip reason).
- **Alert Feed:** icon, mono timestamp, one-line message, deep link.
- **Toasts:** bottom-right, max 3 stacked, auto-dismiss 5s (faults persist until acknowledged).
- **Buttons:** Primary (accent), Secondary (surface-2 + border), Danger reserved for **⚡ Break the System**. 36px height, 2px focus ring.

---

## 8. Motion & Micro-Interactions

- Durations: 150ms hover/press · 250ms panels/drawers · 400ms graph changes · 800ms camera presets.
- Easing: `cubic-bezier(0.2, 0, 0, 1)`.
- Page transitions: 200ms fade + 8px slide (Framer Motion `AnimatePresence`).
- Smooth number tweening for all live KPIs.
- Hover a chart / graph node / list item → highlight the matching 3D component.
- Chart cursor sync across all sensor charts.
- Skeleton loaders, toast notifications, drawer/modal transitions, keyboard-reachable tooltips.
- **Rule:** every animation communicates an action, a state transition, or information. If it doesn't, remove it.

---

## 9. State Architecture

### 9.1 Zustand stores (`src/state/`)
| Store | Holds |
|---|---|
| `useTwinStore` | selectedComponent, hoveredComponent, selectedSensor, cameraPreset, renderMode (3D/2D) |
| `useSimStore` | connection status, latest sensor frame, machine health, activeFault, simulation status |
| `useGraphStore` | causal graph, selected node/edge, rootCausePath, confidence threshold |
| `useInterventionStore` | draft intervention, baseline snapshot, predicted result, verified result |

- Components subscribe with selectors to avoid re-renders.
- High-frequency sensor data is read inside `useFrame` via store `getState()` — not through React state.

### 9.2 Data flow
```
FastAPI WebSocket /ws/stream ──► wsClient ──► Zustand stores ──► 3D scene / charts / panels
REST (/graph, /whatif, /verify, /recommend, ...) ──► typed API client ──► stores
```
- Preserve existing API contracts; types generated from the FastAPI OpenAPI schema.
- Event types consumed: `sensor_frame`, `fault_injected`, `fault_detected`, `graph_diff`, `root_cause_found`, `recommendation_updated`, `verification_result`, `drift_alert`.
- **Never hardcode** sensor readings, failure probabilities, causal relationships, intervention outcomes, confidence scores or health states. Demo data appears only when the backend reports simulator/demo mode.

---

## 10. 3D Code Architecture

```
src/twin/
├── componentMap.ts              # component ↔ variables ↔ meshes ↔ camera presets
├── FactoryScene.tsx             # Canvas, environment, lights, floor, lazy-loaded
├── IndustrialMachine.tsx        # composes all assemblies
├── assemblies/
│   ├── MotorAssembly.tsx
│   ├── CoolingSystem.tsx
│   ├── CoolantPipe.tsx
│   └── BearingAssembly.tsx
├── indicators/
│   ├── SensorMarker.tsx
│   └── FaultIndicator.tsx
├── effects/
│   ├── CausalPath3D.tsx
│   └── InterventionAnimation.tsx
├── controls/MachineCameraControls.tsx
├── panels/ComponentInspectionPanel.tsx
└── fallback/Schematic2D.tsx
```
The 3D scene is separated from analytical dashboard components; they communicate only through the stores.

---

## 11. Performance

- Lazy-load the 3D scene (`React.lazy` + `Suspense` with skeleton).
- Compressed GLBs (Draco/meshopt), KTX2 textures where used, total 3D assets ≤ 5 MB.
- Instancing for bolts, fins, pipe clamps (`Instances`).
- `frameloop="demand"` when idle; invalidate on data updates; pause rendering when viewport is off-screen or tab hidden.
- Cap animation updates to the data rate; DPR clamp `[1, 1.75]`; shadows only from the key light, small shadow map.
- Dispose unused geometries/materials/textures on unmount.
- Target ≥ 50 FPS on a typical laptop iGPU; automatic 2D fallback below 25 FPS.

---

## 12. States

Every view handles:
- **Loading:** skeleton matching final layout (3D: machine silhouette skeleton).
- **Empty:** icon + one line + primary action ("Start simulator" / "Upload CSV").
- **Error:** what failed, why if known, Retry.
- **Disconnected:** banner over viewport, data marked stale, controls that need the backend disabled with tooltip.
- **Low data:** "Not enough data for a reliable graph yet (need ~500 samples, have 180)."

---

## 13. Accessibility

- WCAG 2.1 AA; full keyboard navigation (Tab through components and graph nodes, Enter to inspect, Esc to close).
- 3D viewport has an accessible component list alternative and live-region announcements for faults.
- Charts have text summaries; graph has a table view.
- Never color alone: shapes for node types, icons for status, labels on badges.
- Min hit target 32×32px; respects `prefers-reduced-motion`.

---

## 14. Implementation Rules

**Before:** inspect the repository, read this file, review existing pages/components and backend API responses, list working functionality, write an implementation plan.

**During:**
- Do not delete existing functionality or replace backend logic with mocks.
- No duplicate pages; no unnecessary dependencies.
- Strict TypeScript types; reusable components; clean structure.
- Handle loading, empty, error and disconnected states.
- Every button and interaction must actually work.
- Integrate into the working app — a visual prototype alone is not done.

---

## 15. Acceptance Criteria

1. Polished industrial control-room UI.
2. Overview has a realistic interactive 3D machine.
3. Components are selectable and inspectable.
4. Sensor indicators reflect live backend values.
5. Fault injection triggers meaningful 3D state changes.
6. Causal paths can be highlighted in the 3D machine.
7. What-If experiments drive the real simulation.
8. Intervention outcomes are reflected in 3D, with predicted vs verified clearly distinct.
9. React Flow graph remains fully functional.
10. Charts stay synchronized with simulation data.
11. All existing backend features continue to work.
12. Loading, error and disconnected states handled.
13. Responsive and performance-optimized, with 2D fallback.
14. Builds with zero TypeScript errors.

---

## 16. Visual System v2 (product redesign)

Supersedes colour/type values above where they differ. Rationale and audit: `docs/ui-audit.md`, `docs/design-references.md`.

**Principle.** Neutral first, colour only for meaning (ISA-101). The interface is grey; red/amber appear only for alarms.

**Palette.** base `#0A0C10`, raised `#111418`, line `#1E242C`, text `#E8ECF1`, muted `#8A94A3`, accent `#4C8DFF`. Semantic: cause = cyan, symptom = violet, failure = red, predicted = blue dashed, verified = green solid.

**Type.** Inter (UI) + JetBrains Mono (numbers). Scale 12/13/14/16/20/28/40/64/88. Radius 6 px in the app, 10 px on media/landing.

**Alarms.** Banner under the top bar: P1 red, P2 amber, P3 neutral; highest unacknowledged first, Acknowledge action, expandable history. Info/success use toasts only.

**Provenance labels.** Every number is tagged Live, Predicted, Verified or Recorded.

## 17. Routes

`/` landing, `/app` (+ `/app/graph|whatif|compare|postmortem|metrics`), `/twin` immersive. Pages are code-split; the landing does not load the dashboard bundle. "Open in Twin" links use `/twin?focus=<component>`.

## 18. Landing (`/`)

One persistent 3D stage behind 12 scroll sections (hero, trap, observe, discover, intervene, verify, proof, metrics, architecture, CausalExplain, walk, footer). Camera keyframes per section with dwell then travel; `E` toggles explore mode. Scenario data comes from `GET /scenarios/demo` (recorded, labelled as such). Reduced-motion and mobile variants drop parallax and heavy layers. Metrics are shown as measured, including unfavourable ones.

## 19. Immersive twin (`/twin`)

Factory-bay environment at real scale (~2.5 m machine). Modes: Cinematic (orbit + presets), Walk (WASD, pointer lock, 1.65 m eye, 1.4 m/s, collision), VR via WebXR (teleport, 30° snap turn, wrist panel, component panel, control-desk console, comfort vignette). WebXR was implemented but not tested on a headset in this environment.

## 20. Data-origin labels (counterfactual layer)

Every number from the counterfactual features carries one of: **Observed** (sensor data), **Predicted (model)** (forecast), **Counterfactual (model)** (abduction-based what-if on the observed run; blue "predicted" chip), **Verified (simulator)** (re-run on the true simulator; green chip). Inferred/imputed values (Sensor Truth Check) use a striped amber style (ring arc and "Inferred (model)" value on `/app/integrity`, striped note on the Overview). Route `/app/court` shows a tilted verdict stamp (green Supported, red Contradicted, amber Insufficient) above for/against evidence chips. Route `/app/memory` is the failure-memory map (one colour per fault type: cyan coolant, violet bearing wear, amber load spike, green lubricant leak); a confident match shows a cyan "Seen before" note on Overview. Route `/app/counterfactual` shows the Preventability curve (green points = cheapest safe fix, red shaded region and line = after the point of no return) beside the Multiverse timeline (observed = thick red, branches = dashed, outcome chips: failure red, at risk amber, survived green). The alarm bar shows a live "Preventable for MM:SS" chip (amber) or "Window closed" (red).

- `/app/fleet`: machine cards plus a links × machines matrix; amber intensity = deviation, flagged cells also carry "!" and a border (not colour alone).
