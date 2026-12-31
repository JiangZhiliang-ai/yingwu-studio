"""火山方舟的对话与参考图生图接口。凭证只从环境变量读取，不写日志。"""

import base64
import json
import os
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = "https://ark.cn-beijing.volces.com/api/v3"
MAX_BYTES = 40_000_000
MIME = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp"}
# 默认型号与 src/accounts.mjs 一致，可用同名环境变量覆盖。
TEXT = "doubao-seed-2-2-turbo-261215"
MODELS = {
    "recognize": ("RECOGNITION_MODEL", TEXT),
    "copy": ("COPY_MODEL", TEXT),
    "synthesize": ("SYNTH_MODEL", TEXT),
    "image": ("JIMENG_MODEL", "doubao-seedream-5-5-261028"),
}


class NoRedirect(urllib.request.HTTPRedirectHandler):
    """跳转会把 Authorization 一并带走，直接拒绝。"""

    def redirect_request(self, *args):
        return None


opener = urllib.request.build_opener(NoRedirect)


def model(kind):
    key, default = MODELS[kind]
    return os.getenv(key, "").strip() or default


def data_url(path):
    path = Path(path)
    return f"data:{MIME[path.suffix.lower()]};base64," + base64.b64encode(path.read_bytes()).decode()


def post(path, body, timeout):
    request = urllib.request.Request(
        ROOT + path,
        data=json.dumps(body, ensure_ascii=False).encode(),
        headers={
            "Authorization": "Bearer " + os.environ["ARK_API_KEY"].strip(),
            "Content-Type": "application/json",
        },
        method="POST",
    )
    for attempt in range(2):
        try:
            with opener.open(request, timeout=timeout) as response:
                raw = response.read(MAX_BYTES + 1)
            break
        except urllib.error.HTTPError as e:
            # 限流时服务端没有受理，可以重试一次。其他错误可能已计费，不重发。
            if e.code != 429 or attempt:
                raise
            time.sleep(2)
    if len(raw) > MAX_BYTES:
        raise ValueError("response too large")
    return json.loads(raw)


class Ark:
    compact = False

    def chat(self, kind, messages, max_tokens, temperature):
        reply = post(
            "/chat/completions",
            {
                "model": model(kind),
                "messages": messages,
                "max_tokens": max_tokens,
                "temperature": temperature,
            },
            timeout=60,
        )
        text = reply["choices"][0]["message"]["content"]
        if not isinstance(text, str) or not text.strip():
            raise ValueError("empty model reply")
        return text


def generate_image(prompt, reference, width, height):
    """返回图片字节。服务端添加的 AI 生成水印予以保留。"""
    reply = post(
        "/images/generations",
        {
            "model": model("image"),
            "prompt": prompt,
            "image": reference,
            "size": f"{width}x{height}",
            "response_format": "b64_json",
            "watermark": True,
        },
        timeout=120,
    )
    items = reply.get("data") or []
    encoded = items[0].get("b64_json") if items else None
    return base64.b64decode(encoded, validate=True) if encoded else None
