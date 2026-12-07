# API Documentation

Base URL `http://localhost:8000`. No authentication, no API keys. Interactive schema: `/docs` (FastAPI OpenAPI). Errors use `{"detail": "..."}`; 409 means "state does not allow it yet" (no history, or blocked by the Safety Guardian), 422 invalid input, 404 unknown id.

## Core (unchanged from the original spec)

| Method | Path | Purpose |
|---|---|---|
| GET | `/health`, `/status` | readiness, simulator state, risk |
| GET | `/frames?n=` | recent sensor rows |
| POST | `/ingest` | upload CSV/Parquet time series (+ events) |
| POST | `/simulate/start` `/stop` `/reset` | control the live simulator (`{"speed": n}`) |
| POST | `/simulate/fault` | `{"kind", "severity"}`; kinds: `coolant_degradation`, `bearing_wear_acceleration`, `load_spike`, `lubricant_leak` |
| GET | `/graph?source=live\|trained` | learned graph (edges with lag, strength, p, stability, confidence) |
| GET | `/graph/truth`, `/graph/history` | ground truth (simulator only); graph change log |
| POST | `/whatif` | `{"actions":[{"var","delta_pct","delay"}],"horizon":50}` → risk band, trajectories, side effects, **`effects`** (direct/indirect routes with lags), **`assumptions`**, `prediction_type: "interventional"` |
| GET | `/recommend?threshold=&top_k=` | `result.verdict` (`no_action_needed` / `feasible` / `human_review_required` / `no_safe_intervention`), `result.message`, ranked recommendations each with **`safety`** (Guardian report) and **`executable`**, `ineffective`, `baseline`, `postmortem`, `timing` |
| GET | `/baseline` | LightGBM + SHAP recommendation |
| POST | `/verify` | apply a recommendation (`rec_id`) or custom `actions` to a fork of the true simulator. Returns 409 if the Guardian rejected the plan |
| GET | `/explain/{rec_id}` | explanation text, `source` (`template` or `llm`), validator status, facts |
| GET | `/postmortem/{event_id}` | blame shares and causal chain (`latest` is accepted) |
| GET | `/timing` | time-to-failure and latest useful action delay |
| POST | `/constraints` | operator forbidden/required edges |
| GET | `/drift`, `/impact`, `/metrics`, `/scenarios/demo` | drift alerts, business impact, stored benchmark results, demo scenario |
| GET | `/report/{event_id}.pdf` | incident report |
| POST | `/ask` | narrow Q&A over engine facts |
| WS | `/ws/stream` | live frames, graph diffs, `recommendation_updated`, `verification_result`, `incident_resolved` |

## Added in this upgrade

| Method | Path | Body / query | Response (key fields) |
|---|---|---|---|
| GET | `/safety/limits` | | `limits`, `defaults` |
| POST | `/safety/limits` | partial map, e.g. `{"max_temperature": 95}` | new `limits`; re-runs the incident analysis. 422 on invalid values |
| GET | `/uncertainty?graph=live\|trained` | | `verdict` (`ok` / `insufficient_evidence`), `counts`, per-edge `evidence` (high/medium/low), `sample_size`, `lag_uncertain`, `reasons`, `assumptions` |
| GET | `/model/versions` | | `active_version`, `versions`, recent `outcomes` (predicted vs verified), `drift.status` (`insufficient_evidence` / `no_drift` / `drift_suspected`) |
| POST | `/model/refit?force=` | | `{refit: bool, reason}`; only replaces the model if held-out error improves |
| GET | `/timemachine?t=` | optional cut time | recorded series, `early_warnings`, `graph_changes`, `counterfactual` (labelled model-based), `claim` |
| GET | `/lab/config` | | hypotheses, sensors, candidate experiments, `evidence_type` |
| POST | `/lab/analyse` | `{"hypotheses"?, "observed"?, "experiments"?:[{"var","delta_pct"}]}` | `analysis_id`, per-hypothesis `prior`/`posterior`, ranked `experiments` (information gain in nats, expected accuracy, safety, verdict), `best_experiment`, `message`. 409 without history, 422 on bad names |
| POST | `/lab/run` | `{"analysis_id","experiment"}` | `posterior_before`/`posterior_after`, `observed_effect`, `most_plausible`. 409 if the experiment is unsafe, 404 for unknown id/experiment |

