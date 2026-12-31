"""Private, one-shot bridge to the poster pipeline."""

import json
import os
import re
import sys
from io import BytesIO
from pathlib import Path
from tempfile import NamedTemporaryFile

# Keep stdio RPC private and return only bounded, curated failures. Never
# include raw provider responses or tracebacks.
sys.path.insert(0, str(Path(__file__).resolve().parent))
from grounding import conservative, grounded
from studio_poster import ark, copywriting, flow, photography
from studio_poster.catalog import PLATFORMS, SCENES, classify, look

ENGINE = "studio-poster"
SIZES = {"1:1": (2048, 2048), "3:4": (1776, 2368), "9:16": (1536, 2736), "16:9": (2736, 1536)}
OUTPUT = {"1:1": (1080, 1080), "3:4": (1080, 1440), "9:16": (1080, 1920), "16:9": (1920, 1080)}
IMAGE_TYPES = tuple(ark.MIME)
PROMPT_LIMIT = 800


class Invalid(Exception):
    pass


def profile(data):
    """Return confirmed facts, plus the photographic subcategory and its source."""
    p = data.get("product") or {}
    if not isinstance(p.get("name"), str) or not p["name"].strip():
        raise Invalid("请先填写商品名称")
    name = p["name"].strip()
    top, sub, via = classify(name, data.get("category") or p.get("category") or "")
    spec = (p.get("spec") or "").strip()
    facts = [v.strip() for v in re.split("[，、；;\n]+", p.get("facts") or "") if v.strip()]
    points = [{"dimension": "规格", "description": spec, "priority": 1}] if spec else []
    points += [
        {"dimension": "已确认卖点", "description": v, "priority": i + 1}
        for i, v in enumerate(facts)
    ]
    return {"product_name": name, "category": top, "selling_points": points}, sub, via


def guide(data):
    rec, sub, via = profile(data)
    channel = data.get("platform") or "douyin"
    if channel not in PLATFORMS:
        raise Invalid("不支持该平台")
    # Xiaohongshu notes are written by src/engines.mjs with the local model.
    rules = copywriting.PLATFORM_COPY.get(channel, {})
    return {
        "category": rec["category"],
        "subcategory": sub,
        "categorySource": via,
        "platform": channel,
        "supported": bool(rules),
        "role": rules.get("role", ""),
        "tone": rules.get("tone", ""),
        "dimensions": list(look(rec["category"], sub).dimensions),
        "warnings": copywriting.warnings(
            [p["description"] for p in rec["selling_points"]], channel
        ),
    }


def plan(data):
    rec, sub, via = profile(data)
    tips = guide(data)
    top, channel = rec["category"], tips["platform"]
    scene, ratio = data.get("scene") or "white", data.get("ratio") or "1:1"
    if scene not in SCENES or ratio not in SIZES:
        raise Invalid("不支持该场景或比例")
    title = str(data.get("title") or "").strip()
    subtitle = str(data.get("subtitle") or "").strip()
    params = photography.build(top, sub, channel, scene, title, subtitle)
    facts = [p["description"] for p in rec["selling_points"]]
    return {
        "engine": ENGINE,
        "category": top,
        "subcategory": sub,
        "categorySource": via,
        "platform": channel,
        "usage": photography.usage_of(scene, title, subtitle),
        "prompt": photography.assemble(params, channel, ratio, rec["product_name"], facts),
        "negativePrompt": photography.negative(top, sub),
        "modules": params.model_dump(),
        "reference": photography.reference(top, sub),
        "copyGuide": tips,
    }


def analyze(data, path, client):
    ocr = str(data.get("ocr") or "")
    # Drop unsupported observations before any copy prompt can see them.
    rec = conservative(flow.recognize(client, ark.data_url(path), ocr), ocr)
    copies = {
        channel: grounded(lines, rec, channel)
        for channel, lines in flow.write_all(client, rec).items()
    }
    rec["platform_copy"] = copies
    if any(not lines for lines in copies.values()):
        raise Invalid("三平台文案未完整返回")
    labels = rec["selling_points"]
    return {
        "engine": ENGINE,
        "product": {
            "name": rec["product_name"],
            "spec": next(
                (p["description"] for p in labels if p["dimension"] == "包装规格"), ""
            ),
            "facts": "、".join(p["description"] for p in labels if p["dimension"] != "包装规格"),
        },
        "category": rec["category"],
        "copies": copies,
        "requiresConfirmation": True,
        "recognition": rec,
    }


