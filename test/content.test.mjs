import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFile, readdir } from 'node:fs/promises'
import { compose, inspect, promptFor, splitCaptions } from '../content/index.mjs'

const product = Object.freeze({
  name: 'MORI 鲜橙气泡水',
  spec: '330 mL',
  facts: '鲜橙风味、细密气泡、便携罐装',
})
const draft = (text) => ({ key: 'draft', label: '发布文案', text })
const words = (report) => report.hits.map((hit) => hit.word)

test('原词库优先长词，保留重复出现的位置，重复词与分类只给出一次可编辑范围', async () => {
  const sources = [draft('最佳  最好用  最佳  最'), { key: 'ocr', label: '海报', text: '最先进水平' }]
  const report = await inspect({ platform: 'douyin', sources, customWords: ['最佳', '最佳', ''] })
  assert.equal(report.supported, true)
  assert.deepEqual(words(report), ['最佳', '最好用', '最佳', '最', '最先进水平'])
  assert.deepEqual(
    report.hits.map((h) => [h.start, h.end]),
    [
      [0, 2],
      [4, 7],
      [9, 11],
      [13, 14],
      [0, 5],
    ]
  )
  assert.equal(report.hits[0].category, '极限词')
  assert.equal(report.hits[0].suggestion, '好')
  assert.equal(report.hits.at(-1).key, 'ocr')
  assert.equal(report.hits.at(-1).label, '海报')
  assert.equal(report.hits.at(-1).suggestion, null)
})

test('Python 字符到 UTF-16 数组偏移可回写表情、大小写和带组合符的文字', async () => {
  const text = '👩🏽‍🏭İ🍊Vx 加v 𠀋最佳 İMORI #橙|子'
  const report = await inspect({
    platform: 'douyin',
    sources: [draft(text)],
    customWords: ['İMORI', '#橙|子'],
  })
  assert.deepEqual(words(report), ['Vx', '加v', '最佳', 'İMORI', '#橙|子'])
  for (const h of report.hits) {
    assert.equal(text.indexOf(h.word), h.start)
    assert.equal(text.slice(h.start, h.end), h.word)
  }
  const h = report.hits.find((h) => h.word === '最佳')
  assert.equal(text.slice(0, h.start) + h.suggestion + text.slice(h.end), text.replace('最佳', '好'))
})

test('四个平台词库互不串用，电商场景与通用及自定义词共存', async () => {
  const options = { sources: [draft('戳我 企鹅群 加微信 最佳 柠檬')], customWords: [' 柠檬 '] }
  let report = await inspect({ platform: 'douyin', ...options })
  assert.deepEqual(words(report), ['企鹅群', '加微信', '最佳', '柠檬'])
  assert.equal(report.hits[1].category, '站外导流')
  report = await inspect({ platform: 'xiaohongshu', ...options })
  assert.deepEqual(words(report), ['戳我', '加微信', '最佳', '柠檬'])
  assert.equal(report.hits[1].category, '引流导流')
  for (const platform of ['taobao', 'jd']) {
    report = await inspect({ platform, ...options })
    assert.equal(report.platform, platform)
    assert.equal(report.supported, true)
    assert.match(report.scope, /场景规则/)
    assert.deepEqual(words(report), ['加微信', '最佳', '柠檬'])
    assert.equal(report.hits[2].category, '自定义')
  }
})

test('不同检查之间不遗留自定义词，空文本不伪造命中', async () => {
  const report = await inspect({
    platform: 'jd',
    sources: [draft('柠檬'), { key: 'ocr', label: '海报', text: '' }],
  })
  assert.deepEqual(report.hits, [])
  assert.equal(report.supported, true)
  assert.doesNotMatch(report.scope, /通过|自定义/)
  await assert.rejects(inspect({ platform: 'other', sources: [] }), /平台/)
  await assert.rejects(inspect({ platform: 'jd', sources: [draft('1'), draft('2')] }), /独立标识/)
  await assert.rejects(inspect({ platform: 'jd', sources: [], customWords: '消息' }), /自定义/)
})

test('找不到本地检测器时明确失败，不得把未检查误报为零命中', () => {
  const url = new URL('../content/index.mjs', import.meta.url).href
  const script =
    'import { inspect } from ' +
    JSON.stringify(url) +
    ';try { await inspect({platform:"jd", sources:[]}) } catch (e) { console.log(e.message) }'
  const output = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    env: { ...process.env, STUDIO_PYTHON: '/missing/studio/python3' },
    encoding: 'utf8',
  })
  assert.match(output, /Python/)
})

