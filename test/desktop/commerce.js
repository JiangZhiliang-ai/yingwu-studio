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

const landing = []
for (const [id, rule, term] of [
  ['taobao', 'TB-12', '跨店满减'],
  ['jd', 'JD-12', '211限时达'],
]) {
  await tap('go:copy')
  await tap('platform:' + id)
  type('draft', '🍊 MORI 鲜橙气泡水，' + term + '，便携罐装。')
  await tap('go:check')
  check(!view.report && !view.pack, '切换平台后旧报告和旧包失效')
  await run('check')
  const report = view.report
  const n = report.hits.findIndex((x) => x.ruleId === rule)
  check(
    n >= 0 && report.hits[n].word === term && report.hits[n].advice && report.hits[n].suggestion === null,
    rule + ' 有核对建议，无自动替换'
  )
  if (btn('review:hit:' + n)) await tap('review:hit:' + n)
  check(
    $('.rvscope').innerText.includes(report.ruleVersion) && $('.rvissue').innerText.includes(rule),
    '界面显示规则及版本'
  )
  await tap('review:edit:' + n)
  const text = field('draft')
  check(text.value.slice(text.selectionStart, text.selectionEnd) === term, '原文准确定位')
  await tap('go:check')
  for(const [i] of report.hits.entries()){
    if(btn('review:hit:'+i)) await tap('review:hit:'+i)
    await tap('review:word:'+i+':'+view.reportId)
    $('#wordReason').value='活动条件核对测试'
    await tap('review:saveWord:'+i+':'+view.reportId)
  }
  await tap('go:out')
  await run('export')
  check(view.pack.files.includes('用词检查.txt'), '导出检查依据')
  landing.push({ id, version: report.ruleVersion, term, rule })
}
await tap('go:check')
check($('.rvissue').scrollWidth <= $('.rvissue').clientWidth + 1, '建议栏无溢出')
return { results, landing }
