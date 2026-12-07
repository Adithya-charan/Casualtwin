import json
import statistics as st
import time
import warnings

warnings.filterwarnings("ignore")
import causaltwin.api.service as S  # noqa: E402 - after the warning filter
from causaltwin.api.service import TwinService  # noqa: E402 - after the warning filter
from causaltwin.explain.narrator import narrate  # noqa: E402 - after the warning filter


def timed(f, *a, **k):
    t = time.perf_counter()
    r = f(*a, **k)
    return r, time.perf_counter() - t


svc = TwinService()
_, t_train = timed(svc.train)
print("train/load cache s", round(t_train, 2))
svc.inject_fault("coolant_degradation", 0.8)
svc.advance(250)
print("narrator available:", svc.narrator.available, svc.narrator.error or "")
# stage timings (3 repeats each)
rows = {}


def rep(name, fn, n=3):
    ts = []
    for _ in range(n):
        _, d = timed(fn)
        ts.append(d)
    rows[name] = ts


def analyse_cold_shap():
    svc.baseline._importance_cache = None  # previous behaviour: global SHAP importance recomputed every call
    return svc.analyse(count=False)


rep("analyse, SHAP cache cleared (before)", analyse_cold_shap)
svc.analyse(count=False)
rep("analyse(count=False) (after)", lambda: svc.analyse(count=False))
inc = svc.analyse(count=False)
rep("history", svc.history)
rep("integrity", svc.integrity)
rep("preventability(live)", lambda: svc.preventability("live"))
recs = inc.result.recommendations
lead = next((r for r in recs if r.executable), recs[0]) if recs else None
facts = inc.facts[lead.rec_id] if lead else None
print("facts present:", facts is not None)
# diagnosis without llm
rep("diagnosis(llm=False) end-to-end", lambda: svc.diagnosis(False))
# LLM: cold load then warm generations (bypass cache)
if facts is not None and svc.narrator.available:
    t0 = time.perf_counter()
    out1 = narrate(facts, svc.narrator)
    cold = time.perf_counter() - t0
    print(
        "narrate cold (load+gen) s",
        round(cold, 2),
        "device",
        svc.narrator.device,
        "load_s",
        svc.narrator.load_seconds,
        "source",
        out1.get("source"),
        out1.get("status"),
        out1.get("latency_ms"),
    )
    warm = []
    for _ in range(3):
        t0 = time.perf_counter()
        o = narrate(facts, svc.narrator)
        warm.append(time.perf_counter() - t0)
    rows["narrate warm (model gen)"] = warm
    toks = len(svc._narration_cache)  # unused
    # token count / speed
    tok = svc.narrator._tok
    text = o.get("text", "")
    n = len(tok(text)["input_ids"]) if text else 0
    print("last narration tokens", n, "tok/s ~", round(n / max(warm[-1], 1e-9), 1))
    # diagnosis with LLM: first (miss) then repeat (hit)
    svc._narration_cache.clear()
    _, miss = timed(svc.diagnosis, True)
    hits = [timed(svc.diagnosis, True)[1] for _ in range(3)]
    rows["diagnosis(llm=True) cache MISS"] = [miss]
    rows["diagnosis(llm=True) cache HIT"] = hits
# serialization
d = svc.diagnosis(False)
rep("json serialize diagnosis", lambda: json.dumps(S.jsonable(d)))
for k, v in rows.items():
    print(f"{k:38s} median {st.median(v):7.3f}s  min {min(v):7.3f}  max {max(v):7.3f}  n={len(v)}")
