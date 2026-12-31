"""Offline text-to-image inference. Only pinned local model files are loaded."""
import json
import os
import sys
from functools import lru_cache
from pathlib import Path

ROOT = Path(__file__).resolve().parent
RUNTIME = ROOT / ".runtime"
RUNTIME.mkdir(exist_ok=True)
os.environ.update(
    HOME=str(RUNTIME),
    HF_HOME=str(RUNTIME / "hf"),
    HF_HUB_OFFLINE="1",
    TRANSFORMERS_OFFLINE="1",
    HF_HUB_DISABLE_TELEMETRY="1",
    TOKENIZERS_PARALLELISM="false",
    OMP_NUM_THREADS="3",
)


def deny_network(event, args):
    if event == "socket.connect":
        raise PermissionError("生成背景不需要网络连接")


sys.addaudithook(deny_network)

NEGATIVE = (
    "people, person, face, hands, human, animal, letters, watermark, logo, text, "
    "typography, package, bottle, can, product, cup, beverage, signs, labels, "
    "furniture, dishes, clutter, illustration, drawing, 3d render, grainy, jpeg artifacts"
)


@lru_cache
def pipeline():
    import torch
    from diffusers import StableDiffusionPipeline, DPMSolverMultistepScheduler

    if not torch.backends.mps.is_available():
        raise RuntimeError("本机未提供 PyTorch MPS 设备")
    pipe = StableDiffusionPipeline.from_pretrained(
        str(ROOT / "model"), variant="fp16", torch_dtype=torch.float16,
        local_files_only=True, use_safetensors=True,
    )
    if pipe.safety_checker is None:
        raise RuntimeError("缺少原版图像检查组件")
    pipe.scheduler = DPMSolverMultistepScheduler.from_config(
        pipe.scheduler.config, algorithm_type="dpmsolver++", solver_order=2,
        use_karras_sigmas=True,
    )
    pipe.set_progress_bar_config(disable=True)
    return torch, pipe.to("mps")


def render(job):
    torch, pipe = pipeline()
    with torch.inference_mode():
        out = pipe(
            prompt=job["prompt"], negative_prompt=NEGATIVE, width=512, height=512,
            num_inference_steps=15, guidance_scale=6.5,
            generator=torch.Generator(device="cpu").manual_seed(job["seed"]),
        )
        if out.nsfw_content_detected != [False]:
            raise ValueError("未取得可用的场景图片，请更换背景描述")
        image = out.images[0].convert("RGB")
        if image.getbbox() is None:
            raise ValueError("场景像素为空，请重试")
        with open(job["output"], "xb") as stream:
            image.save(stream, "PNG")
        return {"ok": True, "width": image.width, "height": image.height}


if __name__ == "__main__":
    replies = os.fdopen(os.dup(1), "w", encoding="utf-8")
    os.dup2(2, 1)
    for line in sys.stdin:
        try:
            response = render(json.loads(line))
        except Exception as exc:
            response = {"ok": False, "error": type(exc).__name__ + " " + str(exc)[:340]}
        print(json.dumps(response, ensure_ascii=False), file=replies, flush=True)