test('营销草稿按平台和版本变化，保留商品信息，不借用样例属性', () => {
  for (const platform of ['douyin', 'xiaohongshu', 'taobao', 'jd']) {
    const drafts = [0, 1, 2].map((variant) => compose({ product, platform, variant }))
    assert.equal(new Set(drafts).size, 3)
    for (const text of drafts) {
      for (const field of Object.values(product)) assert.ok(text.includes(field))
      assert.doesNotMatch(text, /第一|最低|销量|限时|最佳/)
    }
  }
  const minimal = compose({ product: { name: '保温杯' }, platform: 'jd' })
  assert.equal(minimal, '保温杯')
})

test('分镜按自然停顿拆分，保留全部原文、合成表情和空镜', () => {
  assert.deepEqual(splitCaptions('举起杯子。轻轻碰杯。', 2), ['举起杯子。', '轻轻碰杯。'])
  assert.deepEqual(splitCaptions('🍊', 3), ['🍊', '', ''])
  assert.deepEqual(splitCaptions('', 3), ['', '', ''])
  const lines = splitCaptions('👩🏽‍🏭'.repeat(12), 3)
  assert.ok(lines.every((line) => line === '👩🏽‍🏭'.repeat(4)))
  const closeToLimit = '食'.repeat(93) + '👩‍🎓' + '果'.repeat(46)
  const packed = splitCaptions(closeToLimit, 3)
  assert.deepEqual(
    packed.map((s) => [...s].length),
    [48, 48, 46]
  )
  assert.equal(packed.join(''), closeToLimit)
  assert.ok(splitCaptions('鲜果汁 330 mL 小瓶装', 3).some((line) => line.includes('330 mL')))
  assert.throws(() => splitCaptions('a', 0), /1 到 9/)
  assert.throws(() => splitCaptions('a', 10), /1 到 9/)
  for (let count = 1; count <= 9; count++) {
    for (const n of [1, 15, 33, 46, 47, 48, 49, 58]) {
      const text = '🍊鲜橙。MORI，细密气泡！\n'.repeat(50).slice(0, count * n)
      const parts = splitCaptions(text, count)
      assert.equal(parts.length, count)
      assert.equal(parts.join(''), text)
      if ([...text].length <= 48 * count) assert.ok(parts.every((s) => [...s].length <= 48))
    }
  }
})

test('图片提示词保留商品信息和画幅，区分场景，未知场景拒绝提交', () => {
  const req = { product, ratio: '9:16', platform: 'xiaohongshu' }
  const prompts = ['orange', 'white', 'garden', 'beach'].map((scene) => promptFor({ ...req, scene }))
  assert.equal(new Set(prompts).size, 4)
  for (const text of prompts) {
    assert.match(text, /小红书/)
    assert.match(text, /9:16/)
    assert.ok(text.includes(product.name))
    assert.ok(text.includes(product.spec))
    assert.ok(text.includes(product.facts))
  }
  assert.throws(() => promptFor({ ...req, scene: 'unknown' }), /场景/)
})

test('词库例外、字母边界与自定义词各自生效，词语表格式完整', async () => {
  const check = async (text, platform = 'douyin', customWords = []) =>
    words(await inspect({ platform, sources: [draft(text)], customWords, product: { category: '普通' } }))
  assert.deepEqual(await check('最近降温，最外层可以多涂，最多可用三周'), [])
  assert.deepEqual(await check('加VIP会员，加v了解'), ['加v'])
  assert.deepEqual(await check('请勿私下转账'), [])
  assert.deepEqual(await check('私下转账'), ['私下转账'])
  // An exception or a longer dictionary word never hides the editor's own word.
  assert.deepEqual(await check('最近降温', 'douyin', ['最近']), ['最近'])
  assert.deepEqual(await check('最先进水平', 'douyin', ['先进']), ['最先进水平'])
  for (const name of ['common', 'douyin', 'xiaohongshu']) {
    const data = JSON.parse(await readFile(new URL(`../content/words/${name}.json`, import.meta.url)))
    const all = Object.values(data.categories).flat()
    assert.ok(data.name && data.version && data.platforms.length)
    assert.equal(new Set(all).size, all.length)
    assert.ok(all.every((x) => x === x.trim() && x))
  }
})

test('界面引用的图标都已绘制', async () => {
  const folder = new URL('../web/', import.meta.url)
  const read = (name) => readFile(new URL(name, folder), 'utf8')
  const icons = new Function((await read('icons.js')) + ';return icons')()
  const files = (await readdir(folder)).filter((f) => f.endsWith('.js') && f !== 'icons.js')
  const source = (await Promise.all(files.map(read))).join('\n')
  const literal = [...source.matchAll(/\bicon\(\s*'(\w+)'/g)].map((m) => m[1])
  assert.ok(literal.length > 20)
  for (const name of literal) assert.ok(Object.hasOwn(icons, name), name)
  for (const [name, body] of Object.entries(icons)) assert.match(body, /^<(path|circle|rect) /, name)
})
