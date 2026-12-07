"""Merge the LoRA adapter into the base model and export a Q4_K_M GGUF (~400-500 MB).

    python llm/export/merge_and_quantize.py --adapter models/causalexplain-lora \
        --out models/causalexplain-0.6b-q4_k_m.gguf

Uses Unsloth's built-in llama.cpp exporter. The result is loaded at runtime by ``llama-cpp-python``
(set ``llm.model_path`` in ``config.yaml``).
"""

from __future__ import annotations

import argparse
import shutil
from pathlib import Path


def main() -> None:
    """Merge + quantise."""
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--adapter", type=Path, default=Path("models/causalexplain-lora"))
    ap.add_argument("--out", type=Path, default=Path("models/causalexplain-0.6b-q4_k_m.gguf"))
    ap.add_argument("--quant", default="q4_k_m")
    args = ap.parse_args()

    from unsloth import FastLanguageModel

    model, tok = FastLanguageModel.from_pretrained(str(args.adapter), max_seq_length=1024, load_in_4bit=False)
    tmp = args.out.parent / "gguf-export"
    model.save_pretrained_gguf(str(tmp), tok, quantization_method=args.quant)
    produced = sorted(tmp.glob("*.gguf"))
    if not produced:
        raise SystemExit("export produced no .gguf file")
    args.out.parent.mkdir(parents=True, exist_ok=True)
    shutil.move(str(produced[-1]), args.out)
    print("wrote", args.out)


if __name__ == "__main__":
    main()
