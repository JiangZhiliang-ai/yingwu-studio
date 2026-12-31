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

const original = view.rev
await tap('jobs')
await tap('desk:models')
$('[data-engine="voice"]').value = 'say'
await tap('desk:saveModels')
check(view.doc.voice === 'say' && !view.video, '声音设置变更使旧成片失效')
await tap('jobs')
await tap('desk:versions')
await tap('desk:compare:' + original)
check($('.deskCompare').innerText.includes('MORI'), '版本对比')
await tap('desk:restore:' + original + ':' + view.rev)
check(view.rev > original + 1 && view.models.selected.voice === 'none' && view.video, '恢复新版本')
await tap('jobs')
await tap('desk:usage')
await tap('desk:rates')
$('[data-rate="agnes.shot"]').value = '0.12'
await tap('desk:saveRates')
check(view.models.rates['agnes.shot'] === 0.12, '单价保存')
await tap('dismiss')
await tap('go:cut')
await tap('cut:camera:pan')
check(view.doc.shots[ui.index].camera === 'pan', '横移设置')
const oldCaption = view.doc.shots[ui.index].caption
type('caption', '临时字幕')
await tap('cut:undo')
check(
  view.doc.shots[ui.index].caption === oldCaption && view.doc.shots[ui.index].camera === 'pan',
  '输入后立即撤销只恢复字幕'
)
await tap('desk:narration')
type('narration', '鲜橙气泡')
await tap('go:video')
await tap('go:cut')
check(view.doc.shots[ui.index].narration === '鲜橙气泡', '独立配音稿保存')
await tap('desk:narration')
await tap('desk:refreshShot')
for (let i = 0; i < 250 && view.jobs.some(activeJob); i++) {
  await delay(240)
  await serial
}
check(view.video?.cache.hits === 2, '仅重做一个镜头')
await tap('go:product')
const realRpc = window.rpc
window.rpc = (m, p) =>
  m === 'native.pick'
    ? Promise.resolve(decodeURIComponent(new URL('../assets/beach.png', location.href).pathname))
    : realRpc(m, p)
await tap('desk:asset')
window.rpc = realRpc
check(view.assets.length === 2 && view.doc.assetId === view.assets.at(-1).id, '切换到新素材')
const pick = $('#assetChoice')
pick.value = view.assets[0].id
pick.dispatchEvent(new Event('change', { bubbles: true }))
await serial
check(view.doc.assetId === view.assets[0].id, '切回首张')
return { results }
