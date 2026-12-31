import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, cp, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { makeDoc, validateTask } from '../src/domain.mjs'
import { consistency } from '../src/quality-text.mjs'
import { board, campaign } from '../src/engines.mjs'
import { Studio } from '../src/studio.mjs'
const isolated = async (t) => {
  const home = await mkdtemp(join(tmpdir(), '映物-第三批-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  return home
}
const checkText = (draft, spec = '每瓶50毫升×2瓶', facts = '不含酒精，非有机原料，不包邮，非零糖') => {
  const d = makeDoc('样品')
  Object.assign(d.product, { spec, price: '十九元', facts })
  d.draft = draft
  return consistency(d).filter((i) => i.key === 'draft')
}
test('件数、单瓶、总量和中文售价分别比较，等量换算及促销不误判', () => {
  for (const [text, spec, code] of [
    ['五瓶装', '2 瓶装', 'PACK_SIZE'],
    ['12罐装，售价二十九元', '6 罐', 'PRICE_MISMATCH'],
    ['12罐装，售价二十九元', '6 罐', 'PACK_SIZE'],
    ['单瓶100毫升', undefined, 'SPEC_MISMATCH'],
    ['总净含量五十毫升', undefined, 'SPEC_MISMATCH'],
    ['50毫升×5', undefined, 'PACK_SIZE'],
    ['每瓶一百毫升', '2瓶装，总容量100ml', 'SPEC_MISMATCH'],
    ['二十九块九', undefined, 'PRICE_MISMATCH'],
  ]) {
    const issues = checkText(text, spec)
    assert.ok(
      issues.some((i) => i.code === code),
      text + ' ' + JSON.stringify(issues)
    )
  }
  for (const text of [
    '两瓶装，每瓶五十毫升，共0.1L，售价十九元',
    '50mL × 2 瓶，19元',
    '买一送一',
    '每次用一瓶',
    '不含酒精',
    '不包邮，非有机原料，非零糖',
  ]) {
    assert.deepEqual(
      checkText(text).filter((i) => i.severity === 'error'),
      [],
      text
    )
  }
})
test('否定句双向比对，转写只提醒，明确写反的文案阻止导出', () => {
  for (const [truth, claim] of [
    ['含酒精', '不含乙醇'],
    ['不含酒精', '含酒精'],
    ['无香精', '添加香精'],
    ['有机', '非有机'],
    ['不包邮', '全国包邮'],
    ['非零糖', '零糖'],
    ['零糖', '含糖'],
  ]) {
    assert.ok(
      checkText(claim, '', truth).some((i) => i.code === 'CLAIM_CONFLICT' && i.severity === 'error'),
      truth + ' / ' + claim
    )
  }
  assert.equal(checkText('包邮，有机，零糖').filter((i) => i.code === 'CLAIM_CONFLICT').length, 3)
  const d = makeDoc('样品')
  d.product.facts = '不含酒精'
  d.draft = '含酒精'
  assert.throws(() => validateTask('export', d), { code: 'QUALITY_BLOCKED' })
  assert.equal(
    consistency(d, [{ key: 'voice.0', text: '含酒精', label: '转写' }]).find((i) => i.key === 'voice.0')
      .severity,
    'warning'
  )
})
test('核对图片不会清除文案、字幕和配音稿里的旧品牌', () => {
  const d = makeDoc('样品')
  d.product.brand = '新品牌'
  d.artifacts.push({
    kind: 'image',
    id: 'a',
    style: d.style,
    productSnapshot: { ...d.product, brand: '旧品牌' },
  })
  d.selected = 'a'
  d.draft = '欢迎试试旧品牌'
  d.shots = [{ imageId: 'a', caption: '旧品牌样品', narration: '这是旧品牌' }]
  assert.ok(consistency(d).some((i) => i.code === 'STALE_PRODUCT'))
  d.reviewedSnapshots = { a: { ...d.product } }
  const issues = consistency(d)
  assert.ok(!issues.some((i) => i.code === 'STALE_PRODUCT'))
  assert.deepEqual(
    issues
      .filter((i) => i.code === 'OLD_IDENTITY')
      .map((i) => i.key)
      .sort(),
    ['draft', 'narration.0', 'shot.0']
  )
})
test('运行中更新隔离词库，旧报告、确认和导出失效，其他平台不受影响，新词实际命中', async (t) => {
  const home = await isolated(t)
  for (const folder of ['src', 'content'])
    await cp(join(import.meta.dirname, '..', folder), join(home, folder), { recursive: true })
  const { inspect } = await import(pathToFileURL(join(home, 'content/index.mjs')))
  const { keyFor, current, wordReview, reviewHit, validateTask } = await import(
    pathToFileURL(join(home, 'src/domain.mjs'))
  )
  const d = makeDoc('测试')
  d.draft = '加微信，新增测试短语'
  d.product.category = '非化妆品'
  const examine = () =>
    inspect({
      platform: d.platform,
      sources: [{ key: 'draft', label: '文案', text: d.draft }],
      product: d.product,
    })
  const report = await examine()
  d.artifacts.push({ kind: 'check', id: 'first', key: keyFor('check', d), report })
  reviewHit(d, { reportId: 'first', index: 0, confirmed: true, reason: '隔离测试' })
  const before = keyFor('export', d)
  const other = keyFor('check', { ...d, platform: 'xiaohongshu' })
  assert.ok(wordReview(d).decisions[0])
  const file = join(home, 'content/words/douyin.json')
  const rules = JSON.parse(await readFile(file))
  rules.categories['站外导流'].push('新增测试短语')
  await writeFile(file, JSON.stringify(rules))
  assert.equal(current(d, 'check'), null)
  assert.equal(wordReview(d), null)
  assert.notEqual(keyFor('export', d), before)
  assert.equal(keyFor('check', { ...d, platform: 'xiaohongshu' }), other)
  assert.throws(() => validateTask('export', d), { code: 'CHECK_REQUIRED' })
  const fresh = await examine()
  assert.notEqual(fresh.dictionaryVersion, report.dictionaryVersion)
  assert.ok(fresh.hits.some((x) => x.word === '新增测试短语'))
  await writeFile(file, '{')
  await assert.rejects(examine(), /词库/)
})
test('跨商品准确取消初稿，保留另一件；初稿禁止调用已选外部模型', async (t) => {
  const home = await isolated(t)
  const studio = new Studio(
    home,
    async ({ signal }) =>
      new Promise((_, fail) => signal.addEventListener('abort', () => fail(signal.reason), { once: true }))
  )
  try {
    const a = await studio.execute('boot'),
      b = await studio.create({ sample: true })
    const flow = await studio.execute('firstDraft', a)
    const status = await studio.execute('poll', b)
    assert.equal(status.jobs.length, 0)
    assert.equal(status.allJobs[0].pid, a.id)
    await assert.rejects(studio.execute('cancel', { id: b.id, jobId: flow.draftFlow.jobId }))
    await studio.execute('cancel', { id: a.id, jobId: flow.draftFlow.jobId })
    await studio.queue.idle()
    assert.equal(studio.view(a.id).jobs.length, 1)
    assert.equal(studio.view(a.id).jobs[0].status, 'cancelled')
    assert.equal(studio.view(b.id).rev, b.rev)
    const v = await studio.execute('configureModels', {
      id: b.id,
      rev: b.rev,
      patch: { videoEngine: 'agnes' },
    })
    await assert.rejects(studio.execute('firstDraft', v), /本机/)
    assert.equal(studio.view(b.id).jobs.length, 0)
  } finally {
    await studio.close()
  }
})
test('初稿执行中手改会暂停，原文和手动分镜保持不变', async (t) => {
  const { promise, resolve } = Promise.withResolvers()
  const studio = new Studio(await isolated(t), async ({ stage }) => {
    await promise
    await mkdir(stage)
    await writeFile(join(stage, 'test.mp4'), 'fixture')
    return { filename: 'test.mp4' }
  })
  try {
    const a = await studio.execute('boot')
    await studio.execute('firstDraft', a)
    await studio.execute('change', { id: a.id, rev: a.rev, patch: { draft: '手工改写' } })
    resolve()
    await studio.queue.idle()
    const v = studio.view(a.id)
    assert.equal(v.doc.draft, '手工改写')
    assert.deepEqual(v.doc.shots, a.doc.shots)
    assert.equal(v.jobs.length, 1)
    assert.match(v.draftFlow.message, /暂停/)
  } finally {
    resolve()
    await studio.close()
  }
})
test('长文案自动拆镜，只复用选中主图；中文场景词转换为本机模型提示', async (t) => {
  const studio = new Studio(await isolated(t), async ({ stage, job, doc, signal }) => {
    if (job.kind === 'storyboard') {
      assert.ok(job.refresh.coverOnly)
      return board({ ...doc, outputImages: [doc.selected] }, job.refresh.count, signal)
    }
    await mkdir(stage)
    await writeFile(join(stage, 'proof.txt'), 'fixture')
    return { filename: 'proof.txt', ...(job.kind === 'check' ? { report: { hits: [], ocr: [] } } : {}) }
  })
  try {
    const a = await studio.execute('boot')
    const draft =
      '一瓶清新的果味饮品。请看罐身的颜色、拉环和近处的水珠。拿起罐子看看背面的包装信息，再对照标签上的容量。'
    const b = await studio.execute('change', { id: a.id, rev: a.rev, patch: { draft, shots: [] } })
    const plan = await campaign({ ...b.doc, creative: { prompt: '柔光、浅粉色花瓣、大理石台面' } })
    for (const cue of ['soft diffused lighting', 'soft petals', 'pastel pink', 'marble surface'])
      assert.ok(plan.renderPlan.scenePrompt.includes(cue), plan.renderPlan.scenePrompt)
    await studio.execute('firstDraft', b)
    await studio.queue.idle()
    const v = studio.view(a.id)
    assert.ok(v.doc.shots.length > 1)
    assert.ok(v.doc.shots.every((s) => s.imageId === b.selected.id))
    assert.equal(v.doc.shots.map((s) => s.caption).join(''), draft)
    assert.deepEqual(v.jobs.map((j) => j.kind).sort(), ['check', 'storyboard', 'video'])
    assert.ok(!v.pack && v.report)
  } finally {
    await studio.close()
  }
})
