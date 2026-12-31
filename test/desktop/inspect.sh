#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/../.."
w="${1:-1290}";h="${2:-827}";home="$3";out="$4";shift 4
if [[ $# == 0 ]];then set -- video product image copy map cut check out;fi
mkdir -p "$out"
for route in "$@"; do
 target="$out/$w-$route"
 sed "s/'ROUTE'/'$route'/" test/desktop/screen.js > "$target.js"
 ./产出汇总.app/Contents/MacOS/Studio --qa "$target.js" "$target.png" "$w" "$h" "$home" > "$target.json"
 cat "$target.json";echo
 node --input-type=module - "$target.json" "$route" <<'NODE'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const r=JSON.parse(readFileSync(process.argv[2]))
assert.equal(r.route,process.argv[3])
for(const key of ['failed','invalid','offscreen','overfull','unbound','notice'])assert.equal(r[key].length,0,key+' '+r[key])
NODE
done
