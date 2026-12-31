import hashlib, json, os, subprocess, urllib.parse
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
REPO = 'mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit'
ROOT = Path(__file__).parent / 'model'
CHUNK = 4 * 1024 * 1024
def curl(*a):
    return subprocess.run(['curl', '-sfL', '--connect-timeout', '20', *a], check=True, capture_output=True).stdout
files = json.loads(curl(f'https://www.modelscope.cn/api/v1/models/{REPO}/repo/files?Recursive=true'))['Data']['Files']
jobs, big = [], []
for f in files:
    if f['Type'] != 'blob':
        continue
    dest = ROOT / f['Path']
    dest.parent.mkdir(parents=True, exist_ok=True)
    big.append((f, dest))
    if dest.exists() and dest.stat().st_size == f['Size']:
        continue
    for i, start in enumerate(range(0, f['Size'], CHUNK)):
        jobs.append((f, dest, i, start, min(start + CHUNK, f['Size']) - 1))
def get(job):
    f, dest, i, s, e = job
    part = dest.with_name(f'{dest.name}.part{i}')
    url = f'https://www.modelscope.cn/models/{REPO}/resolve/master/{urllib.parse.quote(f["Path"])}'
    for attempt in range(30):
        if part.exists() and part.stat().st_size == e - s + 1:
            return
        try:
            curl('--max-time', '120', '-r', f'{s}-{e}', '-o', str(part), url)
        except subprocess.CalledProcessError:
            pass
    raise RuntimeError(f'下载失败 {f["Path"]} 第 {i} 段')
with ThreadPoolExecutor(32) as pool:
    for n, _ in enumerate(pool.map(get, jobs), 1):
        if n % 50 == 0:
            print(f'{n}/{len(jobs)}', flush=True)
for f, dest in big:
    parts = sorted(dest.parent.glob(dest.name + '.part*'), key=lambda p: int(p.name.rsplit('part', 1)[1]))
    if parts:
        with open(dest, 'wb') as out:
            for p in parts:
                out.write(p.read_bytes())
    digest = hashlib.sha256(dest.read_bytes()).hexdigest()
    if f.get('Sha256') and digest != f['Sha256']:
        raise RuntimeError('校验不一致 ' + f['Path'])
    for p in parts:
        p.unlink()
    print('ok', f['Path'], flush=True)
