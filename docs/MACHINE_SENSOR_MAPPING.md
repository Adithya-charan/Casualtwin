# Machine and sensor mapping

Source of truth: `frontend/src/twin/componentMap.ts` (variables come from the simulator's 13 variables). Only **Machine M-01** is backend/simulator-connected.

| Component (3D) | Backend variables | Status |
|---|---|---|
| Electric Motor | motor_current, rpm, power_draw | Simulator-connected |
| Cooling System | coolant_pressure | Simulator-connected |
| Coolant Pipes | coolant_flow | Simulator-connected |
| Bearing Assembly | bearing_wear, vibration, lubricant_level | Simulator-connected |
| Shaft & Coupling | load | Simulator-connected |
| Housing & Base Frame | temperature, ambient_temp, acoustic_noise | Simulator-connected |
| Junction Box / Beacon | failure_prob, failure_event | Simulator-connected |

Physical sensor markers drawn on the machine: temperature, vibration, coolant pressure, motor current.

## Visual-only equipment (no variables, no health, no causal links)
CNC machining centre, six-axis robot, product conveyor, safety barriers, hydraulic press, hydraulic power unit, air compressor and dryer, electrical cabinets and cable tray, cooling and lubrication skid, vision inspection station. Defined in `twin/context/contextMap.ts` with no `variables` field by design.

## Equipment awaiting integration
Everything in the master prompt's zone lists that is not above (horizontal/turning CNC, SCARA, gantry, welding robot, injection moulding, extrusion, gearboxes as separate machines, etc.) is **not built**. No IDs were invented for them.

## Not available
A multi-machine factory ID → zone ID → machine ID hierarchy does not exist in the backend. The "Factory → Line A → Machine M-01 → component → variable" chain shown in the hierarchy panel is the only real one. The Fleet page compares five *simulated* machines statistically; they are not placed in the 3D scene.
