"""Fetch this pinned MLX release, model data only. Validate sizes and LFS checksums."""
from concurrent.futures import ThreadPoolExecutor
import json, hashlib, subprocess, os
from pathlib import Path
from urllib.parse import quote
home=Path(__file__).parent
out=home/'model'
out.mkdir(exist_ok=True)
index=json.loads((home/'manifest.json').read_text())
base='https://huggingface.co/mlx-community/Qwen3-VL-2B-Instruct-4bit/resolve/'+index['sha']+'/'
def pull(item):
    dest,url,length,offset=item
    if dest.is_file() and dest.stat().st_size==length:return
    temp=dest.with_suffix(dest.suffix+'.tmp')
    args=['curl','-fsSL','--max-time','210','--retry','3','--connect-timeout','18']
    if offset is not None:args+=['--range',f'{offset}-{offset+length-1}']
    subprocess.run([*args,'-o',str(temp),url],check=True)
    if temp.stat().st_size!=length:raise ValueError(dest)
    os.replace(temp,dest)
    print(dest.name,flush=True)
tasks=[]
step=16*1024**2
for spec in index['siblings']:
    name=spec['rfilename']
    if name.startswith('.') or '/' in name:continue
    size=spec['size']
    url=base+quote(name)
    if size<step: tasks.append((out/name,url,size,None))
    else:
        weights=spec
        target=out/name
        if target.exists() and target.stat().st_size==size:continue
        parts=[(out/('.part-%05d'%i),url+'?chunk='+str(i),min(size-j,step),j) for i,j in enumerate(range(0,size,step))]
        tasks+=parts
with ThreadPoolExecutor(10) as pool:
    list(pool.map(pull,tasks))
if not target.exists() or target.stat().st_size!=weights['size']:
    with target.with_suffix('.assembled').open('wb') as stream:
        for part,*_ in parts: stream.write(part.read_bytes())
    os.replace(target.with_suffix('.assembled'),target)
checksum=hashlib.sha256()
with target.open('rb') as stream:
    for blob in iter(lambda:stream.read(8*1024**2),b''):checksum.update(blob)
if checksum.hexdigest()!=weights['lfs']['sha256']:raise ValueError('Model checksum mismatch')
for p in out.glob('.part-*'):p.unlink()
print('Model verified',target.name)
