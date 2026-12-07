# Security review (local, simulator-only product)

Scope: the FastAPI backend and React frontend as they exist in this repository. No authentication exists; the product is a local/offline demo and must not be exposed to an untrusted network as-is.

## Checked and found acceptable
- **Secrets / API keys:** none required or present; configuration holds no secrets.
- **SQL:** the only user-influenced identifier (`/ingest` `name`) reaches DuckDB through `ingestion.store._table`, which accepts only `[A-Za-z_][A-Za-z0-9_]*`; values are bound via DataFrame registration, never string-formatted.
- **Uploads:** `/ingest` caps each file at 20 MB, parses with pandas only (no execution), requires ≥200 rows and ≥3 numeric columns.
- **CORS:** explicit origin list from `config.yaml` (localhost dev ports), no credentials.
- **Machine scoping:** `?machine=` is validated against a fixed list; unknown → 404, not started → 409, never a silent fallback.
- **Assistant:** read-only; cannot trigger actuation; Guardian verdicts come from the backend.

## Fixed in this pass
- `/ingest` with an invalid `name` raised an unhandled `ValueError` (HTTP 500); it now returns 422 before touching the store (test added).

## Known / unresolved risks
- **No authentication or authorisation.** Every endpoint, including `/simulate/*`, `/model/refit`, `/constraints`, `/machines/*/start`, can be called by anyone who can reach the port. Acceptable for a local demo; required before any shared deployment.
- **Pickle cache:** the trained-model cache (`data/cache/*.pkl`) is loaded with `pickle.load`. It is written by this program in a local data directory; anyone who can write that directory can execute code. Do not point `data_dir` at an untrusted location.
- **Resource use:** each started machine costs CPU/RAM (capped at three); `/machines/{id}/start` trains a model on first use (~30 s) with no rate limiting.
- **Dependency audit** (`pip-audit`, `npm audit`) has not been run in this pass.
- Error messages from upload parsing echo the parser's message (`could not read upload: …`); no stack traces or paths are returned by design, but this was not fuzz-tested.
