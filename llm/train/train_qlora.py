"""Fine-tune Qwen3-0.6B into CausalExplain-0.6B with QLoRA (transformers + peft + bitsandbytes).

Fits a 6 GB card. Needs ``pip install torch transformers peft bitsandbytes accelerate``.

    python llm/train/train_qlora.py --data data/llm --out models/causalexplain-lora

LoRA rank 16 / alpha 32, lr 2e-4, 4-bit NF4 base weights, max length 1024. Only the assistant turn
contributes to the loss. (Unsloth is not required; it is faster but unreliable on Windows.)
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any

BASE_MODEL = "models/qwen3-0.6b"  # local copy of Qwen/Qwen3-0.6B (ungated); falls back to the hub id


def encode(tok: Any, messages: list[dict[str, str]], max_len: int) -> dict[str, list[int]] | None:
    """Tokenise a chat; labels are -100 everywhere except the final assistant message."""
    prompt = tok.apply_chat_template(messages[:-1], tokenize=False, add_generation_prompt=True, enable_thinking=False)
    full = prompt + messages[-1]["content"] + "<|im_end|>\n"
    p = tok(prompt, add_special_tokens=False)["input_ids"]
    f = tok(full, add_special_tokens=False)["input_ids"]
    if len(f) > max_len:
        return None
    return {"input_ids": f, "attention_mask": [1] * len(f), "labels": [-100] * len(p) + f[len(p):]}


def main() -> None:
    """Train the LoRA adapter and save adapter + tokenizer."""
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--data", type=Path, default=Path("data/llm"))
    ap.add_argument("--out", type=Path, default=Path("models/causalexplain-lora"))
    ap.add_argument("--epochs", type=float, default=2)
    ap.add_argument("--lr", type=float, default=2e-4)
    ap.add_argument("--batch", type=int, default=2)
    ap.add_argument("--accum", type=int, default=8)
    ap.add_argument("--max-len", type=int, default=1024)
    ap.add_argument("--max-train", type=int, default=0, help="cap training pairs (0 = all)")
    ap.add_argument("--base", default=BASE_MODEL)
    args = ap.parse_args()

    import torch
    from peft import LoraConfig, get_peft_model, prepare_model_for_kbit_training
    from transformers import (
        AutoModelForCausalLM,
        AutoTokenizer,
        BitsAndBytesConfig,
        DataCollatorForSeq2Seq,
        Trainer,
        TrainingArguments,
    )

    tok = AutoTokenizer.from_pretrained(args.base)
    model = AutoModelForCausalLM.from_pretrained(
        args.base,
        quantization_config=BitsAndBytesConfig(
            load_in_4bit=True,
            bnb_4bit_quant_type="nf4",
            bnb_4bit_compute_dtype=torch.float16,
            bnb_4bit_use_double_quant=True,
        ),
        device_map={"": 0},
    )
    model = prepare_model_for_kbit_training(model, use_gradient_checkpointing=True)
    model = get_peft_model(
        model,
        LoraConfig(
            r=16,
            lora_alpha=32,
            lora_dropout=0.0,
            task_type="CAUSAL_LM",
            target_modules=["q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj"],
        ),
    )

    def load(name: str, cap: int = 0) -> list[dict[str, list[int]]]:
        rows = [json.loads(line) for line in (args.data / f"{name}.jsonl").read_text(encoding="utf-8").splitlines() if line.strip()]
        if cap:
            rows = rows[::max(1, len(rows) // cap)][:cap]
        enc = [encode(tok, r["messages"], args.max_len) for r in rows]
        kept = [e for e in enc if e is not None]
        print(f"{name}: {len(kept)}/{len(rows)} pairs within {args.max_len} tokens")
        return kept

    train, val = load("train", args.max_train), load("val", 200)

    class DS(torch.utils.data.Dataset):  # type: ignore[type-arg]
        def __init__(self, items: list[dict[str, list[int]]]) -> None:
            self.items = items

        def __len__(self) -> int:
            return len(self.items)

        def __getitem__(self, i: int) -> dict[str, list[int]]:
            return self.items[i]

    trainer = Trainer(
        model=model,
        train_dataset=DS(train),
        eval_dataset=DS(val),
        data_collator=DataCollatorForSeq2Seq(tok, padding=True, label_pad_token_id=-100),
        args=TrainingArguments(
            output_dir=str(args.out / "runs"),
            per_device_train_batch_size=args.batch,
            per_device_eval_batch_size=args.batch,
            gradient_accumulation_steps=args.accum,
            num_train_epochs=args.epochs,
            learning_rate=args.lr,
            lr_scheduler_type="cosine",
            warmup_steps=0.05,
            logging_steps=5,
            eval_strategy="epoch",
            save_strategy="steps",
            save_steps=40,
            save_total_limit=2,
            fp16=True,
            optim="paged_adamw_8bit",
            seed=0,
            report_to="none",
        ),
    )
    ckpts = sorted((args.out / "runs").glob("checkpoint-*"), key=lambda p: int(p.name.split("-")[1])) if (args.out / "runs").exists() else []
    trainer.train(resume_from_checkpoint=str(ckpts[-1]) if ckpts else None)
    model.save_pretrained(str(args.out))
    tok.save_pretrained(str(args.out))
    print("saved adapter to", args.out)


if __name__ == "__main__":
    main()
