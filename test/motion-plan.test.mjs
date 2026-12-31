import test from 'node:test'
import assert from 'node:assert/strict'
import { join, dirname } from 'node:path'
import { mkdtemp, rm, mkdir, writeFile, copyFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import sharp from 'sharp'
import { Studio } from '../src/studio.mjs'
import { motionPlan } from '../src/motion-plan.mjs'
import { prepareMotion } from '../src/motion-layers.mjs'
import { makeDoc } from '../src/domain.mjs'

async function sandbox(t) {
  const path = await mkdtemp(join(tmpdir(), '映物-分层-'))
  t.after(() => rm(path, { recursive: true, force: true }))
  return path
}

test('静态图先逐镜预检，再按确认的分镜补层。失败重试保留参数，切换快速运镜不混用', async (t) => {
  const base = await sandbox(t)
  let count = 0
  const app = new Studio(base, async (opts) => {
    const { doc, shots = doc.shots, stage, job } = opts
    await mkdir(stage)
    const out = await prepareMotion({ ...opts, shots, refresh: job.refresh })
    if (!count++) throw Error('模拟第一轮动态模型失败')
    await writeFile(join(stage, 'video.mp4'), 'mock-output')
    return { mode: 'motion', filename: 'video.mp4', motionLayers: out.layers, cache: { layers: out.cache } }
  })
  try {
    let v = await app.dispatch('boot')
    const call = (method, p) => app.dispatch(method, { id: v.id, rev: v.rev, ...p })
    const shot = { ...v.doc.shots[0], narration: '单独的配音稿' }
    v = await call('change', {
      patch: { videoEngine: 'motion', shots: [shot, { ...shot, caption: '不同字幕' }] },
    })
    const before = v.motionPlan
    assert.equal(before.missing, 2)
    assert.equal(before.prepare, 1)
    assert.equal(before.maxMotion, 1)
    assert.equal(before.shots[1].first, 0)
    if (!before.ready) {
      await assert.rejects(call('run', { kind: 'video' }), { code: 'NOT_CONFIGURED' })
      return
    }
    await assert.rejects(call('run', { kind: 'video' }), { code: 'MOTION_CONFIRM' })
    const refresh = { prepareMotion: before.token }
    v = await call('action', { action: 'editShot', index: 1, patch: { caption: '已经改稿' } })
    await assert.rejects(call('run', { kind: 'video', refresh }), { code: 'MOTION_CONFIRM' })
    assert.equal(count, 0)
    const { jobId } = await call('run', { kind: 'video', refresh: { prepareMotion: v.motionPlan.token } })
    await app.queue.idle()
    v = await call('get')
    assert.equal(v.video, null)
    assert.equal(v.motionPlan.prepare, 1)
    assert.match(v.jobs[0].message, /模拟第一轮/)
    await call('retry', { jobId })
    await app.queue.idle()
    v = await call('get')
    assert.equal(v.video.cache.layers.restored, 1)
    assert.equal(v.motionPlan.prepare, 0)
    assert.equal(v.motionPlan.shots[0].status, 'reuse')
    const done = v.video
    assert.equal(v.doc.shots[0].narration, shot.narration)
    assert.equal(v.doc.shots[1].caption, '已经改稿')
    v = await call('change', { patch: { videoEngine: 'local' } })
    assert.equal(v.video, null)
    await assert.rejects(call('run', { kind: 'video', refresh }))
    v = await call('change', { patch: { videoEngine: 'motion' } })
    assert.equal(v.video.id, done.id)
    await rm(join(dirname(done.path), done.motionLayers[0].foreground))
    v = await call('get')
    assert.equal(v.motionPlan.prepare, 1)
    assert.ok(await readFile(done.path))
    await rm(v.images.find((a) => a.id === shot.imageId).path)
    v = await call('get')
    assert.equal(v.motionPlan.blocked, 2)
    await assert.rejects(call('run', { kind: 'video' }), { code: 'MISSING' })
  } finally {
    await app.close()
  }
})

test('不同角度各用成品图像素，保留商品框和标题，完整的前景与背景原样引用', async (t) => {
  const base = await sandbox(t)
  const doc = makeDoc('', true)
  doc.videoEngine = 'motion'
  const productBox = { left: 160, top: 40, width: 96, height: 104 }
  const text = { left: 24, top: 25, width: 80, height: 18 }
  for (const [i, bg] of ['red', 'blue', 'green'].entries()) {
    const id = 'photo' + i
    const file = id + '.png'
    await sharp({ create: { width: 320, height: 180, channels: 3, background: 'white' } })
      .composite(
        [productBox, text].map(({ width, height, top, left }) => ({
          left,
          top,
          input: { create: { width, height, channels: 3, background: bg } },
        }))
      )
      .png()
      .toFile(join(base, file))
    doc.artifacts.push({
      kind: 'image',
      assetId: 'angle' + i,
      id,
      file,
      style: { scene: i === 0 ? 'white' : 'beach', title: '保留包装' },
      productBox,
      textBoxes: [text],
      engine: 'local',
    })
    doc.shots.push({ imageId: id, caption: '角度' + i, seconds: 2 })
  }
  // The selected source is deliberately absent and unrelated to both shots.
  doc.assetId = 'unused'
  doc.source = 'unrelated.png'
  const third = doc.artifacts[2]
  third.background = 'clean.png'
  third.foreground = 'original.png'
  third.sceneInfo = { seed: 42 }
  await copyFile(join(base, third.file), join(base, third.foreground))
  await copyFile(join(base, third.file), join(base, third.background))
  const plan = motionPlan(doc, base)
  assert.equal(plan.prepare, 2)
  assert.equal(plan.shots[2].status, 'ready')
  if (!plan.ready) return
  const stage = await mkdtemp(join(base, 'stage-'))
  const result = await prepareMotion({
    doc,
    base,
    stage,
    shots: doc.shots,
    refresh: { prepareMotion: plan.token },
  })
  assert.equal(result.layers.length, 2)
  assert.equal(result.cache.ready, 1)
  assert.equal(result.shots[2].motion.foreground, join(base, third.foreground))
  for (const i of [0, 1]) {
    const { foreground } = result.shots[i].motion
    for (const box of [productBox, text]) {
      const { data, info } = await sharp(foreground).extract(box).raw().toBuffer({ resolveWithObject: true })
      assert.equal(info.channels, 4)
      const rgba = [...data.subarray(0, 4)]
      assert.deepEqual(rgba, i === 0 ? [255, 0, 0, 255] : [0, 0, 255, 255])
      for (let p = 3; p < data.length; p += 4) assert.equal(data[p], 255)
    }
  }
})

test('无独立原图的旧海报可从成品分离主体并填补空景，未确认或中止不会生成', async (t) => {
  const base = await sandbox(t)
  const doc = makeDoc('', true)
  doc.videoEngine = 'motion'
  const file = 'flat.png'
  await copyFile(join(import.meta.dirname, '../assets/garden.png'), join(base, file))
  doc.artifacts = [{ kind: 'image', id: 'old', file, style: { scene: 'garden' }, engine: 'seedream' }]
  doc.shots = [{ imageId: 'old', seconds: 2, caption: '原字幕' }]
  const plan = motionPlan(doc, base)
  if (!plan.ready) return
  const run = (signal) =>
    prepareMotion({
      base,
      doc,
      stage: base,
      shots: doc.shots,
      signal,
      refresh: { prepareMotion: plan.token },
    })
  await assert.rejects(run(AbortSignal.abort()), { name: 'AbortError' })
  const result = await run()
  assert.equal(result.layers[0].method, 'masked')
  const pair = result.shots[0].motion
  const center = { left: 540, top: 540, width: 1, height: 1 }
  const read = (file) => sharp(file).extract(center).ensureAlpha().raw().toBuffer()
  assert.deepEqual(await read(join(base, file)), await read(pair.foreground))
  assert.equal((await sharp(pair.source).metadata()).width, 512)
})