| GET | `/preventability/{event_id}` | `latest` or an incident id | `status`, `message`, `curve` (per moment: `steps_before_failure`, `min_cost`, `label`, `risk_after`), `point_of_no_return` (`steps_before_failure`, `ci_low_t`/`ci_high_t`, `last_fix`). Labelled Counterfactual (model). 404 unknown id, 409 not enough history |
| GET | `/preventability/live` | | forecast window for a failure still developing: `status` (`no_failure_projected` / `preventable_until` / `already_late` / `too_late`), `preventable_for_seconds`, `ci_*_steps`. Predicted (model) |
| POST | `/multiverse` | `{"t_branch"?, "interventions"?:[{"var","delta_pct"}], "horizon"?}` | `actual`, `branches[]` (`outcome`: `failure` / `at_risk` / `survived`, `peak_risk`, series), `earlier` (same fix 10 min earlier). Counterfactual (model) |
| GET | `/recommend?mode=robust` | `threshold?` | `robust` / `standard` plan views (`label`, `cost`, `robustness` = share of graph variants where it clears the threshold, `worst_risk`, `risk_by_variant`), `variants`, `message`, `guardian_note`. Predicted (model); 409 without history |
| GET | `/fingerprints`, `/fingerprints/{id}` | | Past incidents (`kind`, `source`, `fingerprint`, `fix_label`, `verified`), 2D map `x`/`y` in the list. First call seeds simulated history (~30 s). 404 unknown id |
| GET | `/fingerprints/match` | | `status`: `no_anomaly` / `uncertain` / `match` / `empty_library`, `message`, `similarity`, `match`, `current`. Similarity is not a probability |
| POST | `/hypothesis` | `{"text"}` or `{"source","target","max_lag"}` | `verdict` (`supported` / `contradicted` / `insufficient_evidence`), `evidence[]`, `experiment`, `evidence_lag`, `parsed_from`. Predicted (model). 422 if unreadable or invalid |
| POST | `/hypothesis/experiment` | `{"source","target","delta_pct"}` | Change applied to forks of the simulator: `effect_sd`, `effect_seen` (Verified (simulator)). 409 if not actionable or unsafe |
| POST | `/hypothesis/accept` | `{"source","target","lag"}` | Adds a required edge to the existing constraints and re-learns. 409 if forbidden |
| GET | `/fleet?machine=&source=&target=&gain=` | Edge-by-machine deviation matrix for a simulated 5-machine fleet; `gain=1` means all healthy |
| GET | `/integrity` | | Sensor Truth Check on the last 40 observed rows: `sensors[]` (`status`: `ok` / `real_change` / `sensor_fault_suspected` / `ambiguous`, `integrity` 0–1, `reported` (Observed), `imputed` (Inferred (model), only for suspected faults), `reason`), `trusted`, `imputed`, `excluded`, `injected_sensor_faults` (simulator ground truth, demo only). `status: insufficient_data` below 40 rows |
| POST | `/simulate/sensor-fault` | `{"var","kind":"offset\|drift\|stuck\|spike","magnitude"}` | Makes one live *sensor* report wrongly; the machine is unchanged. 400 for unknown kind/variable |

`recommendation_updated` events and incidents now carry `integrity` (which sensors were trusted, imputed or excluded when the recommendation was computed). Recommendations are computed from the *corrected* history: suspected sensors' recent readings are replaced by model-inferred values.

## Guardian report

```json
{"decision": "APPROVED|WARNING|REJECTED|HUMAN_REVIEW", "executable": true,
 "reasons": ["…"], "violated": ["throughput"],
 "checks": [{"name": "temperature", "kind": "hard", "limit": 95, "direction": "max",
             "baseline": 88.1, "predicted": 86.0, "status": "pass|warn|fail", "unit": " °C", "detail": ""}],
 "alternatives": ["rec-id"]}
```

## Example

```powershell
curl -X POST localhost:8000/simulate/start -H "Content-Type: application/json" -d "{\"speed\":50}"
curl -X POST localhost:8000/simulate/fault -H "Content-Type: application/json" -d "{\"kind\":\"coolant_degradation\",\"severity\":0.9}"
curl localhost:8000/recommend
curl -X POST localhost:8000/lab/analyse -H "Content-Type: application/json" -d "{}"
```

## Diagnosis and operator questions

- `GET /diagnosis?llm=true|false`: ten fields (why failing, causal links, sensor evidence, root cause, recommendation, why preferred, alternatives, counterfactual, uncertainty, preventability) built from engine results, plus `summary {text, source, model, status, reason, latency_ms}`. `status` is `accepted`, `rejected`, `failed`, `unavailable` or `not_needed`; anything but `accepted` shows template text.
- `POST /ask {question}`: rule-based intent first (`clarify`, `refuse_action`, `explain_graph`, why, what-if, root cause, lowest cost, sensor, preventability, robust comparison). The response carries `intent`. Nothing is ever executed.

`summary.status` may also be `timeout`. `GET /recommend?mode=robust` returns `no_plan_robust_everywhere`; when true the plan shown is only the best available and does not meet the target in every variant.
