#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
if [[ $# == 0 ]]; then exec python3 fixture.py "${0##*/}"; fi
work="$1"
mkdir -p "$work"/{src,web,qa}
cp -R ../产出汇总.app "$work/"
cp Bridge.swift "$work"
python3 - "$work" <<'PY'
import sys
s=open('Main.swift').read()
s=s.replace('guard test == nil, webView != nil', 'guard webView != nil')
s=s.replace('guard test == nil else { return true }','')
s=s.replace('self.cleanup()\n                        exit(0)','''DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) {
                            NSApp.terminate(nil)
                        }
                        _ = self.windowShouldClose(self.window)
''')
s=s.replace('        askingToQuit = false\n        guard approved','        print("hook.result",approved)\n        askingToQuit = false\n        guard approved')
open(sys.argv[1]+'/Main.swift','w').write(s)
PY
xcrun swiftc -parse-as-library -swift-version 5 -target arm64-apple-macos13.0 "$work/Main.swift" "$work/Bridge.swift" -o "$work/产出汇总.app/Contents/MacOS/Studio"
codesign --force --sign - --timestamp=none "$work/产出汇总.app"
echo '<!doctype html><title>Test</title>' > "$work/web/index.html"
cat > "$work/src/server.mjs" <<'JS'
import {createInterface} from 'node:readline'
for await(const line of createInterface({input:process.stdin})){
  const {id}=JSON.parse(line)
  console.log(JSON.stringify({id,ok:true,result:true}))
}
JS
cat > "$work/qa.js" <<'JS'
let n=0
window.studioBeforeClose=async function(){
  // QA confirm returns true without user interaction. Reject first quit to check retry.
  n++
  if(!confirm('测试'))throw new Error('QA confirm')
  await rpc('save')
  return n===2
}
return true
JS
python3 - "$work" <<'PY'
import subprocess,sys
path=sys.argv[1]
p=subprocess.Popen([path+'/产出汇总.app/Contents/MacOS/Studio', '--qa',path+'/qa.js',path+'/out.png','960','610',path+'/qa'],stdout=subprocess.PIPE,text=True)
try:
    out=p.communicate(timeout=8)[0]
    print(out)
    assert 'hook.result false' in out and 'hook.result true' in out
except subprocess.TimeoutExpired:
    p.kill();p.wait()
    raise
PY
