// Requires a private QA library with one modified Excel delivery.
await window.ready
if (!window.__QA || !view.doc.sample) throw Error('请使用独立验收库')
const original = window.rpc
const file = await original('batchTemplate')
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const exists = (c) => document.querySelector('[data-cmd="' + c + '"]')
const tap = async (c) => {
  const b = exists(c)
  if (!b || b.disabled) throw Error('按钮不可用 ' + c + ' ' + $('#notice').innerText)
  b.click()
  await serial
  await delay(100)
}
const idle = async () => {
  for (let i = 0; i < 400; i++) {
    const state = await original('batchStatus')
    if (!state.busy) {
      await delay(1500)
      await serial
      return state.records[0]
    }
    await delay(300)
  }
  throw Error('等待批量超时')
}
window.rpc = (method, p) => (method === 'native.pickOrder' ? Promise.resolve(file) : original(method, p))
const old = window.confirm
let question = ''
try {
  await tap('desk:batch')
  await tap('desk:pickBatch')
  await tap('desk:confirmBatch')
  const row = await idle()
  const redo = document.querySelector('[data-cmd^="desk:redoBatch:"]')
  if (!row.entries[0].redoId || !redo || redo.innerText !== '重做该行')
    throw Error('缺少重做入口 ' + $('#floating').innerText)
  const command = redo.dataset.cmd
  window.confirm = (m) => {
    question = m
    return false
  }
  await tap(command)
  if (!question.includes('保留') || (await original('batchStatus')).busy) throw Error('取消重做失败')
  window.confirm = () => true
  await tap(command)
  const result = await idle()
  if (
    result.totals.done !== 2 ||
    result.totals.skipped !== 1 ||
    result.totals.callsThisRun < 1 ||
    exists(command)
  )
    throw Error(JSON.stringify(result.totals) + ' ' + $('#notice').innerText)
  return {
    question,
    confirmation: '先取消，再确认重做',
    done: result.totals.done,
    skipped: result.totals.skipped,
    localOperations: result.totals.callsThisRun,
  }
} finally {
  window.confirm = old
  window.rpc = original
}
