"""Check the cloud flow and request serialization with an in-memory transport."""

import base64
import json
import os
import sys
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory

from PIL import Image

sys.path.insert(0, str(Path(__file__).parent))
os.environ.update(
    STUDIO_POSTER_CLOUD="1", ARK_API_KEY="synthetic", JIMENG_MODEL="fake-seedream"
)
from studio_poster import ark
from worker import execute

calls = []
image = BytesIO()
Image.new("RGB", (8, 8), "orange").save(image, format="PNG")
encoded = base64.b64encode(image.getvalue()).decode()


def reply(body):
    return BytesIO(json.dumps(body).encode())


def intercept(request, timeout):
    assert request.get_method() == "POST" and timeout
    assert request.host == "ark.cn-beijing.volces.com" and request.type == "https"
    assert request.get_header("Authorization") == "Bearer synthetic"
    assert request.get_header("Content-type") == "application/json"
    path = request.selector
    calls.append(path)
    args = json.loads(request.data)
    if path.endswith("/images/generations"):
        assert args["model"] == "fake-seedream"
        assert args["image"] == "data:image/png;base64," + encoded
        assert args["size"] == "1776x2368"
        assert args["watermark"] and "鲜橙入夏" in args["prompt"]
        assert "商品在右侧" in args["prompt"] and "清晨冷色逆光" in args["prompt"]
        return reply({"created": 1, "data": [{"b64_json": encoded}]})
    assert path.endswith("/chat/completions")
    messages = args["messages"]
    if isinstance(messages[-1]["content"], list):
        assert messages[-1]["content"][1]["image_url"]["url"].endswith(encoded)
        result = json.dumps(
            {
                "category": "食品 > 饮料 > 气泡水",
                "product_name": "气泡水",
                "selling_points": [{"dimension": "规格", "description": "330 mL 罐装"}],
            }
        )
    elif len(messages) == 1:
        assert "330 mL" in messages[0]["content"]
        result = "1. 鲜橙风味气泡水，330 mL 装。\n2. 罐装鲜橙气泡水，三百三十毫升。"
    else:
        assert "海边浅色台面" in messages[1]["content"]
        result = "【主体】保持商品正面清晰\n【负向提示词】变形"
    return reply(
        {
            "id": "1",
            "created": 1,
            "model": "test",
            "object": "chat.completion",
            "choices": [
                {
                    "index": 0,
                    "message": {"role": "assistant", "content": result},
                    "finish_reason": "stop",
                }
            ],
        }
    )


ark.opener.open = intercept
with TemporaryDirectory(dir=Path(__file__).parent) as dir_:
    source = Path(dir_) / "原图.png"
    output = Path(dir_) / "成品.png"
    source.write_bytes(image.getvalue())
    product = execute({"op": "analyze", "source": str(source), "ocr": "气泡水 330 mL"})
    assert product["product"]["name"] == "气泡水"
    assert all(len(product["copies"][k]) == 2 for k in ["taobao", "jd", "douyin"])
    info = execute(
        {
            "op": "render",
            "source": str(source),
            "output": str(output),
            "product": product["product"],
            "category": product["category"],
            "platform": "taobao",
            "scene": "beach",
            "ratio": "3:4",
            "title": "鲜橙入夏",
            "direction": {
                "composition_text": "商品在右侧，左侧留白",
                "lighting_text": "清晨冷色逆光",
            },
        }
    )
    with Image.open(output) as im:
        im.load()
        assert im.size == (1080, 1440)
    assert info["negativePrompt"] == "变形"
    assert len(calls) == 6
    print(
        "Mock transport verified",
        len(calls),
        "requests: recognition, 3 copies, synthesis, reference generation",
    )
