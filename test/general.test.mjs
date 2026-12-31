import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, cp, writeFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { compose, inspect } from '../content/index.mjs'
import { consistency } from '../src/quality-text.mjs'
import { generalVersion } from '../content/general.mjs'
import { makeDoc, keyFor, validateTask, wordReview, reviewHit } from '../src/domain.mjs'

const product = { category: '非化妆品', name: '鲜橙气泡水', spec: '330 mL', facts: '便携罐装' }
const sources = (texts) => texts.map((text, i) => ({ key: 'item.' + i, label: '文案', text }))
const scan = (texts, options = {}) =>
  inspect({ product, platform: 'douyin', sources: sources(texts), ...options })
const platforms = ['douyin', 'xiaohongshu', 'taobao', 'jd']

test('通用商品样本逐句核对，四端都要求用词报告本身命中，并核对原文范围', async () => {
  const flag = [],
    pass = []
  for (const file of [
    'general-cases.json',
    'general-scenes.json',
    'general-independent.json',
    'general-final.json',
    'general-validation.json',
  ]) {
    const data = JSON.parse(await readFile(new URL('./' + file, import.meta.url)))
    flag.push(...data.flag)
    pass.push(...data.pass)
  }
  for (const platform of platforms) {
    const texts = [...flag, ...pass]
    const r = await scan(texts, { platform })
    assert.equal(r.generalVersion, generalVersion)
    assert.equal(r.cosmeticsVersion, undefined)
    for (const h of r.hits) {
      const text = texts[+h.key.split('.')[1]]
      assert.ok(h.reason && h.basis)
      assert.equal(text.slice(h.start, h.end), h.word)
    }
    const keys = new Set(r.hits.map((h) => h.key))
    texts.forEach((text, i) => assert.equal(keys.has('item.' + i), i < flag.length, platform + ' ' + text))
  }
})

test('正常文案、同段转折、组合字符、跨来源、重复项与自定义词优先级', async () => {
  const safe = [
    '最外层为纸质包装',
    '首次充电请用原装电源',
    '最多能装下两瓶水',
    '推荐在最佳赏味期内食用',
    '不适合婴儿使用',
    '不能保证绝对安全',
    '第一批货已到店',
    '没有零风险的产品',
    '本品不能代替药物治疗',
    '请勿添加微信好友',
    '固件已修复连接问题',
    '有机会试试',
    '请把开关拨到最低档',
    '请勿扫码转账',
    '不包邮',
    '有机玻璃',
    '第一张图为包装说明',
  ]
  const r = await scan(safe)
  assert.deepEqual(r.hits, [])
  for (const text of safe) {
    const d = makeDoc('样例')
    Object.assign(d, { product, draft: text, platform: 'douyin', shots: [] })
    assert.deepEqual(
      consistency(d).filter((x) => x.key === 'draft'),
      [],
      text
    )
  }
  const text = '🥤请在最佳赏味期内饮用。并非销量第一，但喝了能增强免疫力。减 féi，减 féi。'
  const mixed = await scan([
    text,
    '不宣称降糖，但能改善睡眠。',
    '请勿扫码转账；想要优惠就加薇芯。',
    '没有治疗作用，绝对安全。',
  ])
  for (const h of mixed.hits.filter((x) => x.key === 'item.0'))
    assert.equal(h.word, text.slice(h.start, h.end))
  assert.equal(mixed.hits.filter((x) => x.word === '减 féi').length, 2)
  assert.ok(!mixed.hits.some((x) => /最佳|治疗|第一|降糖/.test(x.word)))
  assert.ok([0, 1, 2, 3].every((i) => mixed.hits.some((h) => h.key === 'item.' + i)))
  const custom = await scan(['最佳赏味期，修复补丁'], { customWords: ['最佳', '修复'] })
  assert.deepEqual(
    custom.hits.map((h) => h.word),
    ['最佳', '修复']
  )
  const p = { ...product, facts: '支持包邮' }
  assert.ok(
    consistency({ ...makeDoc('样例'), product: p, draft: '不包邮' }).some((x) => x.code === 'CLAIM_CONFLICT')
  )
})

