import test from 'node:test'
import assert from 'node:assert/strict'
import { makeDoc, delivery, keyFor, current, patchDoc, reviewSources } from '../src/domain.mjs'
import { makeCopy, engines } from '../src/engines.mjs'

test('本机七项服务具备运行条件，测试进程不使用云配置', async () => {
  const e = await engines()
  assert.equal(Object.keys(e).length, 7)
  assert.equal(e.ocr.ready, true)
  assert.equal(e.cutout.ready, true)
  assert.equal(e.sharp.version, '0.35.6')
  assert.equal(e.video.ffmpeg, true)
  assert.equal(e.video.cloudAllowed, false)
  assert.equal(e.words.audio.ready, true)
  assert.equal(e.poster.analyze, true)
  assert.equal(e.poster.copy, true)
  assert.equal(e.poster.cloud.render, false)
  assert.equal(e.product.local, true)
  assert.equal(e.product.scene.ready, true)
  assert.equal(e.product.cloud, false)
})

test('静音片沿用相同的字幕起点，时间线变化或增加音轨需重新检查', () => {
  const d = makeDoc('', true)
  d.shots = [
    { imageId: 'one', seconds: 4, caption: '第一段' },
    { imageId: 'one', seconds: 3, caption: '第二段' },
  ]
  d.artifacts.push({ kind: 'image', id: 'one', style: {} })
  const review = {
    kind: 'check',
    key: keyFor('check', d),
    id: 'review',
    report: { ocr: [], hits: [], supported: true },
  }
  const video = {
    kind: 'video',
    key: keyFor('video', d),
    id: 'video',
    timeline: [{ start: 0 }, { start: 4 }],
  }
  d.artifacts.push(review, video)
  assert.equal(current(d, 'check'), review)
  video.timeline[1].start = 5.25
  assert.equal(current(d, 'check'), null)
  assert.ok(reviewSources(d).some((s) => s.label.includes('5.25 秒')))
  video.timeline[1].start = 4
  video.hasAudio = true
  assert.equal(current(d, 'check'), null)
  review.key = keyFor('check', d)
  review.report.voice = { matchesScript: false, status: 'read' }
  assert.ok(delivery(d).some((s) => s.includes('口播')))
  patchDoc(d, { voice: 'say' })
  assert.equal(current(d, 'video'), null)
  assert.equal(current(d, 'check'), null)
})

test('小红书草稿限定在确认的商品短语内', async () => {
  const d = makeDoc('', true)
  d.platform = 'xiaohongshu'
  const { draft, engine } = await makeCopy(d)
  assert.equal(engine, 'MLX')
  const allowed = [d.product.name, d.product.spec, ...d.product.facts.split('、')]
  assert.ok(draft.includes(d.product.name))
  assert.ok(
    draft
      .replace(/。$/, '')
      .split('，')
      .every((s) => allowed.includes(s))
  )
})

test('动态模式拒绝缺少独立前景的旧图，避免悄悄退回静态片', async () => {
  const { film } = await import('../src/engines.mjs')
  const doc = makeDoc('', true)
  patchDoc(doc, { videoEngine: 'motion' })
  await assert.rejects(film({ doc, shots: [{ image: 'old.png' }] }), /保留商品前景/)
})

test('任务命令不接受云端模式，也不会覆盖已存在的交付目录', async (t) => {
  const { mkdtemp, writeFile, readFile, rm } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { execFileSync } = await import('node:child_process')
  const base = await mkdtemp(join(tmpdir(), '产出汇总命令-'))
  t.after(() => rm(base, { recursive: true, force: true }))
  const config = join(base, '任务.json')
  const run = () => execFileSync(process.execPath, ['src/produce.mjs', config, base], { stdio: 'pipe' })
  const order = { product: { name: '测试' }, file: '图.png', images: [{ scene: 'beach' }] }
  await writeFile(config, JSON.stringify({ ...order, imageEngine: 'grsai' }))
  assert.throws(run, /仅允许本机引擎/)
  await writeFile(config, JSON.stringify(order))
  assert.throws(run, /EEXIST/)
  assert.deepEqual(JSON.parse(await readFile(config)), order)
})