def copy_drafts(data, client):
    rec, _, _ = profile(data)
    channel = data.get("platform")
    if channel not in copywriting.PLATFORM_COPY:
        raise Invalid("商品文案目前支持抖音、淘宝、京东")
    drafts = flow.write_copy(client, rec, channel)
    if not drafts:
        raise Invalid("没有返回文案")
    verified = grounded(drafts, rec, channel)
    if not verified:
        raise Invalid("文案没有引用可核对的商品资料，请补充商品规格或卖点")
    return verified


def render(data, path, client):
    from PIL import Image, ImageOps

    output = Path(data["output"]).resolve()
    if output == path.resolve() or output.suffix.lower() != ".png":
        raise Invalid("须另存为 PNG，不可覆盖原商品图")
    base = plan(data)
    modules = base["modules"]
    # The local typesetter supplies the headline later. Keep its reserved
    # space even when render() is invoked without any title text.
    direction = data.get("direction") or {}
    for key in ("subject_text", "composition_text", "lighting_text", "background_text"):
        if key in direction:
            value = direction[key]
            if not isinstance(value, str) or not (0 < len(value) <= 1000):
                raise Invalid("摄影方案参数无效")
            modules[key] = value
    rec, _, _ = profile(data)
    positive, negative = flow.synthesize(client, rec, base)
    if not positive:
        raise Invalid("未能合成海报提示词")
    ratio = data.get("ratio") or "1:1"
    # Long prompts dilute the request, so cap them. The editor's constraints
    # come first and the exclusions keep their own room at the end; the image
    # endpoint has no separate negative prompt field.
    exclusions = "\n画面中避免出现：" + negative[:120]
    hard = "。".join(
        [
            modules["composition_text"],
            modules["lighting_text"],
            modules["marketing_text"],
            "保持包装文字、商标、轮廓与参考图一致",
            modules["background_text"],
        ]
    )
    prompt = (hard + "。" + positive)[: PROMPT_LIMIT - len(exclusions)] + exclusions
    payload = ark.generate_image(prompt, ark.data_url(path), *SIZES[ratio])
    if not payload:
        raise Invalid("参考图生图未返回图像，请确认模型、权限与响应格式")
    width, height = OUTPUT[ratio]
    with Image.open(BytesIO(payload)) as raw:
        if raw.width * raw.height > 50_000_000:
            raise Invalid("生成图片尺寸过大")
        image = ImageOps.fit(
            ImageOps.exif_transpose(raw).convert("RGB"),
            (width, height),
            Image.Resampling.LANCZOS,
        )
    with NamedTemporaryFile(suffix=".png", dir=output.parent, delete=False) as file:
        tmp = Path(file.name)
    try:
        image.save(tmp, format="PNG")
        tmp.replace(output)
    finally:
        tmp.unlink(missing_ok=True)
    return {
        **base,
        "prompt": prompt,
        "negativePrompt": negative,
        "width": width,
        "height": height,
        "output": str(output),
    }


def execute(data):
    op = data.get("op")
    if op == "plan":
        return plan(data)
    if op == "guide":
        return guide(data)
    if op not in ("analyze", "copy", "render"):
        raise Invalid("不支持的商品海报操作")
    if data.get("local") and op in ("analyze", "copy"):
        client = LocalModel()
    elif os.getenv("STUDIO_POSTER_CLOUD") == "1" and os.getenv("ARK_API_KEY", "").strip():
        client = ark.Ark()
    else:
        raise Invalid("未配置商品海报模型")
    if op == "copy":
        return copy_drafts(data, client)
    path = Path(data.get("source") or "")
    if not path.is_file() or path.suffix.lower() not in IMAGE_TYPES:
        raise Invalid("请提供本机 PNG、WebP、JPG 商品图片")
    return analyze(data, path, client) if op == "analyze" else render(data, path, client)


class LocalModel:
    """Ask the parent process to run each request on the installed local model."""

    compact = True

    def chat(self, kind, messages, max_tokens, temperature):
        request = {"messages": messages, "max_tokens": max_tokens, "temperature": temperature}
        print(json.dumps({"infer": request}, ensure_ascii=False), flush=True)
        text = json.loads(sys.stdin.readline()).get("text")
        if not isinstance(text, str) or not text.strip():
            raise Invalid("本地模型未返回内容")
        return text


if __name__ == "__main__":
    try:
        out = {"result": execute(json.loads(sys.stdin.readline()))}
    except Invalid as e:
        out = {"error": {"code": "POSTER_INPUT", "message": str(e)}}
    except Exception:
        out = {
            "error": {
                "code": "POSTER_EXECUTION",
                "message": "商品分析或海报任务失败，请核对模型配置、输入与返回格式",
            }
        }
    print(json.dumps(out, ensure_ascii=False), flush=True)
