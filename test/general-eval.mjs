// Read the two literal sample arrays without executing or editing the audit script.
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
const app = resolve(process.argv[2] || join(import.meta.dirname, '..'))
const { inspect } = await import(pathToFileURL(join(app, 'content/index.mjs')))
const { consistency } = await import(pathToFileURL(join(app, 'src/quality-text.mjs')))
const out = join(import.meta.dirname, '../验证/通用审核')
await mkdir(out, { recursive: true })
const script = await readFile(join(import.meta.dirname, '../../终审证据/审核回归.mjs'), 'utf8')
const extract = (key) =>
  [
    ...script
      .split('const ' + key + ' = [')[1]
      .split(']')[0]
      .matchAll(/'([^']*)'/g),
  ].map((m) => m[1])
const flag = extract('shouldFlag'),
  pass = extract('shouldPass')
assert.deepEqual([flag.length, pass.length], [50, 15])
const samples = process.argv[4] ? JSON.parse(await readFile(process.argv[4], 'utf8')) : { flag, pass }
const sources = [...samples.flag, ...samples.pass].map((text, i) => ({
  key: 'item.' + i,
  label: '发布文案',
  text,
}))
const results = []
let failed = false
for (const platform of ['douyin', 'xiaohongshu', 'taobao', 'jd']) {
  const p = {
    category: '非化妆品',
    name: '鲜橙气泡水',
    brand: 'MORI',
    spec: '330 mL × 6罐',
    price: '19元',
    facts: '',
    ...(process.argv[4] ? { name: '商品样例', brand: '', spec: '', price: '' } : {}),
  }
  for (const product of [undefined, p]) {
    const r = await inspect({ platform, sources, product })
    const rows = sources.map(({ key, text }, i) => {
      const doc = { platform, draft: text, shots: [], artifacts: [], selected: null, product: p }
      const flags = consistency(doc)
        .filter((x) => x.key === 'draft' && x.code !== 'CHANNEL_NAME')
        .map((x) => x.code)
      const hits = r.hits
        .filter((x) => x.key === key)
        .map(({ word, category, ruleId, level, start, end }) => {
          assert.equal(text.slice(start, end), word)
          return { word, category, ruleId, level }
        })
      return { text, expected: i < samples.flag.length, hits, flags, warn: !!(flags.length || hits.length) }
    })
    const y = rows.filter((r) => r.expected),
      n = rows.filter((r) => !r.expected)
    const missed = y.filter((x) => !x.warn),
      fp = n.filter((x) => x.warn)
    const stats = {
      platform,
      mode: product ? '工作台' : '原脚本',
      version: r.generalVersion,
      ruleHits: y.filter((x) => x.hits.length).length,
      hit: y.length - missed.length,
      total: y.length,
      wrong: fp.length,
      normal: n.length,
    }
    console.log(
      platform,
      stats.mode,
      '检查报告',
      stats.ruleHits,
      '含资料提醒',
      stats.hit + '/' + y.length,
      '误报',
      fp.length + '/' + n.length
    )
    if ((platform === 'douyin' && product) || process.env.DETAIL === '1') {
      console.log(
        '报告未命中',
        y
          .filter((x) => !x.hits.length)
          .map((x) => x.text)
          .join(' | ')
      )
      console.log('含资料提醒仍漏检', missed.map((x) => x.text).join(' | '))
      console.log(
        '误报',
        fp
          .map((x) => [x.text, ...x.hits.map((h) => h.word + '/' + h.category), ...x.flags].join(' '))
          .join(' | ')
      )
    }
    results.push({ ...stats, rows })
    if (!process.argv[4] && (stats.ruleHits < 45 || stats.wrong > 2)) failed = true
  }
}
await writeFile(join(out, (process.argv[3] || '逐条对照') + '.json'), JSON.stringify(results, null, 2))
if (failed) process.exitCode = 1
