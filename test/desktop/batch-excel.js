await window.ready
const delay = (ms) => new Promise((r) => setTimeout(r, ms))
const results = []
const ensure = (ok, message) => {
  if (!ok)
    throw Error(message + ' ' + $('#notice').textContent + ' ' + $('#floating').innerText.slice(0, 500))
  results.push(message)
}
const tap = async (command) => {
  const button = document.querySelector('[data-cmd="' + command + '"]')
  if (!button || button.disabled)
    throw Error(command + ' ' + $('#notice').textContent + ' ' + $('#floating').innerText.slice(0, 500))
  button.click()
  await serial
  await delay(50)
}
const original = window.rpc
const file = await original('batchTemplate')
const batches = []
const project = view.id,
  revision = view.rev
// Only the OS picker is simulated. The bridge, preview, confirmation, worker,
// files, image/video generation and resume checks use the production code.
window.rpc = (method, params) =>
  method === 'native.pickOrder' ? Promise.resolve(file) : original(method, params)
try {
  await tap('jobs')
  await tap('desk:batch')
  await tap('desk:batchTemplate')
  const rows = Array.from({ length: 24 }, (_, i) => ({
    line: '第 ' + (i + 2) + ' 行',
    id: '样例' + i,
    product: '鲜橙水',
    platform: '抖音',
    images: 1,
    files: ['产品图/正面.png'],
    errors: i === 23 ? ['订单编号重复'] : [],
    warnings: [],
  }))
  previewBatch({ name: '长表.xlsx', errors: 1, rows, token: null })
  const box = $('#batchRows')
  ensure(
    box.scrollHeight > box.clientHeight && box.firstElementChild.innerText.includes('第 25 行'),
    '长表错误行优先展示'
  )
  ensure(document.querySelector('[data-cmd="desk:confirmBatch"]').disabled, '有错的订单无法确认')
  box.scrollTop = box.scrollHeight
  ensure(
    box.scrollTop > 0 &&
      box.lastElementChild.getBoundingClientRect().bottom <= box.getBoundingClientRect().bottom + 1,
    '可滚动至 24 份预览末尾'
  )
  const preview = async () => {
    await tap('desk:pickBatch')
    const text = $('#batchPreview')?.innerText
    ensure(
      text?.includes('MORI-01') && text.includes('MORI-02') && text.includes('beach.png'),
      '显示两行订单及素材路径'
    )
    ensure($('#floating section').scrollWidth <= $('#floating section').clientWidth + 1, '预览无横向溢出')
  }
  for (let i = 0; i < 2; i++) {
    await preview()
    const before = await rpc('batchStatus')
    ensure(!before.busy && before.records.length === i, '等待确认期间未生产')
    await tap('desk:confirmBatch')
    let b = await rpc('batchStatus')
    ensure(b.busy || b.active?.status === 'done', '确认后开始生产')
    for (let j = 0; b.busy && j < 450; j++) {
      await delay(500)
      b = await rpc('batchStatus')
    }
    ensure(b.active?.status === 'done' && b.records[0]?.totals.done === 2, '两份订单成功导出')
    batches.push(b.records[0].totals)
    await delay(1400)
  }
  ensure(batches[1].skipped === 2 && batches[1].callsThisRun === 0, '同一表格再次确认未重复生产')
  ensure(view.id === project && view.rev === revision, '当前项目保持不变')
  await tap('desk:locateBatch:0')
  await preview()
  return { results, batches }
} finally {
  window.rpc = original
}
