# CausalExplain-0.6B training attempts (20 November 2026, times IST, approximate)

| | Run 1 | Run 2 |
|---|---|---|
| Started | 18:43 | 20:19 |
| Pairs used, max length | 2084 of 2084, 1024 tokens | 1982 of 2084, 768 tokens |
| Planned steps | 262 | 248 |
| Checkpoint saving | off (`save_strategy="no"`) | every 40 steps |
| Last step seen | 176 | 62 |
| End | `RuntimeError: CUDA error: out of memory` | cause not recorded |
| Saved | nothing | `checkpoint-40` |

## Evidence

Run 1: only the development session record, a transcript kept outside this project
(session `427a1779-b874-49c4-8464-65968c094f61`): line 4791 (start, 262 steps), line 5543 (step 176),
line 5549 (out-of-memory error), line 6194 (saving was off). Run 2 wrote over Run 1's `data/llm/train.log`.

Run 2: transcript line 6209 (saving turned on) and 6210 (248 steps); `data/llm/train.log` (ends at 62/248);
`models/causalexplain-lora/runs/checkpoint-40/trainer_state.json` (`global_step` 40, `max_steps` 248,
loss 0.0495).

This file is a summary written on 5 December 2026, not an original log.
