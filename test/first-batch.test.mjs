import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { inspect } from '../content/index.mjs'
import { cosmeticsVersion } from '../content/cosmetics.mjs'
import { Studio } from '../src/studio.mjs'
import { makeDoc, normalizeDoc, keyFor, validateTask, reviewHit, wordReview } from '../src/domain.mjs'
import { imageEngine } from '../src/config.mjs'
const product = {
  name: '测试护肤乳',
  category: '普通',
  registration: '示例编号',
  effects: ['保湿', '舒缓'],
  evidence: '保湿舒缓试验档案',
}
const inspectTexts = (texts, p = product, customWords = []) =>
  inspect({
    product: p,
    platform: 'xiaohongshu',
    customWords,
    sources: texts.map((text, i) => ({ text, key: 'draft.' + i, label: '文案' })),
  })

test('补充话术覆盖类别、原料、变体、语境和原文范围', async () => {
  const risky = [
    '🌿主打美ＢＡＩ与锁水',
    '号称能治疗皮炎',
    '晒后即可淡化黑斑',
    '二十天年轻五岁',
    '专家力荐本款精华',
    '0风险安心护理',
    '有效抚平干纹',
    '三周美白',
    '从此永不反弹',
    'yào之外的药 · 妆概念',
    '改善肌肤 · 促使细胞再生',
    '含有透明质酸',
    '调查显示多数人满意',
    '持妆12小时',
    '原价290元，今天半价',
  ]
  const safe = [
    '最近天气比较干燥',
    '晚上最后一层薄涂即可',
    '第一次打开时撕去封膜',
    '最好先在手腕试一试',
    '洗脸后用来补水',
    '按压一泵均匀涂开',
    '使用后记得盖紧瓶盖',
    '本品不可替代药物治疗',
    '出差也能随身携带',
    '舒缓肌肤并锁水',
  ]
  const report = await inspectTexts([...risky, ...safe])
  assert.equal(report.cosmeticsVersion, cosmeticsVersion)
  assert.equal(report.result, '拦截')
  for (const h of report.hits) {
    assert.ok(h.reason && h.basis && ['拦截', '复核'].includes(h.level))
    assert.equal(risky[+h.key.split('.')[1]]?.slice(h.start, h.end), h.word)
  }
  const keys = new Set(report.hits.map((x) => x.key))
  assert.deepEqual(
    [...keys],
    risky.map((_, i) => 'draft.' + i)
  )
  const label = await inspectTexts(['儿童可用的食品级乳霜'], { ...product, category: '儿童' })
  assert.equal(label.result, '拦截')
  assert.equal((await inspectTexts(['保湿'], product, ['保湿'])).hits[0].source, '自定义')
  assert.equal((await inspectTexts(['防晒霜'], { ...product, effects: ['防晒'] })).result, '信息不足')
  assert.equal(
    (await inspectTexts(['防晒霜'], { ...product, category: '特殊', effects: ['防晒'] })).result,
    '放行'
  )
  assert.equal((await inspectTexts(['实测保湿48小时'])).result, '复核')
})
test('新项目使用预设背景并独立保存场景参数，老项目按项目编号稳定补齐', () => {
  const a = makeDoc('甲'),
    b = makeDoc('乙')
  assert.equal(imageEngine(a), 'local')
  assert.notEqual(a.sceneSeed, b.sceneSeed)
  assert.equal(normalizeDoc(structuredClone(a), 'id').sceneSeed, a.sceneSeed)
  delete a.sceneSeed
  const old = (id) => normalizeDoc(structuredClone(a), id).sceneSeed
  assert.equal(old('甲'), old('甲'))
  assert.notEqual(old('甲'), old('乙'))
})
test('报告、逐条确认和导出相互绑定，允许撤回，不能沿用上次检查的决定', async () => {
  const d = makeDoc('护肤乳')
  d.product = product
  d.draft = '药妆护肤，医师推荐'
  const attach = async (id) => {
    const report = await inspectTexts([d.draft], d.product)
    report.semantic = { status: 'local', added: 0 }
    d.artifacts.unshift({ id, kind: 'check', report, key: keyFor('check', d) })
  }
  assert.throws(() => validateTask('export', d), { code: 'CHECK_REQUIRED' })
  await attach('first')
  assert.equal(wordReview(d).pending, 2)
  const accept = { reportId: 'first', confirmed: true, index: 0, reason: '核对记录编号 A-1' }
  assert.throws(() => reviewHit(d, { ...accept, reason: '   ' }))
  reviewHit(d, accept)
  assert.equal(wordReview(d).pending, 1)
  assert.throws(() => validateTask('export', d), { code: 'REVIEW_REQUIRED' })
  reviewHit(d, { ...accept, index: 1 })
  validateTask('export', d)
  assert.ok(wordReview(d).decisions.every((r) => r.word && r.reason && Date.parse(r.confirmedAt)))
  reviewHit(d, { ...accept, confirmed: false })
  assert.throws(() => validateTask('export', d), { code: 'REVIEW_REQUIRED' })
  await attach('second')
  assert.equal(wordReview(d).pending, 2)
  assert.throws(() => reviewHit(d, accept), { code: 'STALE' })
  d.product = { ...product, evidence: '' }
  d.draft = '日常保湿'
  await attach('third')
  assert.equal(d.artifacts[0].report.result, '信息不足')
  assert.throws(() => validateTask('export', d), { code: 'PROFILE_REQUIRED' })
  d.product.evidence = '另一份报告'
  assert.throws(() => validateTask('export', d), { code: 'CHECK_REQUIRED' })
})

