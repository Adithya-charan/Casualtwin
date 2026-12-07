"""Vercel build step: train every live machine once so a cold function only has to load the result.

Run by ``[tool.vercel.scripts]`` in ``pyproject.toml``. Writes ``vercel_bundle/``; nothing is downloaded.
"""

from __future__ import annotations

import ctypes.util
import json
import shutil
import sys
import time
import warnings
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import vercel_settings


def bundle_libgomp() -> None:
    """Ship the build image's OpenMP runtime: the function image may not include it."""
    if sys.platform != "linux":
        return
    candidates = [Path("/usr/lib64/libgomp.so.1"), Path("/usr/lib/x86_64-linux-gnu/libgomp.so.1")]
    found = next((p for p in candidates if p.exists()), None)
    if found is None:
        print(f"libgomp not found at {[str(c) for c in candidates]} (find_library: {ctypes.util.find_library('gomp')})")
        return
    vercel_settings.LIBGOMP.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(found.resolve(), vercel_settings.LIBGOMP)
    print(f"bundled {found}")


def main() -> None:
    warnings.filterwarnings("ignore")
    from causaltwin.api.service import TwinService, jsonable
    from causaltwin.hierarchy import LIVE_MACHINE, LIVE_MACHINES, LIVE_SEEDS

    shutil.rmtree(vercel_settings.BUNDLE, ignore_errors=True)
    vercel_settings.BUNDLE.mkdir(parents=True)
    start = time.perf_counter()

    service = TwinService(vercel_settings.production_config(str(vercel_settings.BUNDLE)))
    service.train(use_cache=False)
    print(f"trained {LIVE_MACHINE} ({time.perf_counter() - start:.0f}s)", flush=True)
    recorded = jsonable(service.recorded_scenario())  # the landing page's replay
    (vercel_settings.BUNDLE / "scenario.json").write_text(json.dumps(recorded), encoding="utf-8")
    _, library = service.memory()  # seeds the simulated incident library
    for machine in LIVE_MACHINES:
        if machine != LIVE_MACHINE:
            service.spawn_machine(machine, LIVE_SEEDS[machine])
            print(f"trained {machine} ({time.perf_counter() - start:.0f}s)", flush=True)
    library.close()
    bundle_libgomp()
    files = sorted(p for p in vercel_settings.BUNDLE.rglob("*") if p.is_file())
    for p in files:
        print(f"  {p.relative_to(vercel_settings.BUNDLE)}  {p.stat().st_size / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
