# Docker verification report

Date of run: 2026-12-06. Host: Windows 11, Docker Desktop (Docker Engine 29.10.1, WSL2 backend, 7.6 GiB for the VM). Everything below was executed; nothing is assumed.

## Result in one line
**Passed** after one environment fix: the images build, both containers start, the backend reports healthy, the dashboard works against it, a clean demo with a fault, diagnosis, recommendations, machine scoping and the assistant fallback all work, and stop / restart work.

## What blocked the first attempts (environment, not the code)
| Attempt | Outcome | Cause |
|---|---|---|
| 1 | build failed: `metadata_v2.db: read-only file system` | the **C: drive had 0 GB free**; Docker Desktop's VM disk was on C: (also `docker system df` I/O errors and "paging file is too small") |
| 2 | build failed: `rpc error ... EOF` | Docker's VM disk had just been moved; a local frontend build ran at the same time under memory pressure and the build daemon dropped |
| 3 | build failed: engine not running | the engine had stopped after attempt 2 |
| 4 | **built successfully** | engine restarted, nothing else running |

Fix applied (you chose this): Docker Desktop's disk image location was set to `F:\DockerData` (`CustomWslDistroDir` in `%APPDATA%\Docker\settings-store.json`), and the old, damaged `docker_data.vhdx` (2.5 GB, containing only images pulled during this verification) was deleted from C:. C: still has only about 3 GB free; **free more space on C:** for stability (Windows itself complained about the paging file).

To undo: remove `CustomWslDistroDir` from that settings file or change the location back in Docker Desktop > Settings > Resources > Advanced.

## Changes made to the Docker files in this pass
- `backend/Dockerfile`: runs as a non-root user (`uid 10001`, `twin`); `HEALTHCHECK` against `GET /health`; only `data/` and `docs/results/` are writable. The optional LLM extras are not installed.
- `.dockerignore` (new, repository root) and `frontend/.dockerignore` (new): keep `.venv`, `data`, `models`, `node_modules`, logs and caches out of the build context.
- `docker-compose.yml`: ports published on `127.0.0.1` only (done earlier); no secrets, no `privileged`, no extra capabilities, no environment variables; `models/` mounted read-only.

## Executed checks
| Step | Evidence | Result |
|---|---|---|
| Build | `causaltwin-backend:latest` 2.25 GB, `causaltwin-frontend:latest` 87.9 MB | pass |
| Start | `docker compose up -d`, both containers `Up` | pass |
| Health | backend `Up ... (healthy)` within 5 s; `GET /health` -> `{"ok":true,"status":"ready","ready":true}` | pass |
| Non-root | `docker exec ... id` -> `uid=10001(twin)` | pass |
| Ports | published as `127.0.0.1:8000->8000` and `127.0.0.1:5173->80` | pass |
| Frontend | `GET http://127.0.0.1:5173` -> 200; opened in the browser: "Connected", "Live sim", live alarm "Root cause: Coolant Pressure (100% of the risk)"; no console errors; CORS preflights (OPTIONS) -> 200 | pass |
| Clean demo | `POST /simulate/reset` then `/simulate/start`: M-01 running, risk 0.7%, no faults | pass |
| Fault | `POST /simulate/fault coolant_degradation 0.8`: risk rose to 99.8% | pass |
| Recommendations | `GET /recommend`: top `coolant_pressure +12%`, risk 0.98 -> 0.30 (CI 0.27 to 0.34), 5 ineffective interventions listed | pass |
| Diagnosis | `GET /diagnosis?llm=false`: causal chain Coolant Pressure -> Motor Current -> Failure Probability (stability 100%) | pass |
| Baseline | `GET /baseline`: top SHAP feature `temperature`, -20% (the correlation trap, as designed) | pass |
| Assistant without a model | `/status` reports `llm.available=false, "model file not found"`; `POST /ask` still answers | pass |
| Machine scoping (API) | `/ask?machine=M-02` -> `intent.machine=M-02`; `/ask` -> `M-01`; a fault on M-02 left M-01's fault list untouched and vice versa | pass |
| Machine scoping (UI) | choosing M-02 in the container UI: 14 requests carried `machine=M-02`; only `/machines` and `/machines/M-02/start` are unscoped | pass |
| Shutdown | `docker compose down`: 3 s, 0 containers left | pass |
| Restart | `up -d` again: healthy in 5 s; M-01 started, no faults, M-02/M-03 not started (simulator state is not persisted, by design) | pass |
| Persistence | `data/fingerprints.duckdb` grew from 12 KB to 799 KB on the host mount (written by the container); the pickled model cache files were not rewritten (unchanged modification times, so whether the container read them was not separately confirmed) | pass (database); cache use unconfirmed |

## Not verified / limitations
- The compose file uses the host mount `./data` and `./docs/results`; ownership on Windows bind mounts worked for the non-root user here, but on a Linux host the mounted folders must be writable by uid 10001.
- No authentication exists; the stack is only safe because it is bound to loopback.
- The container has no LLM model and no `llama-cpp`; the LLM path inside Docker was **not** exercised (the template explainer is the verified path).
- Image scanning (for example `docker scout`) was not run: the Docker CLI plug-ins failed to start while C: was full.
- Only M-01/M-02 were exercised in the container; M-03 was verified outside Docker.
- A port-8000 listener was still reported once, right after `docker compose down`; the next `up` worked normally, so this was a lingering Docker port proxy, not investigated further.

## Status note (2026-12-06)
The verification above was done on the build of that date. Afterwards the frontend gained the production line on the landing page and `/twin`, the assistant was rewritten (backend and `AskPanel`), and a few e2e specs were added. No Dockerfile, compose file or dependency manifest changed, but the image was **not rebuilt or re-run** with those changes; the results above describe the earlier image. To pick up the new code run `docker compose up --build`.
