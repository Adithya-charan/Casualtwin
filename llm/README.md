# CausalExplain-0.6B (training pipeline)

Turns the causal engine's `facts` JSON into a readable explanation. Everything here is ungated and
needs no API key. **Status: the fine-tune is incomplete.** A run stopped after about 62 of 248 steps; the last saved
checkpoint is step 40 (`models/causalexplain-lora/runs/checkpoint-40`). The app uses that partial adapter
for the diagnosis paragraph (first run measured in `docs/results/narrator_first_run.json`; extended run in `docs/results/narrator_extended.json`; template-generated cases only). Training data covers only one
fault kind (see `data/llm/stats.json`). No GGUF has been exported.

| Step | Command |
|---|---|
| 1. Generate pairs (facts -> template-written explanation, paraphrase variants) | `python llm/data_gen/generate.py` -> `data/llm/{train,val,test}.jsonl`, `stats.json` |
| 2. Fine-tune Qwen3-0.6B with QLoRA (transformers + peft + bitsandbytes; local GPU or a free Kaggle/Colab T4) | `python llm/train/train_qlora.py` (downloads `Qwen/Qwen3-0.6B`, ~1.2 GB) |
| 3. Merge LoRA and export GGUF Q4_K_M | `python llm/export/merge_and_quantize.py` -> `models/causalexplain-0.6b-q4_k_m.gguf` |
| 4. Evaluate | `python llm/eval/evaluate.py --gen template --json docs/results/llm.json` (or `--gen gguf --model ...`) |

The test split uses a fault kind (`load_spike`, as recorded in `data/llm/stats.json`) that is absent from
training; training sees one fault kind.
Metrics: numeric faithfulness (every number appears in `facts`), hallucination rate (variables not in
`facts`), uncertainty compliance (low-confidence cases flagged). At runtime the number validator
always runs and any LLM output that fails it is replaced by the template, so the product never
depends on the model being perfect.
