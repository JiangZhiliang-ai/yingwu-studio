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

const sample = view.projects.find((p) => p.name.includes('鲜橙'))
await command('project:' + sample.id)
await tap('go:map')
const initial = view.rev,
  id = view.doc.selected
const second = view.images.find((i) => i.id !== id).id
await tap('mapTry:' + second)
check($('#mapSplit') && view.rev === initial, '试看，不覆盖')
$('#mapSplit').value = '58'
$('#mapSplit').dispatchEvent(new Event('input', { bubbles: true }))
check(ui.mapDivider === 58, '滑动')
await tap('tryInCut:' + second)
check(ui.route === 'cut' && $('.ct-slider') && view.rev === initial, '画布进入剪辑对照')
await tap('cut:cancel')
await tap('go:map')
await tap('mapTry:' + second)
await tap('select:' + second)
check(
  view.doc.selected === second && view.video && view.doc.shots[0].imageId === id,
  '更新主图，保留素材绑定'
)
await tap('select:' + id)
await tap('mapTry:' + second)
await Promise.allSettled([...document.images].map((x) => x.decode()))
return { results }
