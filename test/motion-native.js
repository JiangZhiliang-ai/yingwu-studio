// Run in a fresh (or copied sample) --qa library. Never operates on the live catalog.
await window.ready
const checks = []
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const check = (ok, label) => {
  if (!ok) throw Error(label + ' ' + $('#notice').textContent)
  checks.push(label)
}
const tap = async (cmd) => {
  const b = $('[data-cmd="' + cmd + '"]')
  if (!b || b.disabled) throw Error('无法点击 ' + cmd + ' ' + $('#notice').textContent)
  b.click()
  await serial
  await wait(60)
}
const render = async (command) => {
  const before = view.jobs.map((j) => j.id)
  const start = Date.now()
  await tap(command)
  for (let i = 0; view.jobs.some(activeJob) && i < 1200; i++) {
    await wait(300)
    await serial
  }
  const result = view.jobs.find((j) => j.kind === 'video' && !before.includes(j.id))
  check(result?.status === 'done', '本机成片 ' + (result?.message || ''))
  return { duration: (Date.now() - start) / 1000, cache: view.video.cache, file: view.video.path }
}
check(view.doc.sample && view.doc.shots.length === 3, '三镜样例')
await tap('go:video')
await tap('videoMode:motion')
check(view.motionPlan?.prepare === 3, '三张静态图可补层')
const before = view.jobs.length
// WKWebView receives bridged dictionaries without a stable key order.
const contents = () =>
  JSON.stringify(view.doc.shots.map((s) => [s.imageId, s.seconds, s.caption, s.narration, s.seed, s.camera]))
const original = contents()
await tap('run:video')
check(document.querySelectorAll('.motionRow').length === 3, '逐镜确认')
check($('.motionPlan').textContent.includes('¥0'), '本机费用')
await tap('dismiss')
check(view.jobs.length === before && !view.jobs.some(activeJob), '取消未提交')
await tap('run:video')
const first = await render($('[data-cmd^="motion:confirm:"]').dataset.cmd)
check(
  view.video.mode === 'motion' && view.video.timeline.every((s) => s.motion?.mode === 'image-to-video'),
  '真实动态场景'
)
check(view.motionPlan.missing === 0, '已补齐分层')
check(contents() === original, '分镜和字幕不变')
const second = await render('run:video')
check(view.video.cache.hits === 3 && view.video.cache.layers.reused === 3, '三镜和分层全部复用')
$('#startMovie').click()
await wait(1000)
const player = $('.videoPlayer')
check(player.currentTime > 0 && player.videoWidth === 720, '播放成片')
player.pause()
return { checks, first, second }
