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

await tap('jobs')
await tap('desk:batch')
let batches = []
for (let i = 0; i < 2; i++) {
  await tap('desk:demoBatch')
  if (!i) {
    await tap('dismiss')
    check(ui.batchActive && $('.jobBtn').textContent.includes('1'), '关闭面板后批量仍可见')
  }
  let info = await rpc('batchStatus')
  check(info.busy || info.active?.status === 'done', '启动批量生产')
  for (let j = 0; info.busy && j < 500; j++) {
    await delay(500)
    info = await rpc('batchStatus')
  }
  check(info.active?.status === 'done' && info.records[0]?.totals?.done === 3, '三份作品')
  batches.push(info.records[0].totals)
  await delay(1600)
  if (!i) {
    await tap('jobs')
    await tap('desk:batch')
  }
}
check(batches[1].skipped === 3 && batches[1].callsThisRun === 0, '再次运行未重复调用')
await tap('desk:locateBatch:0')
return { results, batches }
