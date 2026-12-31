import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile, readFile, rename, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Studio } from '../src/studio.mjs'
import { quote } from '../src/models.mjs'
import { keyFor } from '../src/domain.mjs'

const file = join(import.meta.dirname, '../assets/mori.png')
const rev = (v) => ({ id: v.id, rev: v.rev })
async function space(t, worker) {
  const home = await mkdtemp(join(tmpdir(), '工作台测试-'))
  const box = { app: new Studio(home, worker), home }
  t.after(async () => {
    await box.app?.close()
    await rm(home, { recursive: true, force: true })
  })
  box.send = (...args) => box.app.dispatch(...args)
  box.patch = (v, patch) => box.send('change', { ...rev(v), patch })
  box.restart = async () => {
    await box.app.close()
    box.app = new Studio(home, worker)
  }
  return box
}
test('330 mL 改为 500 mL 后定位旧图和镜头。确认旧图不能消除字幕中的冲突', async (t) => {
  const { send, patch } = await space(t)
  let v = await send('boot')
  const first = v.selected
  v = await patch(v, {
    shots: [{ imageId: first.id, caption: '鲜橙气泡水 330 mL', seconds: 3 }],
    product: { spec: '500 mL', price: '10.5 元' },
    draft: '鲜橙气泡水500毫升，售价12元。',
  })
  const codes = v.issues.map((i) => i.code)
  for (const code of ['SPEC_MISMATCH', 'PRICE_MISMATCH', 'STALE_PRODUCT'])
    assert.ok(codes.includes(code), code)
  await assert.rejects(send('run', { ...rev(v), kind: 'export' }), { code: 'QUALITY_BLOCKED' })
  v = await send('action', { ...rev(v), action: 'confirmImage', imageId: first.id })
  assert.ok(!v.issues.some((i) => i.code === 'STALE_PRODUCT'))
  await assert.rejects(send('run', { ...rev(v), kind: 'export' }), { code: 'QUALITY_BLOCKED' })
  v = await send('action', {
    ...rev(v),
    action: 'editShot',
    index: 0,
    patch: { caption: '0.5 L', narration: '半升', seed: 28 },
  })
  v = await patch(v, { draft: '鲜橙气泡水 500 mL，售价 10.50 元。' })
  assert.deepEqual(
    v.issues.filter((i) => i.severity === 'error'),
    []
  )
  v = await patch(v, { product: { spec: '600 mL' } })
  assert.ok(v.issues.some((i) => i.code === 'STALE_PRODUCT' && i.relatedShots.includes(1)))
})
test('素材分离，切换过程中完成的识别和抠图只写入提交时的原图', async (t) => {
  const gate = Promise.withResolvers()
  const { send, patch } = await space(t, async ({ job, stage }) => {
    await gate.promise
    await mkdir(stage)
    if (job.kind === 'ocr') return { text: '主图识别' }
    await writeFile(join(stage, 'test.png'), 'test')
    return { filename: 'test.png' }
  })
  const a = await send('create', { file, label: '正面' })
  let b = await send('addAsset', { ...rev(a), file, label: '侧面' })
  assert.equal(b.assets[0].label, '正面')
  const id = b.assets[1].id
  await send('run', { ...rev(b), kind: 'ocr' })
  await send('run', { ...rev(b), kind: 'cutout' })
  b = await patch(b, { assetId: id, ocr: '侧面信息' })
  gate.resolve()
  for (let i = 0; i < 50; i++) {
    b = await send('get', { id: a.id })
    if (b.jobs.every((j) => j.status === 'done')) break
    await new Promise((r) => setTimeout(r, 20))
  }
  assert.equal(b.doc.ocr, '侧面信息')
  assert.equal(b.cut, null)
  b = await patch(b, { assetId: a.doc.assetId })
  assert.equal(b.doc.ocr, '主图识别')
  assert.equal(b.cut.missing, false)
  const other = await send('create', { file })
  await assert.rejects(patch(other, { assetId: id }), { code: 'NO_ASSET' })
  await assert.rejects(send('run', { ...rev(b), kind: 'video', refresh: { shots: [-1] } }))
})
test('恢复追加新版本，重启后能恢复后续编辑。旧版请求和丢失文件不能破坏当前项目', async (t) => {
  const { send, patch, restart, home } = await space(t)
  const a = await send('boot')
  const b = await patch(a, { product: { brand: 'MORI' }, draft: '第二版' })
  const c = await patch(b, { draft: '第三版', shots: [] })
  const d = await send('restore', { ...rev(c), targetRev: b.rev })
  assert.deepEqual(d.doc, b.doc)
  assert.equal(d.rev, c.rev + 1)
  assert.equal((await send('versions', { id: d.id })).length, 4)
  await assert.rejects(send('restore', { ...rev(c), targetRev: 1 }), { code: 'CONFLICT' })
  await restart()
  assert.equal((await send('version', { id: d.id, targetRev: c.rev })).doc.draft, '第三版')
  const diff = await send('compare', { id: d.id, fromRev: c.rev })
  assert.ok(diff.changes.includes('shots') && diff.changes.includes('draft'))
  const e = await send('restore', { ...rev(d), targetRev: c.rev })
  assert.deepEqual(e.doc, c.doc)
  const old = join(home, 'projects', e.id, a.images[1].file)
  await rename(old, old + '.hold')
  await assert.rejects(send('restore', { ...rev(e), targetRev: 1 }), { code: 'MISSING' })
  assert.equal((await send('get', { id: e.id })).rev, e.rev)
})
test('旧版数据库只补建可知版本，保留原修订号和已识别文字', async (t) => {
  const { app, restart, send } = await space(t)
  const a = await send('boot')
  const doc = app.store.read(a.id).doc
  for (const k of ['assets', 'assetId', 'outputImages', 'creative']) delete doc[k]
  doc.ocr = '历史识别'
  app.store.db.prepare('UPDATE projects SET doc=?,rev=14 WHERE id=?').run(JSON.stringify(doc), a.id)
  app.store.db.exec('DROP TABLE history;DROP TABLE inventory;PRAGMA user_version=1;')
  await restart()
  const v = await send('boot')
  assert.equal(v.rev, 14)
  assert.equal(v.assets[0].ocr, '历史识别')
  assert.deepEqual(
    (await send('versions', { id: a.id })).map((v) => v.rev),
    [14]
  )
  assert.equal((await send('version', { id: v.id, targetRev: 14 })).images.length, 3)
})
test('计价按项目隔离，区分未定、估算和实际金额，禁止未启用服务，缺价不按零算', async (t) => {
  const { app, send, restart } = await space(t)
  const a = await send('boot')
  const b = await send('create', { file })
  const call = (id) => send('usage', { id })
  const v = await send('configureModels', { ...rev(a), patch: { videoEngine: 'agnes' } })
  const p = await send('models', { id: a.id })
  const price = p.estimates.find((e) => e.kind === 'video')
  assert.equal(price.enabled, false)
  assert.equal(p.availability.videoEngine.agnes, false)
  assert.equal(p.availability.imageEngine.local, true)
  assert.equal(price.estimateCny, null)
  await assert.rejects(send('configureModels', { ...rev(v), patch: { ARK_API_KEY: 'secret' } }))
  await assert.rejects(send('setRates', { rates: { 'agnes.shot': -1 } }))
  await send('setRates', { rates: { 'agnes.shot': 0.1 } })
  const quote1 = quote(v.doc, 'video', app.meter.tariffs())
  assert.equal(quote1.estimateCny, 0.3)
  const row = app.store.read(a.id)
  await assert.rejects(
    app.meter.track(row, 'video', () => assert.fail('不应启动服务')),
    { code: 'NOT_CONFIGURED' }
  )
  // In-process accounting fixtures only. No real model requests or credentials.
  process.env.STUDIO_DRAMA_ALLOW_CLOUD = '1'
  process.env.AGNES_API_KEY = 'unused-test-fixture'
  try {
    await app.meter.track(row, 'video', async () => ({}), 'ok')
    await assert.rejects(
      app.meter.track(
        row,
        'video',
        async () => {
          throw new Error('timeout')
        },
        'doubt'
      ),
      /timeout/
    )
  } finally {
    delete process.env.STUDIO_DRAMA_ALLOW_CLOUD
    delete process.env.AGNES_API_KEY
  }
  const stat = (await call(a.id)).summary
  assert.equal(stat.costCny, null)
  assert.equal(stat.knownCny, 0.3)
  assert.equal((await call(a.id)).byTask.video.calls, 2)
  assert.equal(stat.unknownCosts, 1)
  await assert.rejects(send('settleUsage', { id: b.id, usageId: 'doubt', costCny: 1 }))
  await send('settleUsage', { id: a.id, usageId: 'doubt', costCny: 0 })
  await send('settleUsage', { id: a.id, usageId: 'ok', costCny: 0.15 })
  await send('setRates', { rates: { 'agnes.shot': 22 } })
  await restart()
  assert.equal((await call(a.id)).summary.costCny, 0.15)
  assert.equal((await call(b.id)).summary.calls, 0)
  assert.equal((await call()).summary.costCny, 0.15)
})

