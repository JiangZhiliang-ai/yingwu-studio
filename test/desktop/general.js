await window.ready
let results = []
const delay = (ms) => new Promise((r) => setTimeout(r, ms))
const check = (bool, message) => {
  if (!bool)
    throw Error(
      message + ' / ' + document.getElementById('notice').innerText + ' / ' + JSON.stringify(results)
    )
  results.push(message)
}
const btn = (x) => document.querySelector('[data-cmd="' + x + '"]')
const tap = async (c) => {
  const b = btn(c)
  if (!b || b.disabled)
    throw Error(
      'no enabled button ' +
        c +
        ' ' +
        ui.route +
        ' ' +
        $('#notice').textContent +
        ' ' +
        JSON.stringify(results)
    )
  b.click()
  await serial
  await delay(30)
}
const field = (k) => document.querySelector('[data-field="' + k + '"]')
const type = (k, s) => {
  let el = field(k)
  if (!el) throw Error('no ' + k)
  el.value = s
  el.dispatchEvent(new Event('input', { bubbles: true }))
}
const run = async (kind) => {
  const prior = view.jobs.map((j) => j.id)
  await tap('run:' + kind)
  for (let i = 0; i < 700 && view.jobs.some(activeJob); i++) {
    await delay(250)
    await serial
  }
  const j = view.jobs.find((j) => j.kind === kind && !prior.includes(j.id))
  check(j?.status === 'done', kind + ' ' + (j?.message || 'job'))
}

if (!window.__QA || !view.doc.sample) throw Error('请使用隔离测试库')
check(view.doc.product.category === '非化妆品', '使用非化妆品工作台')
const copy = async (draft) => {
  await tap('go:copy')
  type('draft', draft)
  await tap('go:check')
  check(!view.report && !view.pack, '改稿后旧报告和旧包失效')
  await run('check')
}
const risk = '🍊 MORI 鲜橙气泡水，请在最佳赏味期内饮用。喝了可以增强免疫力，销量ＮＯ.１。'
await copy(risk)
const { generalVersion: version, hits } = view.report
check(
  version && $('.rvscope').innerText.includes(version) && !view.report.cosmeticsVersion,
  '显示通用商品规则版本'
)
check(
  view.wordReview.pending >= 2 && !hits.some((h) => h.word.includes('最佳')),
  '不误伤赏味期，功效和销量待处理'
)
await tap('go:out')
check(!btn('run:export') || btn('run:export').disabled, '未处理不能导出')
await tap('go:check')
const n = hits.findIndex((h) => h.key === 'draft' && h.word.includes('免疫力'))
if (btn('review:hit:' + n)) await tap('review:hit:' + n)
await tap('review:edit:' + n)
const draft = field('draft')
check(
  n >= 0 && draft.value.slice(draft.selectionStart, draft.selectionEnd) === hits[n].word,
  '表情后定位原文'
)
type('draft', 'MORI 鲜橙气泡水，第一次打开请拉起拉环，在最佳赏味期内饮用。')
await tap('go:check')
check(!view.report && !view.pack, '编辑后须重审')
await run('check')
check(!view.wordReview.pending && view.report.result === '放行', '正常说明放行')
await tap('go:out')
await run('export')
const pack = view.pack.path
check(view.pack.files.includes('用词检查.txt'), '导出正常文案和依据')
await copy(risk.replace('喝了可以', '每天喝它可以'))
check($('.rvissue').scrollWidth <= $('.rvissue').clientWidth + 1, '提示栏无溢出')
$('#notice').hidden = true
return { results, version, pack, hits: hits.map(({ word, category, level }) => ({ word, category, level })) }
