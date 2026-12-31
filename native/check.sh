#!/bin/bash
# Isolated bridge smoke test. Uses only a temporary copy of the app; no user data.
set -euo pipefail
cd "$(dirname "$0")"
if [[ $# == 0 ]]; then exec python3 fixture.py "${0##*/}"; fi
work="$1"
./build.sh
studio="$work/应用"
mkdir -p "$studio"/{src,web,media/scenes} "$work/外部数据" "$studio/测试数据"
cp -R ../产出汇总.app "$studio/"
cp ../assets/mori.png "$studio/media/scenes/sample.png"
ffmpeg -loglevel error -f lavfi -i color=c=green:s=96x96 -frames:v 5 -c:v libx264 -pix_fmt yuv420p -movflags +faststart "$work/外部数据/测试 #1.mp4"
cp "$work/外部数据/测试 #1.mp4" "$studio/测试数据/测试 #1.mp4"
cp "$studio/media/scenes/sample.png" "$work/外部数据/测试 #1.png"
cp "$studio/media/scenes/sample.png" "$studio/测试数据/测试 #1.png"
ln -s "$studio/web" "$work/外部数据/link"
ln -s "$studio/web" "$studio/测试数据/link"
cat > "$studio/src/server.mjs" <<'JS'
import {createInterface} from 'node:readline'
import {spawn} from 'node:child_process'
import {writeFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import {join} from 'node:path'
const child=spawn('/bin/sleep', ['45'], {stdio:'ignore'})
writeFileSync('pids.txt', process.pid + ' ' + child.pid)
const home = process.env.STUDIO_HOME
for await(const line of createInterface({input:process.stdin})){
  const {method,id,params}=JSON.parse(line)
  const send = obj=>process.stdout.write(JSON.stringify({id,...obj})+'\n')
  if(method==='reject'){ send({ok:false,error:{code:'SAMPLE',message:'故障示例'}});continue }
  const path=join(home,'测试 #1.png')
  setTimeout(()=>send({ok:true,result:{...params,path,file:pathToFileURL(path).href,home}}),params.delay||0)
}
JS
cat > "$studio/web/index.html" <<'HTML'
<!doctype html><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src file:; script-src 'self' file:; media-src file:">
<div id="status">请等待结果</div><img src="../media/scenes/sample.png" width="150"><script src="app.js"></script>
HTML
echo 'window.stats = rpc("read")' > "$studio/web/app.js"
cat > "$work/qa.js" <<'JS'
const assert = (ok,msg)=>{if(!ok)throw new Error(msg)}
assert(window.__QA,'QA flag')
let {file,path,home}=await window.stats
const pick=await rpc('native.pick')
assert(pick===null, 'pick')
assert(await rpc('native.open',{path}),'open')
assert(await rpc('native.reveal',{path:home}),'reveal')
const video=document.createElement('video')
video.preload='auto';video.muted=true
document.body.append(video)
await new Promise((resolve,reject)=>{
  video.onloadedmetadata=resolve;video.onerror=()=>reject(new Error('video '+video.error?.message))
  setTimeout(()=>reject(new Error('no metadata')),4000)
  video.src=file.replace(/png$/,'mp4')
})
assert(video.videoWidth===96,'video width')
const image=document.createElement('img')
image.src=file;image.width=140;document.body.appendChild(image)
await image.decode()
assert(document.images[0].naturalWidth===1024&&image.naturalWidth===1024,'images')
const testReject=async(method,params,expected)=>{
  let code=null
  try{await rpc(method,params)}catch(err){ code=err.code }
  assert(expected===code, 'expected '+expected+' got '+code)
}
await testReject('reject',{},'SAMPLE')
await testReject('native.open',{path:home},'UNSUPPORTED')
await testReject('native.reveal',{path:home+'/../x'},'OUTSIDE_WORKSPACE')
await testReject('native.reveal',{path:home+'/link/index.html'},'OUTSIDE_WORKSPACE')
const sync=await Promise.all([rpc('one',{text:'气泡水',delay:50}),rpc('two',{text:'橙'.repeat(320000)})])
assert(sync[0].text==='气泡水'&&sync[1].text.length===320000,'parallel')
document.querySelector('#status').textContent='完成'
return {image:image.naturalWidth, parallel:true, security:true,video:video.videoWidth}
JS
for target in "$work/外部数据" "$studio/测试数据"; do
  "$studio/产出汇总.app/Contents/MacOS/Studio" --qa "$work/qa.js" "$work/检查.png" 1040 700 "$target"
  pids=$(cat "$studio/pids.txt")
  sleep .2
  for pid in $pids; do
    if kill -0 "$pid" 2>/dev/null; then
      ps -o pid,ppid,pgid,command -p "$pid"
      kill "$pid" 2>/dev/null || :
      echo "Process $pid still running" >&2
      exit 1
    fi
  done
done
../bin/vision ocr "$studio/media/scenes/sample.png" | grep -i ORANGE
../bin/vision cutout "$studio/media/scenes/sample.png" "$work/透明图.png"
sips -g hasAlpha "$work/透明图.png" | grep 'yes'
echo "Native QA passed."
