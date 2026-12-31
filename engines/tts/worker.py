"""本机配音。逐行读取 JSON 请求，模型只加载一次，不联网。"""
import contextlib, json, sys
from pathlib import Path

with contextlib.redirect_stdout(sys.stderr):
    import numpy as np
    import mlx.core as mx
    from mlx_audio.audio_io import write as audio_write
    from mlx_audio.tts.utils import load_model
    model = load_model(str(Path(__file__).parent / 'model'))


def synthesize(request):
    text = request['text']
    # 偶发的重复或拖长：时长明显超出字数时重做一次
    limit = max(8.0, len(text) * 0.45 + 3)
    for _ in range(2):
        parts = [np.array(r.audio) for r in model.generate_custom_voice(
            text=text, speaker=request['speaker'], language='Chinese', instruct=request['instruct'])]
        audio = np.concatenate(parts)
        seconds = len(audio) / model.sample_rate
        if seconds <= limit:
            break
    else:
        raise ValueError('duration')
    audio_write(request['out'], audio, model.sample_rate)
    return seconds


for line in sys.stdin:
    try:
        with contextlib.redirect_stdout(sys.stderr):
            seconds = synthesize(json.loads(line))
        print(json.dumps({'seconds': seconds}), flush=True)
    except Exception as exc:
        print(json.dumps({'error': type(exc).__name__}), flush=True)
    finally:
        mx.clear_cache()