test('仅改文案不能清除已检测到的媒体损坏，新成片与重新检查分别解除拦截', async (t) => {
  const { send, patch, app } = await space(t)
  const v = await send('boot')
  const row = app.store.read(v.id)
  const d = row.doc
  const img = v.selected.id
  const movie = { id: 'before', kind: 'video', key: keyFor('video', d), file: 'test.mp4' }
  d.artifacts.unshift(movie)
  const issues = [
    { key: 'video', label: '成片', severity: 'error', code: 'AUDIO_EMPTY', message: '静音' },
    { key: img, label: '主图', severity: 'error', code: 'IMAGE_SIZE', message: '尺寸变化' },
  ]
  const metrics = { video: { id: movie.id }, images: [{ id: img }] }
  const check = {
    id: 'review1',
    kind: 'check',
    key: keyFor('check', d),
    file: 'test.json',
    report: { quality: { issues, metrics }, hits: [], ocr: [] },
  }
  d.artifacts.unshift(check)
  app.store.save(row)
  const edited = await patch(await send('get', { id: v.id }), { draft: '新文案' })
  assert.equal(edited.report, null)
  assert.deepEqual(new Set(edited.issues.filter((i) => i.severity === 'error')), new Set(issues))
  await assert.rejects(send('run', { ...rev(edited), kind: 'export' }), { code: 'QUALITY_BLOCKED' })
  const silent = await patch(edited, { shots: [] })
  assert.deepEqual(
    silent.issues.filter((i) => i.severity === 'error'),
    issues.slice(1)
  )
  const next = app.store.read(v.id)
  next.doc.artifacts.unshift({
    ...check,
    id: 'review2',
    key: keyFor('check', next.doc),
    report: { ...check.report, quality: { issues: [], metrics: { video: null, images: [{ id: img }] } } },
  })
  app.store.save(next)
  const revised = await patch(await send('get', { id: v.id }), { draft: '再次编辑' })
  assert.equal(revised.issues.filter((i) => i.severity === 'error').length, 0)
})
test('检查通过后被外部替换的图片不能连同旧报告一起导出', async (t) => {
  const { send, app } = await space(t)
  const a = await send('boot')
  const row = app.store.read(a.id)
  const d = row.doc
  const { createHash } = await import('node:crypto')
  const checksum = createHash('sha256')
    .update(await readFile(a.selected.path))
    .digest('hex')
  const report = {
    semantic: { status: 'local', added: 0 },
    quality: { issues: [] },
    hits: [],
    ocr: [],
    checkedFiles: { [a.selected.file]: checksum },
  }
  d.artifacts.unshift({ kind: 'check', id: 'check-1', file: 'test.json', key: keyFor('check', d), report })
  await writeFile(join(app.store.dir(a.id), 'test.json'), JSON.stringify(report))
  app.store.save(row)
  await writeFile(a.selected.path, await readFile(a.images[1].path))
  await send('run', { ...rev(await send('get', { id: a.id })), kind: 'export' })
  await app.queue.idle()
  const after = await send('get', { id: a.id })
  assert.equal(after.pack, null)
  assert.match(after.jobs[0].message, /检查后已改变/)
})
