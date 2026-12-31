await window.ready
if (view.dirtyStyle) await command('resetStyle')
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

check(
  view.doc.product.name === '橙子气泡水 · 试用' && view.doc.platform === 'xiaohongshu',
  '重启保留项目和平台'
)
check(view.doc.shots[0].caption === '开罐，一口鲜橙。', '字幕持久化')
check(
  view.report && view.video && !view.video.missing && view.pack && !view.pack.missing,
  '视频报告与导出完整'
)
await tap('go:video')
$('#startMovie').click()
await delay(900)
check($('.videoPlayer').currentTime > 0 && $('.videoPlayer').videoWidth === 720, '动态成片可播放')
await tap('go:image')
await tap('genImage:local')
await tap('set:styleRatio:16:9')
type('style.title', '鲜橙入夏')
await run('image')
check(view.selected.width === 1920 && view.selected.height === 1080, '横屏合成')
return { results }