test('正常商品的十二版草稿不误报，资料未定不能放行，化妆品按已填功效检查', async () => {
  for (const platform of platforms) {
    const copy = [0, 1, 2].map((variant) => compose({ product, platform, variant }))
    assert.equal((await scan(copy, { platform })).result, '放行')
  }
  assert.equal((await scan(['用于日常清洁'], { product: { name: '清洁用品' } })).result, '信息不足')
  const r = await scan(['清洁'], {
    product: {
      category: '普通',
      name: '洁面',
      registration: '示例',
      effects: ['清洁'],
      evidence: '内部示例',
    },
  })
  assert.ok(r.cosmeticsVersion && !r.generalVersion)
  assert.equal(r.result, '放行')
})

test('通用商品更新规则会使旧报告及其确认失效，化妆品的检查键保持不变', async (t) => {
  const d = makeDoc('测试')
  d.product = { ...product }
  d.draft = '每天饮用可以调节血脂'
  const report = await inspect({
    platform: d.platform,
    product,
    sources: [{ key: 'draft', label: '文案', text: d.draft }],
  })
  assert.ok(report.hits.length)
  d.artifacts.unshift({ kind: 'check', id: 'old', key: keyFor('check', d), report })
  assert.throws(() => validateTask('export', d), { code: 'INCOMPLETE' })
  report.semantic = { status: 'local', added: 0 }
  assert.throws(() => validateTask('export', d), { code: 'REVIEW_REQUIRED' })
  reviewHit(d, { reportId: 'old', index: 0, reason: '隔离测试', confirmed: true })
  assert.ok(wordReview(d).decisions[0])
  const home = await mkdtemp(join(tmpdir(), 'studio-gen-regression-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  for (const folder of ['src', 'content'])
    await cp(join(import.meta.dirname, '..', folder), join(home, folder), { recursive: true })
  const file = join(home, 'content/general.mjs')
  const before = await readFile(file, 'utf8')
  await writeFile(file, before.replace('疾病与身体功能', '功效确认'))
  const next = await import(pathToFileURL(join(home, 'src/domain.mjs')))
  assert.notEqual(next.keyFor('check', d), keyFor('check', d))
  assert.equal(next.current(d, 'check') ?? null, null)
  assert.throws(() => next.validateTask('export', d), { code: 'CHECK_REQUIRED' })
  d.product.category = '普通'
  assert.equal(next.keyFor('check', d), keyFor('check', d))
})

test('营养描述仅豁免完整重现的已填品名，条件说明、拒绝私下交易与真实引导分开识别', async () => {
  const known = { ...product, name: '无糖气泡水' }
  const set = JSON.parse(await readFile(new URL('./general-holdout.json', import.meta.url)))
  const label = '这款无糖气泡水不含酒精，开盖后请尽快饮用。'
  for (const platform of platforms) {
    const r = await scan([...set.flag, ...set.pass], { platform })
    const keys = new Set(r.hits.map((h) => h.key))
    set.flag.forEach((text, i) => assert.ok(keys.has('item.' + i), platform + ' ' + text))
    assert.deepEqual(
      set.pass.filter((text, i) => keys.has('item.' + (i + set.flag.length))),
      [label]
    )
  }
  for (const platform of platforms) {
    const r = await scan([label, '儿童使用时需要成人陪同。', '我们不接受私下转账，请通过订单付款。'], {
      product: known,
      platform,
    })
    assert.deepEqual(r.hits, [])
    assert.ok((await scan([label], { platform })).hits.some((h) => h.word === '无糖'))
    const mixed = await scan(
      ['无糖气泡水，这款饮料绝对无糖，放心喝。', '不接受私下转账。需要优惠请加微信下单。'],
      { product: known, platform }
    )
    assert.ok(mixed.hits.some((h) => h.word === '无糖' && h.start > 4))
    assert.ok(mixed.hits.some((h) => h.key === 'item.1' && h.start > 9))
  }
})
