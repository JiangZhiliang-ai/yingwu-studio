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
await tap('go:copy')
type('draft', '鲜橙气泡水，清爽一夏。便携罐装。')
await tap('go:video')
await tap('videoMode:motion')
check(view.motionPlan?.missing > 0 && !view.jobs.some(activeJob), '静态示例先预检，确认前不消耗生成资源')
await tap('videoMode:local')
await tap('voice:say')
await tap('set:ratio:16:9')
$('#boardCount').value = '2'
await tap('autoBoard')
for(let i=0;i<600&&view.jobs.some(activeJob);i++){await delay(200);await serial}
check(view.doc.shots.length === 2 && ui.route === 'cut', '按指定镜头数自动分镜')
await tap('go:video')
await run('video')
check(view.video.hasAudio && view.video.width > view.video.height, '横屏带中文配音')
await tap('go:check')
await run('check')
check(view.report?.voice?.segments?.length > 0, '转写并与口播稿比对')
await tap('go:out')
await run('export')
check(view.pack.files.includes('配音短片.mp4'), '交付含配音')
return {
  results,
  duration: view.video.seconds,
  size: [view.video.width, view.video.height],
  voice: view.report.voice,
  pack: view.pack.path,
}