test('分离块未清除时拦截，擦除保留原件，重新制图复检后能打包且主图和九格带标识', async (t) => {
  const base = await mkdtemp(join(tmpdir(), 'studio-mask-'))
  const studio = new Studio(base)
  t.after(async () => {
    await studio.close()
    await rm(base, { recursive: true, force: true })
  })
  const file = join(base, 'mask.png')
  await sharp(
    Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800"><rect x="170" y="60" width="250" height="650" rx="24" fill="#008488"/><rect x="530" y="110" width="36" height="44" fill="#cc2222"/></svg>'
    )
  )
    .png()
    .toFile(file)
  let v = await studio.execute('create', { file })
  const original = await readFile(v.source.path)
  const call = (method, p) => studio.execute(method, { id: v.id, rev: v.rev, ...p })
  const run = async (kind) => {
    const { jobId } = await call('run', { kind })
    await studio.queue.idle()
    v = await call('get', {})
    const job = v.jobs.find((j) => j.id === jobId)
    assert.equal(job.status, 'done', job.message)
  }
  v = await call('change', { patch: { product, draft: '补水保湿' } })
  await run('image')
  assert.equal(v.selected.engine, 'local')
  await run('check')
  assert.ok(v.issues.some((i) => i.code === 'ISOLATED_FOREGROUND'))
  await assert.rejects(call('run', { kind: 'export' }), { code: 'QUALITY_BLOCKED' })
  const first = v.selected
  await assert.rejects(call('erase', { assetId: 'wrong', strokes: [] }), { code: 'STALE' })
  v = await call('erase', { assetId: v.doc.assetId, strokes: [{ size: 0.18, points: [[0.91, 0.16]] }] })
  assert.deepEqual(await readFile(v.source.path), original)
  assert.ok(v.dirtyStyle && !v.report)
  await run('image')
  await run('check')
  assert.equal(v.report.result, '放行')
  assert.ok(!v.issues.some((i) => i.code === 'ISOLATED_FOREGROUND'))
  await run('export')
  for (const filename of ['商品主图.png', v.selected.gridName]) {
    const meta = await sharp(join(v.pack.path, filename)).metadata()
    assert.match(meta.xmpAsString, /AIGC.*ProduceID/)
  }
  v = await call('change', { patch: { outputImages: [first.id] } })
  await run('check')
  await assert.rejects(call('run', { kind: 'export' }), { code: 'QUALITY_BLOCKED' })
})

test('泵头下方的分离残留落在主体外框以内也会被发现', async (t) => {
  const base = await mkdtemp(join(tmpdir(), 'studio-pump-'))
  t.after(() => rm(base, { recursive: true, force: true }))
  const { inspectImage } = await import('../src/quality-media.mjs')
  const product = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800"><path fill="#397575" d="M0 0H510V200H800V800H260V200H340V60H0Z"/><circle cx="100" cy="240" r="30" fill="red"/></svg>'
  )
  await sharp(product).png().toFile(join(base, 'source.png'))
  await sharp(product).flatten({ background: 'white' }).png().toFile(join(base, 'result.png'))
  const issues = []
  await inspectImage(
    base,
    {
      id: 'pump',
      file: 'result.png',
      source: 'source.png',
      productBox: { left: 0, top: 0, width: 800, height: 800 },
    },
    '主图',
    issues
  )
  const fragment = issues.find((i) => i.code === 'ISOLATED_FOREGROUND')
  assert.equal(fragment?.regions.length, 1)
  assert.ok(Math.abs(fragment.regions[0].left - 70) < 4)
})
