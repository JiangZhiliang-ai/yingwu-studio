await window.ready
const q = (s) => document.querySelector(s),
  wait = (ms) => new Promise((r) => setTimeout(r, ms))
const check = (pass, msg) => {
  if (!pass)
    throw new Error(msg + '  ' + q('#notice').textContent + '  ' + document.body.innerText.slice(-100))
}
const btn = (code) => q('[data-cmd="' + code + '"]')
const tap = async (code) => {
  const el = btn(code)
  check(el && !el.disabled, 'Missing ' + code)
  el.click()
  await serial
  check(document.body.scrollWidth <= innerWidth && q('#top').scrollWidth <= innerWidth, 'overflow ' + code)
}
const edit = (key, value) => {
  const el = q('[data-field="' + key + '"]')
  check(el, 'field ' + key)
  el.focus()
  el.value = value
  el.dispatchEvent(new Event('input', { bubbles: true }))
}
const settle = async (kind) => {
  for (let i = 0; i < 1500; i++) {
    await wait(100)
    if (!view.jobs.some(activeJob)) {
      check(
        view.jobs[0].kind === kind && view.jobs[0].status === 'done',
        'job ' + kind + ' ' + JSON.stringify(view.jobs[0])
      )
      return
    }
  }
  throw new Error('timeout ' + kind)
}
const run = async (kind) => {
  await tap('run:' + kind)
  await settle(kind)
}
const results = {}
await tap('go:product')
await run('ocr')
check(view.doc.ocr.length > 2, 'ocr')
await run('cutout')
check(view.cut && !view.cut.missing, 'cut')
results.ocr = view.doc.ocr
await tap('go:image')
await tap('genImage:local')
await tap('set:scene:beach')
await tap('set:styleRatio:3:4')
edit('style.title', '鲜橙入夏')
edit('style.subtitle', '开罐，遇见夏天')
await run('image')
check(view.selected.style.title === '鲜橙入夏' && view.selected.height === 1440, 'new image')
await tap('append')
check(view.doc.shots.length === 4, 'append')
await tap('cut:left')
await tap('cut:duration:-1')
await tap('cut:pick:0')
await tap('cut:trial:' + view.selected.id)
await tap('cut:apply')
await tap('cut:pick:2')
await tap('cut:remove')
await tap('go:copy')
edit('draft', '气泡绽放。把夏天装进罐里。夏日午后的最佳搭档。')
await tap('split')
check(view.doc.shots.map((s) => s.caption).join('') === view.doc.draft, 'split')
await tap('go:check')
await run('check')
const index = view.report.hits.findIndex((h) => h.key === 'draft' && h.word === '最佳')
check(index >= 0 && btn('fix:' + index), 'hit')
await tap('fix:' + index)
check(!view.report && !view.doc.draft.includes('最佳'), 'fix stale')
await tap('go:copy')
await tap('split')
check(
  view.doc.shots.every((s) => !s.caption.includes('最佳')),
  'resplit'
)
await tap('go:video')
await tap('run:video')
const cancel = document.querySelector('button.cancel')
check(cancel, 'cancel')
await tap(cancel.dataset.cmd)
for (let n = 0; n < 100 && view.jobs.some(activeJob); n++) await wait(100)
check(view.jobs[0].status === 'cancelled', 'cancelled')
results.cancel = view.jobs[0].status
await tap('jobs')
await tap('retry:' + view.jobs[0].id)
await tap('jobs')
await settle('video')
check(view.video && !view.video.missing, 'mp4')
q('#startMovie').click()
for (let i = 0; i < 90 && !q('video')?.videoWidth; i++) await wait(100)
check(q('video')?.videoWidth === 720, 'video playback')
results.duration = q('video').duration
await tap('go:check')
await run('check')
check(!view.report.hits.length, 'should have no terms ' + JSON.stringify(view.report.hits))
await tap('go:out')
await run('export')
check(view.pack.files.includes('静音短片.mp4'), 'pack')
results.pack = view.pack.path
results.files = view.pack.files
results.id = view.id
results.rev = view.rev
check(await window.studioBeforeClose(), 'close')
q('#notice').hidden = true
return results
