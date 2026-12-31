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
const a = view.id
await command('go:cut')
const caption0 = view.doc.shots[0].caption
edit('caption', '甲镜头的字幕')
ui.index = 1
await flush()
expect(
  view.doc.shots[0].caption === '甲镜头的字幕' && view.doc.shots[1].caption !== '甲镜头的字幕',
  '待保存字幕绑定原镜头'
)
await command('go:copy')
const el = $('#draft'),
  old = view.doc.draft
fire(el, 'compositionstart')
el.value = 'shui'
fire(el, 'input')
await wait(490)
await serial
expect((await rpc('get', { id: a })).doc.draft === old, '拼音组词中不保存')
try {
  await command('import')
} catch (e) {
  expect(e.message.includes('选词'), '未结束组词拦住切换')
}
el.value = '水润的质地'
fire(el, 'compositionend')
const real = window.rpc
let started
const begin = new Promise((resolve) => (started = resolve))
window.rpc = async (m, p) => {
  if (m === 'native.pick') return decodeURIComponent(new URL('../assets/mori.png', location.href).pathname)
  if (m === 'create') {
    started()
    await wait(680)
  }
  return real(m, p)
}
$('[data-cmd="import"]').click()
await begin
expect($('#main').inert && $('#top').inert && $('#rail').inert, '慢导入锁定编辑区')
fire(el, 'compositionstart')
el.value = '不能串写'
fire(el, 'input')
fire(el, 'compositionend')
await serial
window.rpc = real
const b = view.id
expect(
  a !== b && !view.doc.draft && (await real('get', { id: a })).doc.draft === '水润的质地',
  '导入期间两件商品互不串写'
)
edit('product.name', '')
$('#projects').value = a
fire($('#projects'), 'change')
await serial
expect(
  $('#projects').value === b &&
    view.id === b &&
    $('.matRef.chosen').dataset.cmd === 'project:' + b &&
    document.activeElement.dataset.field === 'product.name' &&
    !$('#main').inert,
  '保存失败回滚并聚焦'
)
edit('product.name', '保湿面霜')
await command('erase')
expect(!!$('#maskEdit') && $('#maskSave').disabled, '手动擦除工具打开')
const canvas = $('#maskEdit'),
  rect = canvas.getBoundingClientRect()
canvas.setPointerCapture = () => {}
const dot = () =>
  canvas.onpointerdown({
    button: 0,
    isPrimary: true,
    pointerId: 1,
    clientX: rect.left + rect.width * 0.515,
    clientY: rect.top + rect.height * 0.51,
  })
dot()
$('#maskUndo').click()
expect($('#maskSave').disabled, '撤销笔迹')
dot()
$('#maskSave').click()
await serial
expect(view.doc.cut?.startsWith('mask-') && view.doc.assets[0].cut === view.doc.cut, '保存新主体')
await command('go:copy')
edit('draft', '保湿面霜')
await command('go:check')
await run('check')
expect(
  view.report.result === '信息不足' && $('.manualReview').textContent.includes('未命中不代表合规'),
  '空备案不显示通过'
)
await command('go:product')
$('#cosCategory').value = '普通'
fire($('#cosCategory'), 'change')
await serial
edit('product.registration', '示例备案编号')
edit('product.evidence', '内部试用记录，非真实备案')
$('.cosEffects input[value="保湿"]').click()
$('.cosEffects input[value="舒缓"]').click()
await command('go:copy')
expect(view.doc.product.effects.length === 2 && view.doc.product.evidence, '备案资料和功效多选保存')
edit('draft', '药妆级保湿面霜')
await command('go:check')
await run('check')
expect(view.report.result === '拦截' && view.wordReview.pending === 1, '药妆命中拦截')
await command('go:out')
expect(!$('[data-cmd="run:export"]'), '未处理不能导出')
await command('go:check')
const rid = view.reportId
await command('review:word:0:' + rid)
$('#wordReason').value = '内部回归，记录测试理由'
await command('review:saveWord:0:' + rid)
expect(!view.wordReview.pending && view.wordReview.decisions[0]?.confirmedAt, '逐条确认及时间')
await command('go:out')
await run('export')
expect(view.pack.files.includes('用词确认记录.json'), '作品包保留确认记录')
await command('go:check')
await command('review:undoWord:0:' + rid)
expect(!view.pack && view.wordReview.pending === 1, '撤回使导出失效')
$('#notice').hidden = true
return results
