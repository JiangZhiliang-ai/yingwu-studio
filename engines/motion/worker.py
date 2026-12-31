"""Offline moving-background pipeline. No video compositing."""
import json
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
CACHE = ROOT / ".runtime"
CACHE.mkdir(exist_ok=True)
os.environ.update(
    HOME=str(CACHE),
    HF_HOME=str(CACHE / "hf"),
    HF_HUB_OFFLINE="1",
    TRANSFORMERS_OFFLINE="1",
    HF_HUB_DISABLE_TELEMETRY="1",
    TOKENIZERS_PARALLELISM="false",
    OMP_NUM_THREADS="3",
)


def deny_network(event, args):
    if event == "socket.connect":
        raise PermissionError("本机动态场景不需要联网")


sys.addaudithook(deny_network)
COUNT, EDGE = 12, 384
SCENES = {
    "beach": "cinematic photograph of turquoise ocean waves gently rolling onto a sandy shore, sunlight sparkling on water, empty flat wooden table in foreground, static camera, blue summer sky",
    "garden": "cinematic photograph of green leaves rustling in a sunlit orchard in the breeze, dappled sunlight, warm bokeh, empty wood tabletop in foreground, static camera",
    "orange": "cinematic macro of fresh orange water splashing in slow motion across a bright orange gradient studio backdrop, crisp droplets dancing, glossy reflective floor, static camera",
    "water": "cinematic photograph of shallow clear water gently rippling around an empty pale stone slab, moving caustics, morning light, static camera",
    "rock": "cinematic photograph of a warm golden light beam with drifting dust above an empty black rock tabletop, dark background, static camera",
    "shore": "cinematic photograph of transparent turquoise water washing onto white sand, sun glitter, static camera",
    "velvet": "cinematic photograph of crimson satin fabric slowly flowing behind an empty red podium, dramatic side light, static camera",
    "mist": "cinematic photograph of morning mist drifting through a garden behind an empty stone ledge, soft backlight, static camera",
    "stone": "cinematic photograph of slanted sunlight and soft leaf shadows moving across empty beige stone steps, static camera",
}


def render(job):
    import torch
    import numpy as np
    from diffusers import (
        StableDiffusionPipeline, AnimateDiffVideoToVideoPipeline, AnimateDiffPipeline,
        MotionAdapter, EulerDiscreteScheduler,
    )
    from safetensors.torch import load_file
    from PIL import Image, ImageOps

    if not torch.backends.mps.is_available():
        raise RuntimeError("本机无法使用 Apple MPS")
    weights = ROOT / "model" / "animatediff_lightning_4step_diffusers.safetensors"
    base = StableDiffusionPipeline.from_pretrained(
        str(ROOT.parent / "scene" / "model"), variant="fp16", torch_dtype=torch.float16,
        use_safetensors=True, local_files_only=True,
    )
    checker = base.safety_checker
    processor = base.feature_extractor
    if checker is None:
        raise RuntimeError("缺少 SD 安全检查模块")
    adapter = MotionAdapter().to(dtype=torch.float16)
    adapter.load_state_dict(load_file(str(weights), device="cpu"))
    scheduler = EulerDiscreteScheduler.from_config(
        base.scheduler.config, timestep_spacing="trailing", beta_schedule="linear",
    )
    source = job.get("source")
    pipe_cls = AnimateDiffVideoToVideoPipeline if source else AnimateDiffPipeline
    pipe = pipe_cls(
        vae=base.vae, text_encoder=base.text_encoder, tokenizer=base.tokenizer, unet=base.unet,
        motion_adapter=adapter, scheduler=scheduler,
    )
    del base, adapter
    pipe.to("mps", torch.float16)
    pipe.set_progress_bar_config(disable=True)
    args = dict(prompt=SCENES[job["scene"]], width=EDGE, height=EDGE, guidance_scale=1,
                num_inference_steps=4, generator=torch.Generator(device="cpu").manual_seed(job["seed"]),
                output_type="pil", decode_chunk_size=2)
    if source:
        with Image.open(source) as image:
            if image.width * image.height > 40_000_000:
                raise ValueError("参考图过大")
            frame = ImageOps.fit(image.convert("RGB"), (EDGE, EDGE), method=Image.Resampling.LANCZOS)
        args.update(video=[frame] * COUNT, strength=0.35, enforce_inference_steps=True)
    else:
        args.update(num_frames=COUNT)
    with torch.inference_mode():
        frames = pipe(**args).frames[0]
        if len(frames) != COUNT:
            raise RuntimeError("未生成全部画面")
        del pipe
        torch.mps.empty_cache()
        checker.to("mps", torch.float16)
        for i in range(0, COUNT, 2):
            group = frames[i:i + 2]
            inputs = processor(group, return_tensors="pt").pixel_values
            images = np.stack([np.asarray(x, dtype=np.float32) / 255 for x in group])
            _, flags = checker(images=images, clip_input=inputs.to("mps", torch.float16))
            if any(flags):
                raise ValueError("生成画面未通过模型检查，请更换场景或参考图")
            if any(x.getbbox() is None for x in group):
                raise ValueError("动态背景出现空白帧，请更换种子重试")
        if all(frame.tobytes() == frames[0].tobytes() for frame in frames[1:]):
            raise ValueError("未检测到动态变化")
        for i, frame in enumerate(frames):
            frame.save(Path(job["output"]) / f"frame-{i:03}.png", "PNG")
    return {"mode": "image-to-video" if source else "text-to-video", "count": COUNT,
            "width": EDGE, "height": EDGE, "seed": job["seed"]}


if __name__ == "__main__":
    request = json.load(sys.stdin)
    print(json.dumps(render(request)), flush=True)
