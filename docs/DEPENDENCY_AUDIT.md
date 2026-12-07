# Dependency audit

Run on 2026-12-06 with `pip-audit` (Python virtual environment, 127 packages) and `npm audit` (frontend). Output files kept outside the repository: `pipaudit2.json`, `npmaudit2.json`.

## Python (pip-audit)
**Result: no known vulnerabilities in 127 audited packages.**

Earlier in this work an audit of the same environment reported advisories for `filelock` (4.2.12) and `setuptools` (65.5.0). Both packages were upgraded (`filelock` 4.3.3, `setuptools` 84.2.1) and the re-run above confirms the advisories are gone. Backend regression after the upgrade: see TESTING_REPORT.md.

Scope note: the audit covers the development virtual environment, which includes optional extras (torch, transformers). The Docker backend image installs only `.[api,discovery]`; it was not scanned separately (no image scanner was run).

## Frontend (npm audit)
**Result: 6 advisories, all in development tooling (Vite dev server, Vitest). None of these packages is part of the production bundle served by the Docker frontend (static files behind nginx).**

| Package | Severity | Affected versions | Fixed in | Dependency type | Status |
|---|---|---|---|---|---|
| `vite` (direct, `^5.4.10`, installed 5.4.21) | high | <= 6.4.3 (8 advisories: dev-server path traversal in optimised-deps `.map` handling, `server.fs.deny` bypass on Windows alternate paths, cross-origin script execution via custom middleware, and five `launch-editor` issues) | 8.4.1 (major) | development | **Deferred**: needs a two-major-version upgrade (5 to 8) of the build tool |
| `esbuild` (via vite) | moderate | <= 0.24.2 (any website can send requests to the dev server and read the response) | with vite 8.4.1 | development | **Deferred** with vite |
| `vitest` (direct, `^2.1.9`) | critical | <= 4.1.10 (arbitrary file read/execute when the Vitest UI server is listening; path traversal in mocker redirect) | 5.1.2 (major) | development | **Deferred**: the Vitest UI server is not used and is not started by any script here |
| `tinypool` (via vitest) | critical | <= 2.1.1 (prototype-pollution gadget leading to code execution through worker options) | with vitest 5.1.2 | development | **Deferred** with vitest |
| `@vitest/mocker` (via vitest) | moderate | < 4.1.12 (mock-registration code injection, path traversal) | with vitest 5.1.2 | development | **Deferred** with vitest |
| `vite-node` (via vitest) | moderate | <= 2.2.0-beta.2 (through vite) | with vitest 5.1.2 | development | **Deferred** with vitest |

Reason for deferral: the only available fixes are major-version upgrades (vite 5 to 8, vitest 2 to 5). They change the build and test toolchain that the whole verified submission was built and tested with, and `npm audit fix --force` was deliberately not run. The advisories concern the local development server and test runner, which are only reachable from the developer's own machine while those tools run (the dev server binds to localhost by default). Mitigation until the upgrade: do not expose the Vite dev server or a Vitest UI server to a network, and do not browse untrusted sites while the dev server runs. A planned upgrade should be done as its own change with the full test suite.

### cross-spawn override
`package.json` pins `"overrides": {"cross-spawn": "7.1.2"}`. `npm ls cross-spawn` shows the only copy, under `@react-three/drei > cross-env`, resolved to 7.1.2 ("overridden"), and `npm audit` no longer lists `cross-spawn`. The override resolved that advisory.

## Other security review items
- No authentication on the API: the Docker compose file and scripts bind to `127.0.0.1`; do not expose the ports.
- CORS: origins come from `api.cors_origins` in `config.yaml` (localhost dashboard origins); not reviewed beyond that.
- No secrets or API keys anywhere in the repository (project rule); the configuration files contain none.
- Pickle model cache files under `data/` are loaded by the backend: only run it with a data directory you trust.
- Docker: container runs as a non-root user, ports bound to loopback, no privileged mode. See DOCKER_VERIFICATION_REPORT.md.
