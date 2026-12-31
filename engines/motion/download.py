"""Pinned diffusers assets with local hash verification, no executable model code."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import quote
import hashlib
import json
import os
import subprocess

base=Path(__file__).resolve().parent
pin=json.loads((base/'manifest.json').read_text())
model=base/'model'
parts=model/'.chunks'
parts.mkdir(parents=True,exist_ok=True)
step=16*1024**2
remote='https://huggingface.co/'+pin['id']+'/resolve/'+pin['sha']+'/'

def verify(path,spec):
    if not path.is_file() or path.stat().st_size != spec['size']:return False
    with path.open('rb') as f:
        if 'lfs' in spec:
            return hashlib.file_digest(f, 'sha256').hexdigest()==spec['lfs']['sha256']
        return hashlib.sha1(f"blob {spec['size']}\0".encode()+f.read()).hexdigest()==spec['blobId']

def download(item):
    path,url,offset,length=item
    if path.exists() and path.stat().st_size==length:return
    temp=path.with_name(path.name+'.tmp')
    args=['curl','-fsSL','--max-time','180','--retry','3','--connect-timeout','16']
    if offset is not None:
        args+=['--range',f'{offset}-{offset+length-1}']
    subprocess.run([*args,'-o',str(temp),url],check=True)
    if temp.stat().st_size!=length:raise ValueError(f'Wrong size for {path}: {temp.stat().st_size}')
    os.replace(temp,path)
    print(path.name,flush=True)

jobs=[]
output=[]
for file in pin['files']:
    name=file['rfilename']
    target=model/name
    if verify(target,file):continue
    target.parent.mkdir(parents=True,exist_ok=True)
    url=remote+quote(name)
    size=file['size']
    chunks=[]
    for i,start in enumerate(range(0,size,step)):
        path=parts/(name.replace('/','_')+'-'+str(i))
        chunks.append(path)
        jobs.append((path,url+'?chunk='+str(i) if size>step else url,start if size>step else None,min(step,size-start)))
    output.append((target,file,chunks))

with ThreadPoolExecutor(10) as pool:
    list(pool.map(download,jobs))
for target,file,chunks in output:
    temporary=target.with_suffix('.assembled')
    with temporary.open('wb') as stream:
        for path in chunks:stream.write(path.read_bytes())
    if not verify(temporary,file):
        temporary.unlink()
        for path in chunks:path.unlink()
        raise ValueError(f'Model checksum mismatch: {target}')
    os.replace(temporary,target)
    for path in chunks:path.unlink()
    print('Verified',file['rfilename'],flush=True)
