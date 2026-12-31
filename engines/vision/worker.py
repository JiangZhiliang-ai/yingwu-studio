"""Private JSON-line worker. Each process loads one local model family lazily."""
import hashlib
import json
import os
import sys
from functools import lru_cache
from pathlib import Path

ROOT = Path(__file__).resolve().parent
CACHE = ROOT / ".runtime"
CACHE.mkdir(exist_ok=True)
MODELS = ROOT / "models"
os.environ.update(
    HOME=str(CACHE),
    PADDLE_HOME=str(CACHE / "paddle"),
    PADDLE_PDX_CACHE_HOME=str(CACHE / "pdx"),
    PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK="True",
    HF_HUB_DISABLE_TELEMETRY="1",
    HF_HUB_OFFLINE="1",
    OMP_NUM_THREADS="1" if sys.argv[1] == "ocr" else "3",
    OPENBLAS_NUM_THREADS="3",
)


def disallow_connections(event, args):
    if event == "socket.connect":
        raise PermissionError("本地视觉任务不允许访问网络")


sys.addaudithook(disallow_connections)


@lru_cache
def verify_weights(model):
    for line in (ROOT / "models.sha256").read_text().splitlines():
        expected, name = line.split()
        if name.endswith(".onnx") != (model == "cutout"):
            continue
        with (ROOT / name).open("rb") as f:
            if expected != hashlib.file_digest(f, "sha256").hexdigest():
                raise ValueError("本地模型文件损坏，请运行 engines/vision/setup.sh 修复")


@lru_cache
def reader():
    verify_weights("ocr")
    from paddleocr import PaddleOCR
    return PaddleOCR(
        device="cpu", enable_mkldnn=False, cpu_threads=3,
        text_detection_model_name="PP-OCRv5_mobile_det",
        text_detection_model_dir=str(MODELS / "PP-OCRv5_mobile_det_infer"),
        text_recognition_model_name="PP-OCRv5_mobile_rec",
        text_recognition_model_dir=str(MODELS / "PP-OCRv5_mobile_rec_infer"),
        use_doc_orientation_classify=False, use_doc_unwarping=False,
        use_textline_orientation=False,
    )


@lru_cache
def remover():
    verify_weights("cutout")
    import onnxruntime as ort
    options = ort.SessionOptions()
    options.intra_op_num_threads = 3
    options.log_severity_level = 3
    return ort.InferenceSession(str(MODELS / "u2netp.onnx"), options, providers=["CPUExecutionProvider"])


def subject_mask(rgb):
    """Run U2-Net at its native 320 px and scale the saliency map back to the photo."""
    import numpy as np
    from PIL import Image
    pixels = np.asarray(rgb.resize((320, 320), Image.Resampling.LANCZOS), dtype=np.float32)
    pixels = pixels / max(pixels.max(), 1)
    pixels = (pixels - (.485, .456, .406)) / (.229, .224, .225)
    session = remover()
    tensor = pixels.transpose(2, 0, 1)[None].astype(np.float32)
    saliency = session.run(None, {session.get_inputs()[0].name: tensor})[0][0, 0]
    low, high = saliency.min(), saliency.max()
    if high - low < 1e-4:
        return Image.new("L", rgb.size)
    mask = Image.fromarray(((saliency - low) / (high - low) * 255).astype(np.uint8))
    return mask.resize(rgb.size, Image.Resampling.LANCZOS)


def handle(op, item):
    from PIL import Image, ImageChops, ImageOps
    source = Path(item["input"])
    if not source.is_file():
        raise FileNotFoundError("找不到待处理图片")
    with Image.open(source) as original:
        if original.width * original.height > 40000000:
            raise ValueError("请将图片缩小至四千万像素以内")
        image = ImageOps.exif_transpose(original).convert("RGBA")

    # Both models read a white matte, never colours hidden under transparent pixels.
    rgb = Image.new("RGB", image.size, "white")
    rgb.paste(image, mask=image.getchannel("A"))

    if op == "ocr":
        import numpy as np
        bgr = np.ascontiguousarray(np.asarray(rgb)[:, :, ::-1])
        lines = []
        for page in reader().predict(bgr):
            lines.extend(t.strip() for t in page["rec_texts"] if t.strip())
        return "\n".join(lines)

    if op == "cutout":
        alpha = ImageChops.multiply(image.getchannel("A"), subject_mask(rgb))
        if alpha.getextrema()[1] < 16:
            raise ValueError("未检测到清晰的商品主体")
        with open(item["output"], "xb") as stream:
            image.putalpha(alpha)
            image.save(stream, format="PNG")
        return True
    raise ValueError("未知视觉任务")


if __name__ == "__main__":
    # Library banners, native warnings and model logs must not corrupt JSON replies.
    replies = os.fdopen(os.dup(1), "w", encoding="utf-8")
    os.dup2(2, 1)
    for line in sys.stdin:
        try:
            response = {"ok": True, "result": handle(sys.argv[1], json.loads(line))}
        except Exception as exc:
            response = {"ok": False, "error": str(exc)[:350] or type(exc).__name__}
        print(json.dumps(response, ensure_ascii=False), file=replies, flush=True)
