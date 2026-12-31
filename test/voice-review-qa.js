// Native --qa only. Use a separate, empty sample library.
await window.ready
if (!window.__QA || !view.doc.sample) throw Error('请使用隔离的示例项目。')
const results = [],
  playback = []
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const verify = (ok, message) => {
  if (!ok)
    throw Error(message + ' / ' + $('#notice').innerText + ' / ' + JSON.stringify({ results, playback }))
  results.push(message)
}
const btn = (cmd) => document.querySelector('[data-cmd="' + cmd + '"]')
const tap = async (cmd) => {
  const el = btn(cmd)
  if (!el || el.disabled) throw Error('不可操作 ' + cmd + ' / ' + $('#notice').innerText)
  el.click()
  await serial
  await wait(35)
}
const run = async (kind) => {
  const previous = view.jobs.map((j) => j.id)
  await tap('run:' + kind)
  for (let n = 0; n < 1000 && view.jobs.some(activeJob); n++) {
    await wait(200)
    await serial
  }
  const done = view.jobs.find((j) => j.kind === kind && !previous.includes(j.id))
  verify(done?.status === 'done', kind + ' ' + (done?.message || done?.status || '未启动'))
}
const shots = ['鲜橙气泡水，', '清爽一夏。便携罐装。'].map((caption, i) => ({
  imageId: view.images[i].id,
  caption,
  seconds: 4,
}))
await mutation('change', {
  patch: {
    shots,
    ratio: '16:9',
    voice: 'say',
    voiceName: 'Tingting',
    draft: '鲜橙气泡水，清爽一夏。便携罐装。',
  },
})
await tap('go:video')
if (!view.video) await run('video')
await tap('go:check')
if (!view.report) await run('check')
const reportBefore = view.reportId
const transcript = () =>
  JSON.stringify(view.report.voice.segments.map((s) => [s.start, s.end, s.text, s.simplified]))
const raw = transcript()
const [first, second] = view.voiceReview.items
verify(
  first?.expected?.includes('鲜橙') &&
    first?.actual?.includes('鲜成') &&
    second?.expected?.includes('一夏') &&
    second?.actual?.includes('一下'),
  '真实口播两镜差异'
)
verify(
  first.references.some((r) => r.value.includes('鲜橙')) &&
    first.candidates[0].pinyin === 'chéng' &&
    second.candidates[0].pinyin === 'xià',
  '商品与同音提示'
)
verify($('.rvproof').scrollWidth <= $('.rvproof').clientWidth + 1, '审核区无横向溢出')
verify(btn('review:acceptVoice:' + first.id).disabled, '试听前禁止确认')
await tap('review:listen:' + first.id)
await wait(350)
await tap('review:listen:' + first.id)
verify($('#rvListen').paused && btn('review:acceptVoice:' + first.id).disabled, '中断试听不能确认')
const listen = async (item) => {
  const audio = $('#rvListen')
  const times = []
  await tap('review:listen:' + item.id)
  for (let n = 0; n < 180 && rvPlayback.current; n++) {
    if (!audio.paused && !audio.seeking) times.push(audio.currentTime)
    await wait(50)
  }
  playback.push({
    index: item.shot,
    start: times[0],
    end: audio.currentTime,
    paused: audio.paused,
    error: audio.error?.message || '',
  })
  verify(
    times.length > 10 &&
      Math.abs(times[0] - item.start) < 0.2 &&
      Math.abs(audio.currentTime - item.end) < 0.12 &&
      audio.paused,
    '第 ' + (item.shot + 1) + ' 镜定位与自动停止'
  )
  await tap('review:acceptVoice:' + item.id)
}
await listen(first)
verify(
  view.voiceReview.pending === 1 &&
    view.reportId === reportBefore &&
    btn('review:acceptVoice:' + second.id).disabled,
  '确认仅作用于对应镜头'
)
await listen(second)
verify(
  view.voiceReview.pending === 0 &&
    !view.issues.some((i) => i.code === 'VOICE_MISMATCH') &&
    transcript() === raw &&
    view.reportId === reportBefore,
  '保留原转写与报告'
)
await tap('go:out')
await run('export')
const pack = view.pack
verify(pack.files.includes('配音校对.json'), '导出校对记录')
await tap('go:check')
await tap('review:undoVoice:' + first.id)
verify(
  !view.pack &&
    view.voiceReview.pending === 1 &&
    view.issues.some((i) => i.id === first.id) &&
    btn('review:acceptVoice:' + first.id).disabled,
  '撤回仅恢复一项并使既有作品包失效'
)
await tap('review:voiceEdit:' + second.id)
verify(
  ui.route === 'cut' &&
    ui.index === 1 &&
    ['caption', 'narration'].includes(document.activeElement.dataset.field),
  '定位配音稿'
)
await tap('go:check')
return { results, playback, pack: pack.path, reportId: view.reportId }
