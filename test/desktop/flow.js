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

check($('#rail').querySelectorAll('[data-cmd^="go:"]').length === 8, '8 tabs')
await tap('go:check')
await tap('review:edit:0')
const draft = field('draft')
check(
  ui.route === 'copy' && draft.value.slice(draft.selectionStart, draft.selectionEnd) === '最佳',
  '定位最佳'
)
await tap('go:check')
await tap('fix:0')
check(!view.doc.draft.includes('最佳') && !view.report, '修订使旧报告失效')
await run('check')
check(view.report?.hits?.length === 0, '复检无命中')
await tap('go:out')
await run('export')
check(!!view.pack && !view.pack.missing, '打包')
await tap('go:map')
await tap('map:plus')
await tap('map:minus')
await tap('shot:1')
check(ui.route === 'cut' && ui.index === 1, '画布定位镜头')
const other = view.images.find((a) => a.id !== view.doc.shots[ui.index].imageId).id
await tap('cut:trial:' + other)
if (!$('.ct-slider')) await tap('cut:diff')
check(!!$('.ct-slider'), '对照试看')
await tap('cut:insert')
check(view.doc.shots.length === 4, '插入')
await tap('cut:undo')
check(view.doc.shots.length === 3 && !!view.video, '撤销并恢复成片')
await tap('go:video')
check($('#startMovie img').naturalWidth > 0, '成片首帧')
$('#startMovie').click()
await delay(1100)
let video = $('.videoPlayer')
let playback = [video.videoWidth, video.currentTime, video.hidden, video.error?.message || '']
check(playback[0] === 720 && playback[1] > 0 && !playback[2] && !playback[3], '成片实际播放')
video.pause()
await tap('go:image')
await tap('diff')
check(!!$('#splitImage'), '原图对照')
return { results, playback, pack: view.pack?.path }
