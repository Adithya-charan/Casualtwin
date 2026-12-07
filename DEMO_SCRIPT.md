# Demo Script (about 4 minutes)

**Setup (before recording).** Backend: `cd backend; ..\.venv\Scripts\python -m uvicorn causaltwin.api.main:app` (wait for `/health` to say `ready`, about 15 s). Frontend: `cd frontend; npm run dev`, open `http://localhost:5173/app/overview`. Start the simulator once so history exists. Everything shown is simulated data; say so.

| Time | Screen | Say | Do |
|---|---|---|---|
| 0:00–0:20 | Overview | "Most AI tells you a machine will fail. We want to know *why*, and the smallest fix that actually works. This is a simulated factory machine; everything runs locally, no API keys." | Show the live sensors and the failure-probability gauge. |
| 0:20–0:50 | Overview → **Break the System** | "I inject a coolant fault. Temperature, vibration and motor current all rise together — classic correlation trap." | Click Break the System; watch the alarm banner appear. |
| 0:50–1:20 | Compare | "A LightGBM + SHAP baseline says temperature matters most, so it says cool the machine. CausalTwin says temperature is a symptom: coolant pressure drives motor current, which drives failure." | Show both recommendations and the causal path. |
| 1:20–2:00 | Compare → Verify | "Both fixes are applied to copies of the true simulator. The temperature fix leaves risk unchanged; the coolant fix brings it down." | On the Compare page click **Verify both in simulator** (not the Overview card button, which is disabled when the Safety Guardian asks for human review). If asked: this only tests the fix on a copy of the simulator; it does not apply it to the running machine. Read the verified numbers (do not quote numbers that are not on screen). Mention: in the simulated benchmark (41 incidents needing a fix) CausalTwin prevented 78% vs 0% for the SHAP baseline; the 0% applies only to the three baseline training seeds tested. CausalTwin is strongest on coolant faults (93%) and weak on bearing wear (50%) and load spikes (33%), each from only 6 incidents. |
| 2:00–2:30 | Safety | "Every recommendation passes a Safety Guardian first. If a fix would break a limit, it is rejected and cannot be applied; if nothing safe works, we say so instead of guessing." | Open Safety; tighten a limit, show a recommendation turn REJECTED or the "no safe intervention" message. |
| 2:30–3:00 | Evidence | "We show how much evidence stands behind each edge, and the assumptions no statistic can check — for instance hidden confounders." | Open Evidence; point at high/medium/low counts and the assumption list. |
| 3:00–3:30 | Experiments | "When two faults look alike, the lab ranks safe experiments by how much they would tell them apart. Changing temperature tells us nothing; a coolant change does." | Open Experiments → Analyse → Run the recommended experiment; point out it is simulated evidence. |
| 3:30–3:50 | Time Machine | "Replaying the incident: which sensors moved before the alarm, and what the model predicts if we had acted earlier — labelled as a prediction." | Open Time Machine. |
| 3:50–4:00 | Metrics | "We report where this is weak too: low discovery recall on short data, no edge over a raw-deviation baseline on Tennessee Eastman, and early warning that false-alarms on healthy runs." | Open Metrics. |

## Extra beats (add about 1.5 minutes if time allows)

| Screen | Say | Do |
|---|---|---|
| Overview card | "The card shows the causal chain (coolant pressure → motor current → failure), the predicted before/after risk with an uncertainty range, and the Safety Guardian's verdict. If the upper end of that range is still above the 30% target, the Guardian asks for human review instead of approving. It is conservative on purpose." | Point at the chain, the range and the Guardian badge. |
| What-If | "Seven sliders, one per actionable variable. Moving them only previews; Run Simulation asks the model what would happen. Changing temperature or vibration barely helps; coolant pressure does." | Raise Coolant Pressure, press Run Simulation, read the predicted risk (labelled Predicted). |
| Counterfactual | "Replaying this same run with one change. It also shows the last moment a safe fix still worked. These are model predictions, not simulator results." | Open Counterfactual; read the point-of-no-return line. |
| Assistant | "Same facts, in words. It states the Guardian's verdict exactly as the backend decided it; if the answer is human review, it says so." | Press Diagnose without LLM (instant, deterministic). Use the local-LLM button only if the model files are present; it is partially trained and its text is discarded for the template if it fails the checks. |

## Concepts to explain in one sentence each

- **Why correlation is not enough:** temperature rises with failure, but cooling the machine did not stop it (verified: still fails); the cause is upstream.
- **Causal discovery:** learn which variable moves which, and after how many minutes, from time-series data (PCMCI+, PC, our own PC); keep the links that stay stable across resamples.
- **Structural causal model:** one equation per variable, so we can set a variable by hand (`do(...)`) and let the effect flow downstream.
- **Counterfactual:** keep this run's own noise, change one thing, and replay.
- **Smallest effective fix:** search actionable variables over small changes and keep the cheapest one that brings predicted risk under the target.
- **Safety Guardian and human review:** hard limits, action size, side effects and evidence quality are checked first; weak evidence or an upper risk bound above target is withheld for a person.
- **What the results show:** in a stylised simulator with known ground truth, causal fixes prevented 78% of 41 incidents that needed a fix (90% bootstrap interval 68–88%) versus 0% for the SHAP baseline on three baseline training seeds; discovery is imperfect (best F1 0.50), early warning false-alarms on 40% of healthy runs, Tennessee Eastman (a published simulation, not plant data) shows no edge over a raw-deviation baseline.

## Demo risks and what to do

- First analysis after a fault can take 5–40 s on a loaded laptop. If the card still says "Analysing root cause…" after about 40 s, reload the page (the incident is already computed). Close other heavy apps first.
- Numbers change from run to run (the simulator is stochastic). Read what is on screen; do not quote figures from this script except the saved benchmark numbers above.
- Depending on the live state the Guardian may show **approved** or **human review**. Both are correct; say which one is on screen.
- If the 3D view reports a low frame rate, press "Switch to 2D schematic".
- The Compare table's "Instant risk at end of test" differs from the headline percentages on purpose (final minute vs whole window).

## Honest talking points (say them)

- Simulated machine; absolute numbers don't transfer to real plants.
- The SHAP baseline only falls for the trap depending on its training history (4 of 12 histories in our test).
- The explanation model (CausalExplain-0.6B) is not fully trained. Cards use the validated template; the partial adapter writes only the diagnosis paragraph.
- Docker files exist but are unverified (never built here). Hosting and the video are not done.

## If something breaks

Backend not ready → the app shows "Backend is starting…"; wait or press Retry. No incident yet → press Break the System and wait ~10 s. Port in use → stop the old uvicorn process.

## Assistant page (`/app/assistant`)

1. Break the System, wait for the alarm.
2. "Diagnose with local LLM" (first call loads the model, allow about 30 s). If the text is rejected the page says so and shows the template.
3. Ask "What happens if coolant pressure increases?" (it asks how much), then "...by 5%?".
4. Say plainly: simulated machine; the language model only writes the summary, all numbers come from the engine; the fine-tune is partial.
