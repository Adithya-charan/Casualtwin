# GPU performance report

Everything below was measured; nothing is estimated. Intel Iris Xe and software-rendering results are labelled as such and are **never** presented as RTX 3050 results.

## Test machine and browser
| Item | Value |
|---|---|
| GPU used for the RTX runs | NVIDIA GeForce RTX 3050 6GB Laptop GPU (the laptop also has an Intel Iris Xe) |
| How the RTX was selected | Windows per-app GPU preference for `chrome.exe` (`GpuPreference=2`, high performance), set with your permission |
| Browser | Google Chrome 158.0.8127.108, **headed** (a visible window), driven by Playwright |
| Renderer string reported by the page (WebGL debug info) | `ANGLE (NVIDIA, NVIDIA GeForce RTX 3050 6GB Laptop GPU (0x000025AC) Direct3D11 vs_5_0 ps_5_0, D3D11)` |
| Viewport / device pixel ratio | 1600 x 900, ratio 1 |
| Graphics setting | the application's default quality; the automatic "low quality" fallback was **not** triggered in any run (`auto_low_quality: false`) |
| Page | the overview with the robot cell camera preset and the robot selected |

## Measurements taken
All numbers come from the application's own frame counter (`window.__ctPerf`) read 2.5 s after the camera settled, saved in `docs/robot-verification/summary.json` and `docs/line-verification/summary.json`.

| Run | Scene | Frames per second at start |
|---|---|---|
| Robot pick-and-place verification (3 cycles) | robot cell with conveyor and three-slot tray, before the production-line extension | **52.1** |
| Production-line verification, run 1 | robot cell with CNC, inspection platform, output conveyor and rejection bin | 35.0 |
| Production-line verification, run 2 | same scene | 57.0 |
| Production-line verification, run 3 (the one whose screenshots are saved) | same scene | 44.7 |

The spread (35 to 57 fps) is run-to-run variation of a single sample taken while the scene was still settling and other applications were running; it is not a controlled benchmark. The "about 52 FPS" figure belongs to the earlier robot-cell scene; the production-line scene is heavier (it adds a CNC with animated parts, an inspection station, an output belt, a bin and HTML status tags) and measured 35 to 57 fps in three runs.

## Robot cycle results on the RTX 3050
- Pick-and-place only (3 cycles): picked 3, placed 3, grab error at most 0.07 mm, place error at most 0.22 mm, part-to-gripper gap 0 mm, maximum carry distance 4.46 m, no console errors.
- Production line (4 cycles, `docs/line-verification/summary.json`): machined 4, passed 3, rejected 1; every CNC state (waiting, loading, processing, processing complete, unloading) and every inspection state (waiting, scanning, PASS, FAIL) was seen; all six part locations (belt, gripper, CNC, inspection, output conveyor, bin) were visited; part-to-gripper gap 0 mm; station grab/release errors at most 0.06 mm; no console errors.

## Not measured
- GPU utilisation and VRAM (`nvidia-smi` sampling) were not recorded for these runs.
- No per-quality-level (Low / Medium / High) comparison and no all-machines-scene benchmark were run in this pass.
- Iris Xe and software-rendering numbers were not re-measured in this pass. Observed in this session only: the embedded browser pane of the desktop app renders on the Intel GPU at about 2 frames per second and switches itself to low quality; headless Chromium renders a few frames per second. The earlier Iris Xe measurement is recorded in `KNOWN_LIMITATIONS.md` (Robot arm section, original robot version).
- Battery, thermal and long-duration behaviour.

## How to undo the Chrome GPU preference
Either in Windows: Settings > System > Display > Graphics > Chrome > Options > "Let Windows decide", or remove the entry:

```powershell
Remove-ItemProperty -Path "HKCU:\Software\Microsoft\DirectX\UserGpuPreferences" -Name "C:\Program Files\Google\Chrome\Application\chrome.exe"
```
(Restart Chrome afterwards. The other entries in that key belong to other applications and were not touched.)
