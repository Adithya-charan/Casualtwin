import statistics as st
import time
import warnings

import torch

warnings.filterwarnings("ignore")
from peft import PeftModel  # noqa: E402 - after the warning filter
from transformers import AutoModelForCausalLM, AutoTokenizer  # noqa: E402 - after the warning filter

base = "models/qwen3-0.6b"
ad = "models/causalexplain-lora/runs/checkpoint-40"
tok = AutoTokenizer.from_pretrained(base, local_files_only=True)
prompt = tok.apply_chat_template(
    [
        {
            "role": "user",
            "content": "Explain in four sentences why a machine's coolant pressure dropping raises motor current and failure risk.",
        }
    ],
    tokenize=False,
    add_generation_prompt=True,
    enable_thinking=False,
)


def run(model, device, label, n=96, reps=3):
    inp = tok(prompt, return_tensors="pt").to(device)
    with torch.no_grad():
        model.generate(**inp, max_new_tokens=8, do_sample=False, pad_token_id=tok.eos_token_id)  # warm
    ts = []
    for _ in range(reps):
        if device == "cuda":
            torch.cuda.synchronize()
        t = time.perf_counter()
        with torch.no_grad():
            out = model.generate(
                **inp, max_new_tokens=n, min_new_tokens=n, do_sample=False, pad_token_id=tok.eos_token_id
            )
        if device == "cuda":
            torch.cuda.synchronize()
        ts.append(time.perf_counter() - t)
    print(
        f"{label:34s} {n / st.median(ts):6.1f} tok/s  (median {st.median(ts):.2f}s, range {min(ts):.2f}-{max(ts):.2f})",
        flush=True,
    )
    return out


dev = "cuda"
m = AutoModelForCausalLM.from_pretrained(base, local_files_only=True, dtype=torch.float16).to(dev)
m = PeftModel.from_pretrained(m, ad, local_files_only=True).eval()
o1 = run(m, dev, "cuda fp16 peft (current)")
m = m.merge_and_unload().eval()
o2 = run(m, dev, "cuda fp16 merged adapter")
print(
    "greedy outputs identical (peft vs merged, 96 tok):",
    bool((o1[0] == o2[0]).all().item()) if o1.shape == o2.shape else False,
)
del m
torch.cuda.empty_cache()
c = AutoModelForCausalLM.from_pretrained(base, local_files_only=True, dtype=torch.float32)
c = PeftModel.from_pretrained(c, ad, local_files_only=True).merge_and_unload().eval()
run(c, "cpu", "cpu fp32 merged adapter", n=48, reps=2)
