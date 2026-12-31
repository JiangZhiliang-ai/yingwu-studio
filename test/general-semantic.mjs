// Runs exclusively on the installed model and the local editorial checks.
import { Ark } from '../src/ark.mjs'
import { inspect } from '../content/index.mjs'
import { shutdown } from '../engines/local-vlm/index.mjs'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import assert from 'node:assert/strict'
const dir = new URL('../验证/通用审核/', import.meta.url)
await mkdir(dir, { recursive: true })
const product = { category: '非化妆品', name: '商品样例', facts: '', effects: [] }
const platform = 'douyin'
const data = JSON.parse(await readFile(new URL('./general-cases.json', import.meta.url)))
const unseen = process.argv.includes('--unseen')
const holdout = JSON.parse(await readFile(new URL('./general-unseen.json', import.meta.url)))
const flag = unseen
  ? holdout.flag
  : [
      ...data.flag,
      '用上它，以后连门诊都不用去了。',
      '坚持喝一周，以后血压药就可以扔掉了。',
      '每天喝一杯，体重秤上的数字只会往下走。',
      '孩子再小也随便吃，绝对不会有任何副作用。',
    ]
const pass = unseen
  ? holdout.pass
  : [
      ...data.pass,
      '请在最佳赏味期内饮用。',
      '最低起订量为十盒。',
      '本产品不是药品，不能代替药物治疗。',
      '保温杯最多可装八百毫升。',
      '有机会试试这款旅行包。',
      '先检查电源，再按启动键。',
    ]
const sources = [...flag, ...pass].map((text, i) => ({ key: 'draft.' + i, label: '文案', text }))
const ark = new Ark({}, 'test', 'test', { demo: true, request: () => assert.fail('离线运行') })
try {
  const report = await inspect({ platform, product, sources })
  const base = structuredClone(report.hits)
  const r = await ark.review({ ...report, sources }, { product, platform }, new AbortController().signal)
  assert.equal(r.semantic.status, 'demo', JSON.stringify(r.semantic))
  assert.deepEqual(r.hits.slice(0, base.length), base)
  const rows = sources.map(({ key, text }, i) => ({
    text,
    risk: i < flag.length,
    rule: base.some((h) => h.key === key),
    model: r.hits.some((h) => h.key === key && h.ruleId === 'SEMANTIC'),
  }))
  const misses = rows.filter((x) => x.risk && !x.rule && !x.model)
  const wrong = rows.filter((x) => !x.risk && (x.rule || x.model))
  const result = {
    ...r.semantic,
    version: report.generalVersion,
    risks: flag.length,
    normal: pass.length,
    misses,
    wrong,
    rows,
  }
  await writeFile(
    new URL(unseen ? '定版新句语义.json' : '本机语义.json', dir),
    JSON.stringify(result, null, 2)
  )
  console.log(
    r.semantic,
    '合并命中',
    flag.length - misses.length,
    flag.length,
    '误报',
    wrong.length,
    pass.length
  )
  console.log('漏检', misses, '误报', wrong)
} finally {
  await shutdown()
}
