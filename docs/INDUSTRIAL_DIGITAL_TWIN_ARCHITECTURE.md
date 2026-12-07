# Industrial digital twin: 3D architecture

- `twin/FactoryScene.tsx`: lighting, shadows, floor, camera controls, M-01 machine and `ContextScene`.
- `twin/componentMap.ts`: single source of truth linking components ↔ backend variables ↔ camera presets (including Top view, Isometric, Cell Overview).
- `twin/context/contextMap.ts` + `ContextScene.tsx`: 10 visual-context models (zones A–J subset), selectable via `ctx:*` ids that never reach the component map.
- `state/stores.ts` (Zustand): `selectedComponent`, `cameraPreset`, `zoomRequest`, `showContext`; the backend remains the single source of data (WebSocket stream + REST).
- `components/MachineHierarchy.tsx`: Factory → Line A → M-01 → component → variables with live status vs the backend safe range.
- `components/TwinViewport.tsx`: camera toolbar (presets, zoom in/out, reset, context toggle, 2D/3D, fullscreen), 2D schematic fallback, low-FPS prompt.
- Data path in the app: simulator → WebSocket frames → stores → panels/3D highlighting; fault → alarm → analysis (REST) → Guardian verdict (from backend facts) → Assistant.
- Performance measures present: instanced geometry for repeated parts, shared materials, shadow map limited to the cell, optional hide of context models, 2D fallback. Not implemented: LOD, progressive loading.
