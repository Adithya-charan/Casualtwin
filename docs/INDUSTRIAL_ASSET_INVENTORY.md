# Industrial asset inventory

All models are **procedural** (rebuilt in the factory redesign: shared cached geometry/materials in `twin/context/kit.tsx`, machines scaled 1.3–1.7×) (primitives built in code, no downloaded assets, so no licence terms apply). They are visual approximations, not CAD-accurate.

| Asset | Zone | Detail | Interactive | Telemetry | Status |
|---|---|---|---|---|---|
| Instrumented machine M-01 (motor, radiator/pump, pipes, bearings, shaft, housing, junction box) | – | Medium | 7 selectable components, 4 sensor markers | Simulator | Built |
| CNC machining centre | A | Medium: enclosure, glass doors, table, spindle, tool, nozzles, cabinet, control panel | Select, focus | None | Built (visual) |
| Six-axis robot | B | Medium: 6 joints, gripper, cable; idle sway | Select, focus | None | Built (visual) |
| Belt conveyor | C | Medium: frame, rollers, belt, products (illustrative motion) | Select, focus | None | Built (visual) |
| Hydraulic press | D | Medium: bed, columns, crown, cylinder, platen (illustrative stroke) | Select | None | Built (visual) |
| Hydraulic power unit | F | Low-medium | Select | None | Built (visual) |
| Air compressor and dryer | F | Low-medium | Select | None | Built (visual) |
| Electrical cabinets and cable tray | H | Low-medium | Select | None | Built (visual) |
| Cooling and lubrication skid (rotating fan) | G | Low-medium | Select | None | Built (visual) |
| Vision inspection station | I | Low-medium; no results shown | Select | None | Built (visual) |
| Safety barriers | J | Low | Select | None | Built (visual) |

Not built: second CNC types, SCARA/gantry/welding/palletizing robots, other conveyor types, AGVs, injection moulding, extrusion, stamping, bending, punching, gearbox/planetary assemblies as stand-alone equipment, structural columns, roof, overhead pipework, cutaway mode, level of detail.
Fault states are supported only for M-01 (through the simulator's fault kinds).

## Factory shell (visual only, `twin/context/FactoryShell.tsx`)
Concrete slab with expansion joints and machine pads; yellow zone outlines and green pedestrian dashes; 8 steel columns with base plates and yellow guards; roof rafters, purlins and bracing (ceiling visible from below only); 12 hanging luminaires; back and left corrugated walls with window band; overhead process pipes (blue/steel/red), compressed-air line with drop; main cable tray with rungs and a riser; ventilation duct, roof exhaust fans (illustrative rotation); mezzanine walkway with railing and stairs; maintenance platform; pallet rack with crates; floor pallets; workstation with monitor and tool cabinet; 3 e-stop stations; warning signs; extinguishers; zone name signs.
Equipment detail added: CNC tool-changer carousel, chip conveyor, T-slot table, vice; press side cylinders, red hydraulic lines, gauge, light curtain; robot motors, pallet, full safety fence with gate and interlock; conveyor side guards, diverter, photo-eyes, feeder chute, drive gearbox; hydraulic unit with sight glass and valve; compressor with head, motor, dryer, filter, gauges, safety valve, air line; electrical row of 7 cabinets with lamps, ladder, transformer; cooling skid with tank, two pumps, filters, valves, gauge, radiator and fan; inspection portal with two camera housings, light bar, reject cylinder, control box.
Not in the model: a robot cell with a second robot, welding/SCARA/gantry, horizontal CNC, turning centre, injection moulding, extrusion, gearbox/planetary assemblies, textures (materials are plain PBR colours).
