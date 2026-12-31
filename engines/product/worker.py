"""Place products on scenes with Pillow, or run the optional two-phase cloud grid."""
import base64
import json
import os
from pathlib import Path
import sys
import time
from urllib.parse import urlsplit

from PIL import Image, ImageOps

root = Path(__file__).resolve().parent
SCENES = root.parent.parent / "media/scenes"
LANCZOS = Image.Resampling.LANCZOS


def compose(scene, product, position, scale):
    """Position is a fraction of the free space, scale a fraction of the scene width."""
    width = max(1, round(scene.width * scale))
    height = max(1, round(product.height * width / product.width))
    if product.size != (width, height):
        product = product.resize((width, height), LANCZOS)
    corner = tuple(round((free - used) * at) for free, used, at in zip(scene.size, product.size, position))
    scene.paste(product, corner, product)
    return scene


def place(request):
    with Image.open(request["source"]) as source, Image.open(request["background"]) as background:
        product, canvas = source.convert("RGBA"), background.convert("RGB")
    left = request.get("left", (canvas.width - product.width) // 2)
    canvas.paste(product, (left, request["top"]), product)
    canvas.save("placed.png", compress_level=2)
    return {"result": "placed.png"}


def grid(request):
    size, gap = 512, 8
    with Image.open(request["source"]) as original:
        product = original.convert("RGBA")
    rect = product.getchannel("A").getbbox()
    if not rect:
        raise ValueError("empty image")
    product = product.crop(rect)
    sheet = Image.new("RGB", (3 * size + 4 * gap,) * 2, "white")
    names = []
    for i, key in enumerate(("white", "orange", "beach", "garden") * 2 + ("white",)):
        if key == "white":
            scene = Image.new("RGB", (size, size), "white")
        else:
            with Image.open(SCENES / (key + ".jpg")) as photo:
                scene = ImageOps.fit(photo.convert("RGB"), (size, size), LANCZOS)
        row, column = divmod(i, 3)
        limit = (.86, .67, .93)[row]
        cell = compose(scene, product, ((.5, .25, .74)[row], .55),
                       min(limit, limit * product.width / product.height))
        names.append("view-%d.png" % (i + 1))
        cell.save(names[-1])
        sheet.paste(cell, (gap + column * (size + gap), gap + row * (size + gap)))
    sheet.save("grid.png")
    return {"result": "grid.png", "cells": names}


GRID_PROMPT = (
    "参考图是同一件商品的实拍。请生成一张正方形的三行三列商品视图拼图，九格大小相同，格间留细白边。"
    "九格依次变换正面、左右侧面、俯视、仰视、局部特写和不同远近，背景为干净的浅色影棚。"
    "每格只出现这一件商品，瓶型、比例、材质、颜色、标签文字和商标都与参考图一致，"
    "看不清的文字不要臆造，也不要添加编号、说明文字、水印或其他物品。")
SCENE_PROMPT = (
    "第一张参考图是商品的多角度视图，第二张参考图是目标场景。请从视图中选取最贴合场景机位的角度，"
    "把一件商品自然地放进场景，输出一张完整的商品广告照片，不要输出拼图。"
    "商品的外形、颜色、标签文字和商标保持不变，场景的构图和主要物件保持不变。"
    "商品大小符合真实比例，稳妥地落在承托面上，接触阴影、反光和色温与场景光线一致。"
    "画面中不要新增文字、水印或人物。")


def cloud(request):
    import httpx
    endpoint, key, model = (os.environ.get(k, "") for k in ("AI_API_BASE", "AI_API_KEY", "AI_MODEL"))

    def guard(outgoing):
        # HTTPS only, except for a local test service. Redirects pass here as well.
        url = urlsplit(str(outgoing.url))
        local = url.hostname in ("localhost", "127.0.0.1", "::1") and url.netloc == urlsplit(endpoint).netloc
        if url.scheme != "https" and not (url.scheme == "http" and local):
            raise ValueError("unexpected transport")

    def inline(path):
        # Send bytes in the request. No upload host or local file server is involved.
        with Image.open(path) as image:
            mime = Image.MIME[image.format]
        return "data:%s;base64,%s" % (mime, base64.b64encode(Path(path).read_bytes()).decode("ascii"))

    if not key:
        raise ValueError("invalid service configuration")
    with httpx.Client(timeout=httpx.Timeout(180, connect=20), event_hooks={"request": [guard]}) as client:
        def call(path, body):
            reply = client.post(endpoint + path, json=body, headers={"Authorization": "Bearer " + key})
            packet = reply.raise_for_status().json()
            if packet.get("code") != 0:
                raise RuntimeError("service refused the request")
            return packet["data"]

        def draw(prompt, images, ratio, output):
            # Submit once. An unclear answer may already have been charged.
            task = call("/v1/draw/nano-banana", {
                "model": model, "prompt": prompt, "urls": [inline(p) for p in images],
                "aspectRatio": ratio, "imageSize": "2K", "webHook": "-1"})["id"]
            misses = 0
            deadline = time.monotonic() + 600
            while time.monotonic() < deadline:
                time.sleep(2)
                try:
                    state = call("/v1/draw/result", {"id": task})
                    misses = 0
                except (httpx.TransportError, httpx.HTTPStatusError):
                    # Reading a result is free, so brief network trouble can be ridden out.
                    misses += 1
                    if misses > 5:
                        raise
                    continue
                if state.get("status") == "failed":
                    raise RuntimeError("generation failed")
                if state.get("status") == "succeeded":
                    picture = client.get(state["results"][0]["url"], follow_redirects=True).raise_for_status()
                    raw = Path("download.bin")
                    raw.write_bytes(picture.content)
                    with Image.open(raw) as image:
                        image.convert("RGB").save(output)
                    return output
            raise TimeoutError("generation timed out")

        sheet = draw(GRID_PROMPT, request["sources"], "1:1", "grid.png")
        cells = [draw(SCENE_PROMPT + "\n" + request["prompt"], [sheet, scene], request["ratio"], "scene-%d.png" % i)
                 for i, scene in enumerate(request["scenes"])]
    return {"result": sheet, "cells": cells}


if __name__ == "__main__":
    job = json.load(sys.stdin)
    print(json.dumps({"place": place, "grid": grid, "cloud": cloud}[job["operation"]](job)))
