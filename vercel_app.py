"""Vercel entrypoint: the unchanged CausalTwin FastAPI app, served under ``/api`` on the site's domain.

Runtime state (live simulator, faults, incidents) lives in this process only. It is lost when Vercel
recycles the instance; the frontend then reconnects to a freshly started machine.
"""

from __future__ import annotations

import json
import logging
import shutil
import tempfile
import time
from pathlib import Path
from typing import Any

import vercel_settings  # must stay before any causaltwin import

from causaltwin.api.main import create_app
from causaltwin.api.service import TwinService

logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s %(message)s")
log = logging.getLogger("causaltwin.vercel")

# Only the temp directory is writable on Vercel.
DATA_DIR = Path(tempfile.gettempdir()) / "causaltwin"
DATA_DIR.mkdir(parents=True, exist_ok=True)
_library = vercel_settings.BUNDLE / "fingerprints.duckdb"
if _library.exists() and not (DATA_DIR / _library.name).exists():
    shutil.copyfile(_library, DATA_DIR / _library.name)

_cached = len(list((vercel_settings.BUNDLE / "cache").glob("twin-*.pkl")))
log.info("prebuilt models: %d, incident library: %s", _cached, _library.exists())


class StripApiPrefix:
    """Vercel forwards the public path unchanged, so ``/api/status`` must reach the ``/status`` route."""

    def __init__(self, app: Any) -> None:
        self.app = app

    async def __call__(self, scope: dict[str, Any], receive: Any, send: Any) -> None:
        path = scope.get("path", "")
        if scope["type"] in ("http", "websocket") and (path == "/api" or path.startswith("/api/")):
            stripped = path[4:] or "/"
            scope = {**scope, "path": stripped, "raw_path": stripped.encode("utf-8")}
        await self.app(scope, receive, send)


config = vercel_settings.production_config(str(DATA_DIR))
service = TwinService(config)
# Load before serving: otherwise a freshly started instance answers 503 while others work.
_started = time.perf_counter()
service.train()
_scenario = vercel_settings.BUNDLE / "scenario.json"
if _scenario.exists():
    service.load_scenario(json.loads(_scenario.read_text(encoding="utf-8")))
log.warning("instance ready: model loaded in %.1f s", time.perf_counter() - _started)  # warning: visible in logs

app = create_app(config, service=service)
app.add_middleware(StripApiPrefix)
