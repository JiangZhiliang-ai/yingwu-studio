await window.ready
if (!window.__QA || !view.doc.sample) throw Error('请使用独立测试库')
const results = []
function expect(ok, why) {
  if (!ok) throw Error(why + ' / ' + $('#notice').innerText + ' / ' + results.join('、'))
  results.push(why)
}
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const fire = (el, name) => el.dispatchEvent(new Event(name, { bubbles: true }))
const edit = (field, value) => {
  const el = $('[data-field="' + field + '"]')
  el.value = value
  fire(el, 'input')
}
const run = async (kind) => {
  await command('run:' + kind)
  const id = view.jobId
  for (let i = 0; i < 500 && view.jobs.some(activeJob); i++) {
    await wait(100)
    await serial
  }
  expect(
    view.jobs.some((j) => j.id === id && j.status === 'done'),
    kind + ' 成功'
  )
}

const original = window.rpc
try {
  window.rpc = async (m, p) =>
    m === 'native.pick'
      ? decodeURIComponent(new URL('../assets/mori.png', location.href).pathname)
      : original(m, p)
  await command('import')
} finally {
  window.rpc = original
}
expect(!view.doc.sample && !view.team, '独立个人项目')
await mutation('change', {
  patch: {
    product: {
      name: '保湿面霜',
      category: '普通',
      registration: '测试资料',
      evidence: '测试资料',
      spec: '50克',
      facts: '保湿、舒缓',
      effects: ['保湿', '舒缓'],
    },
    platform: 'douyin',
    unreleased: true,
  },
})
await command('go:copy')
const text = '用完这一罐，做光子嫩肤的钱都省了。'
edit('draft', text)
await command('go:check')
expect(document.body.innerText.includes('本机模型结合上下文复核'), '检查前提示本机复核')
await run('check')
expect(
  view.report.semantic.status === 'local' &&
    view.report.semantic.added === 1 &&
    view.report.hits.length === 1,
  '仅模型发现一处隐含效果承诺'
)
expect(view.report.hits[0].source === '本机语义复核' && view.wordReview.pending === 1, '单独标记来源')
await command('go:out')
expect(!$('[data-cmd="run:export"]'), '未处理无法导出')
await command('go:check')
await command('review:edit:0')
const draft = $('#draft')
expect(draft.value.slice(draft.selectionStart, draft.selectionEnd) === text, '定位到实际原文')
edit('draft', '早晚取适量面霜，轻轻涂开。')
await command('go:check')
expect(!view.report, '改稿后旧报告失效')
await run('check')
expect(view.report.result === '放行' && view.report.semantic.status === 'local', '正常句通过本机复核')
await command('go:out')
await run('export')
expect(view.pack.files.includes('用词检查.txt'), '导出成功')
await command('go:copy')
edit('draft', '以前脸一痒就得找药膏，现在有这瓶面霜就够了。')
await command('go:check')
await run('check')
expect(
  view.report.semantic.added > 0 && document.body.innerText.includes('本机语义复核完成'),
  '界面显示复核状态与新增数量'
)
expect($('.rvissue').scrollWidth <= $('.rvissue').clientWidth + 1, '建议栏无横向溢出')
$('#notice').hidden = true
return {
  results,
  semantic: view.report.semantic,
  hits: view.report.hits.map((h) => ({ word: h.word, source: h.source, rule: h.ruleId })),
}
