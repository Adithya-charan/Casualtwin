# Deploying CausalTwin on Vercel

**Production:** https://causaltwin-theta.vercel.app (all data on it is simulated)

One Vercel project (`causaltwin`) serves both parts on one domain: the Vite frontend at `/`, the FastAPI backend at
`/api/*` (including the WebSocket `/api/ws/stream`). No database service, no environment variables, no API keys.

## How it is put together

| Piece | Detail |
|---|---|
| `vercel.json` | Two Vercel "services" (a beta feature): `web` (root `frontend/`, Vite, SPA fallback) and `api` (root `.`, FastAPI, `vercel_app:app`); `/api/(.*)` goes to `api`, everything else to `web` |
| `vercel_app.py` | Strips the `/api` prefix, loads the prebuilt model **before** serving any request |
| `vercel_settings.py` | Production configuration (see "What differs from a local run") |
| `scripts/vercel_build.py` | Build step (`[tool.vercel.scripts]` in `pyproject.toml`): trains M-01, M-02, M-03, seeds the incident library, records the landing-page scenario, bundles `libgomp` for LightGBM |
| Runtime | Python 3.12 (CI tests on 3.11), region `iad1`, `maxDuration` 300 s |
| Function size | about 397 MB (limit 500 MB). Vercel reports that it optimises dependencies at this size and installs them when an instance starts |

## Deployment audit

| Item | Result on Vercel |
|---|---|
| REST API, WebSocket stream, simulator, causal engine, recommender, Safety Guardian, assistant, PDF report | Works |
| PyArrow | Did not fit (first build: 560 MB > 500 MB). Removed; DuckDB reads and writes Parquet |
| Local language model (Qwen3 + adapter), PyTorch | Not deployed (too large). Validated template explanations are used |
| tigramite, causal-learn | Not installed; the project's own discovery implementation is used, as in the default local setup |
| Training at start-up | Moved to the build step |
| Writable disk | Only the temp directory; incident library is copied there. Nothing persists |
| Long-lived in-memory state | Not durable (see limitations) |

## Deploy and redeploy

Requirements: a Vercel account (Hobby is enough) connected to the GitHub repository.

First time: Vercel dashboard → Add New → Project → import `Adithya-charan/Casualtwin`. Keep the repository root as the root
directory; `vercel.json` supplies the build settings. No environment variables.

Every push to a branch creates a preview deployment; a push to `main` deploys production. Redeploy:

```
git checkout vercel-deploy
git push origin vercel-deploy      # preview: test it first
git checkout main
git merge --ff-only vercel-deploy
git push origin main               # production
```

Rollback: Vercel dashboard → Deployments → a previous production deployment → Instant Rollback.

Optional variables are listed in `.env.example`.

## Check a deployment

1. `/api/health` and `/api/ready` return 200.
2. The top bar shows "Connected"; the failure-risk gauge updates.
3. "Break the System" → coolant degradation → wait for the recommendation (can take up to about 50 s) → "Verify in simulator".
4. Open `/app/graph` directly and refresh; open `/twin`.

## What differs from a local run

- **Locked actions** (HTTP 403, message shown in the UI): editing Safety Guardian limits, operator graph constraints,
  saving a Hypothesis Court result, model refit, CSV upload. The site has no login, so these are not offered to the public.
- The simulated machine **holds while an incident is analysed**. Analysis takes tens of seconds on the single CPU, and without
  the hold the fault would progress far past the state the recommendation was computed for.
- The simulation pauses when no browser is watching.
- M-02 and M-03 are created automatically on whichever server instance receives a request for them.
- No local language model.

## Limitations on Vercel

- **State lives in one server instance's memory.** It resets when Vercel recycles the instance or on redeploy. Vercel may run
  several instances that do not share state: an injected fault or an incident on one may not be visible to a request served by
  another. One `409 Conflict` from "verify" was seen during testing right after a burst of parallel requests; it did not
  reproduce, and its cause is not confirmed.
- Visitors served by the same instance **share one machine**: anyone can start, pause, reset or inject a fault.
- Heavy analyses are slow (see `docs/TESTING_REPORT.md`).
- A WebSocket closes when the function reaches 300 s; the browser reconnects by itself.
- Request bodies are limited to 4.5 MB by Vercel.
- The `/api/docs` page is not expected to work behind the `/api` prefix; the schema is at `/api/openapi.json`.
- The Docker image was not rebuilt or re-verified after these changes.

## Troubleshooting

| Symptom | Likely cause and action |
|---|---|
| Build fails with `LAMBDA_SIZE_EXCEEDED` | A new dependency pushed the function over 500 MB. Remove it, or try `VERCEL_SUPPORT_LARGE_FUNCTIONS=1` (beta, not tested here) |
| LightGBM cannot load `libgomp.so.1` | Check the build log for `bundled /usr/lib64/libgomp.so.1` |
| "model is training" (503) | An instance served a request before loading. Check the runtime log for `instance ready: model loaded in … s` |
| Page loads but stays "Disconnected" | Check `/api/health`, then the runtime logs; press Retry |
| Preview URL asks for a login | Preview deployments are protected; sign in to Vercel or create a share link |
