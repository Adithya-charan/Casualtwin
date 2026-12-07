# Innovation layer plan

Status legend: **built** = code + tests + measured; **planned** = not started in this checkout.

## Reusable pieces (audited)

| Need | Existing piece |
|---|---|
| Structural model | `scm/model.py` `StructuralCausalModel` (ridge-quadratic mechanisms, `persistent` held exogenous nodes, EWMA de-noising) |
| Cost model / candidates | `recommender/search.py` `plan_cost`, `GRID`, `ACTIONABLE` |
| Safety limits | `safety/guardian.py` `_hard_checks`, `safety/limits.py` |
| Ground truth | `simulator/engine.py` `fork(seed, n)`, `rollout`, `apply_intervention` |
| Live incident state | `api/service.py` `TwinService` (rows, incident, registry) |
| Frontend | `useFetch`, `Panel`, `Chip`, Recharts pages, stores |

## Features

| # | Feature | Module | Endpoints | UI | Tests | Status |
|---|---|---|---|---|---|---|
| 0 | Counterfactual core (abduction → action → prediction) | `counterfactual/core.py` | – | – | `test_counterfactual.py` (linear SCM with analytic answer; empty plan reproduces the observation) | built |
| 1 | Preventability Window | `counterfactual/preventability.py` | `GET /preventability/live`, `/preventability/{event_id}` | Post-Mortem curve, Overview chip | unit + evaluation vs simulator | built; accuracy 50% (both checks), timing error 37.5 s |
| 2 | Multiverse Rewind | `counterfactual/multiverse.py` | `POST /multiverse` | ribbon timeline | fidelity vs simulator | built (2D timeline; MAE 0.042 safe fix); 3D ribbons, ghost machines, VR lever, landing section **not built** |
| 3 | Sensor Truth Check | `integrity/sensor_truth.py` | `GET /integrity`, `POST /simulate/sensor-fault` | Sensors page (integrity rings, striped amber Inferred), Overview note, "Break a Sensor" | `test_sensor_truth.py`, API test, `evaluation/sensor_eval.py` | built; recall 62%, precision 82%, but 4/12 physical-fault runs falsely flagged (bearing wear → vibration); 3D sensor markers **not built** |
| 4 | Robust-across-graphs recommendations | `recommender/robust.py` | `GET /recommend?mode=robust` | robustness bar on Compare page | `test_robust.py`, API test, `evaluation/robust_eval.py` | built; 7 comparable incidents: robust 7/7 vs standard 6/7 prevented, cost 11.9 vs 7.6; 4/11 incidents had no robust plan; 10–20 s per call |
| 5 | Causal Fingerprints | `memory/fingerprints.py`, `memory/library.py` | `GET /fingerprints`, `/fingerprints/match`, `/fingerprints/{id}` | Memory page (PCA map, side-by-side order), Overview "Seen before" alert | `test_fingerprints.py`, API test, `evaluation/fingerprint_eval.py` | built; fault type 40/40, early confident match 39/39 (chance 25%, simulator only); post-mortem drill-down and right-rail compare link are simplified |
| 6 | Hypothesis Court | `hypothesis/court.py` | `POST /hypothesis`, `/hypothesis/experiment`, `/hypothesis/accept` | Court page (a page, not a drawer) | `test_court.py`, API test, `evaluation/court_eval.py` | built; Supported 9/9 right, Contradicted correct 77%, only 19% of true links supported; text parser is keyword rules, not CausalExplain |
| 7 | Fleet Causal Diff | `fleet/diff.py` | `GET /fleet` | fleet page (matrix; no 3D) | `evaluation/fleet_eval.py` | built; 3D mini-machines not built |

## Definitions used by features 1–2

- **Observed trajectory** `x_0..x_T`; failure time `T` (first step with failure_prob ≥ 0.8, or the failure event).
- **Abduction**: for every non-held node, `u_s = link(x_s) − link(mechanism(parents at s))` on the de-noised series. Held (exogenous) nodes are replayed as observed.
- **Action**: from branch time `t`, `do(X = X_ref·(1+δ))` with `X_ref` the mean of the five de-noised rows before `t`.
- **Prediction**: roll forward with the inferred noise up to `T`, zero noise after.
- **Prevented**: the peak counterfactual `failure_prob` over `[T, T+H]` is below the threshold (0.3).
- **Label**: results are *Counterfactual (model)*; a simulator re-run from the same state is *Verified (simulator)*.
