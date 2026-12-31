"""用本机 Whisper 转写短片口播，并按词库检查。从标准输入读取一次请求。"""

import json
import sys
from pathlib import Path

from faster_whisper import WhisperModel
from opencc import OpenCC

root = Path(__file__).resolve().parent
sys.path.insert(0, str(root.parent.parent / "content"))
from guard_scan import detector_for  # noqa: E402


def transcribe(path):
    model = WhisperModel(str(root / "model"), device="cpu", compute_type="int8", local_files_only=True)
    # Skip silence: Whisper otherwise invents phrases for shots without narration.
    segments, _ = model.transcribe(path, language="zh", beam_size=5, vad_filter=True)
    simplified = OpenCC("t2s")
    for segment in segments:
        text = segment.text.strip()
        if text:
            yield dict(start=round(segment.start, 2), end=round(segment.end, 2),
                       text=text, simplified=simplified.convert(text))


if __name__ == "__main__":
    request = json.load(sys.stdin)
    detector, _ = detector_for(request["platform"], request["customWords"])
    segments = list(transcribe(request["input"]))
    count = sum(len(detector.scan(segment["simplified"])) for segment in segments)
    full_text = " ".join(segment["text"] for segment in segments)
    print(json.dumps(dict(segments=segments, words=full_text, count=count)))
