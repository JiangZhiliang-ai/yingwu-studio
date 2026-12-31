"""Offline vision-language inference. No remote code or remote URL is accepted."""
import sys, json, io, base64, contextlib, os
from pathlib import Path
with contextlib.redirect_stdout(sys.stderr):
    from PIL import Image
    import mlx.core as mx
    from mlx_vlm import load, generate
    from mlx_vlm.prompt_utils import apply_chat_template
    model, tokenizer = load(str(Path(__file__).parent / 'model'), trust_remote_code=False)
    mx.random.seed(101)


def infer(request):
    images = []
    sections = []
    for msg in request["messages"]:
        value = msg["content"]
        parts = []
        if isinstance(value, str):
            parts = [value]
        else:
            for item in value:
                if item["type"] == "text":
                    parts.append(item["text"])
                if item["type"] == "image_url":
                    data = item["image_url"]["url"]
                    if not data.startswith("data:image/") or ";base64," not in data:
                        raise ValueError("local data only")
                    raw = base64.b64decode(data.split(",", 1)[1], validate=True)
                    with Image.open(io.BytesIO(raw)) as im:
                        im.thumbnail((768,768))
                        im = im.convert("RGBA")
                        mat = Image.new("RGB",im.size,"white")
                        mat.paste(im,(0,0),im)
                        images.append(mat)
        sections.append("\n".join(parts))
    text = "\n".join(sections)
    prompt = apply_chat_template(tokenizer, model.config, text, num_images=len(images))
    result = generate(model, tokenizer, prompt, image=images or None,
        max_tokens=min(request["max_tokens"],512), temperature=request["temperature"],verbose=False)
    return result.text.strip()


for line in sys.stdin:
    try:
        with contextlib.redirect_stdout(sys.stderr):
            answer=infer(json.loads(line))
        print(json.dumps({"text":answer},ensure_ascii=False),flush=True)
    except Exception as exc:
        print(json.dumps({"error":type(exc).__name__}),flush=True)
    finally:
        mx.clear_cache()
