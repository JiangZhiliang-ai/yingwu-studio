// Real offline batch fault and restart drill. All files belong to one scratch workspace.
import { mkdtemp, mkdir, readFile, writeFile, stat, cp } from 'node:fs/promises'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
const root = join(import.meta.dirname, '..')
await mkdir(join(root, '验证'), { recursive: true })
const home = await mkdtemp(join(root, '验证', '批量实测-'))
const path = join(home, '订单.json'),
  out = join(home, '交付')
console.log(home)
const sample = JSON.parse(await readFile(join(root, 'docs/批量任务示例.json'), 'utf8'))
const [first, second] = sample.orders
first.assets = first.assets.map((a) => ({ ...a, file: '../' + a.file }))
second.file = '../' + second.file
// Optional second SKU from another category, taken from the bundled samples.
if (process.argv.includes('--mixed')) {
  Object.assign(second, {
    id: '丝绒唇膏',
    product: { name: '澄屿 丝绒唇膏', spec: '单支', facts: '正红色、丝绒管身' },
    file: '../assets/showcase/lip.png',
    draft: '一支正红，丝绒管身，配白衬衫就很好看。',
    images: [{ scene: 'velvet', title: '丝绒唇膏', subtitle: '一抹正红' }],
    creative: { category: '美妆', layout: 'center' },
  })
}
const correct = first.variants[0].shots[1].caption
first.variants[0].shots[1].caption = '便携罐装，500 mL。'
async function produce(name, code, resume) {
  await writeFile(path, JSON.stringify(sample, null, 2))
  const run = spawnSync(process.execPath, ['src/produce.mjs', path, out, ...(resume ? ['--resume'] : [])], {
    cwd: root,
    encoding: 'utf8',
    timeout: 300000,
  })
  const file = join(out, '批量汇总.json')
  const data = JSON.parse(await readFile(file, 'utf8'))
  console.log(name, data.totals)
  await cp(file, join(home, name + '.json'))
  assert.equal(run.status, code, run.stderr + ' ' + JSON.stringify(data.entries))
  return data
}
const bad = await produce('1-单项冲突', 1, false)
assert.equal(bad.totals.failed, 1)
assert.equal(bad.totals.done, 2)
assert.match(bad.entries[0].error, /500.*330/)
const untouched = join(out, bad.entries[1].folder, '作品包', '产出清单.json')
const original = (await stat(untouched)).mtimeMs
first.variants[0].shots[1].caption = correct
const fixed = await produce('2-改正并续跑', 0, true)
assert.equal(fixed.totals.done, 3)
assert.equal(fixed.totals.skipped, 2)
assert.equal((await stat(untouched)).mtimeMs, original)
for (const entry of fixed.entries) {
  const folder = join(out, entry.folder)
  const stats = JSON.parse(await readFile(join(folder, '任务统计.json'), 'utf8'))
  assert.equal(stats.summary.cloudCalls, 0)
  const pack = join(folder, '作品包')
  const m = JSON.parse(await readFile(join(pack, '产出清单.json'), 'utf8'))
  const review = JSON.parse(await readFile(join(pack, '检查报告.json'), 'utf8'))
  const product = entry.id === second.id ? second.product : first.product
  assert.deepEqual(m.product, product)
  const order = entry.id === second.id ? second : first.variants.find((v) => v.id === entry.variant)
  assert.equal(await readFile(join(pack, '发布文案.txt'), 'utf8'), order.draft)
  assert.equal(
    Object.keys(review.checkedFiles).length,
    m.images.length + review.samples.length + Number(!!m.videoId)
  )
  assert.ok(review.samples.length >= 1)
  assert.equal(m.quality.checked, true)
  assert.ok(!review.quality.issues.some((i) => i.code === 'OCR_TEXT_MISMATCH' && i.actual === '鮮橙入夏'))
  if (m.videoId) assert.ok(review.quality.metrics.video.decoded)
  for (const name of m.files) assert.ok((await stat(join(pack, name))).size > 0)
}
const same = await produce('3-重复提交', 0, true)
assert.equal(same.totals.skipped, 3)
assert.equal(same.totals.callsThisRun, 0)
console.log('verified')
