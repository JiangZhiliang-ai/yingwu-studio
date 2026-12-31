// A listen is local to this report and item. Only an explicit decision writes a document version.
const rvPlayback = { current: null, heard: new Map(), reportId: null }

function rvVoice(v) {
  const vr = v.voiceReview
  if (rvPlayback.reportId !== v.reportId) {
    rvPlayback.heard.clear()
    rvPlayback.reportId = v.reportId
  }
  if (!v.video?.hasAudio) return ''
  const player = `<audio id="rvListen" preload="metadata" src="${esc(v.video.url)}" hidden></audio>`
  if (!vr?.items.length || v.video.id !== vr.videoId) return player
  const rows = vr.items.map((item) => {
    const numeric = item.code === 'VOICE_NUMBER'
    const note = (item.candidates || [])
      .map((c) => '「' + c.actual + '」与「' + c.expected + '」可能同音（' + c.pinyin + '）')
      .join('，')
    const refs = (item.references || []).map((ref) => esc(ref.label + '　' + ref.value)).join('<br>')
    const id = item.id
    const ready = rvPlayback.heard.has(id)
    const confirm = item.confirmed
      ? button('review:undoVoice:' + id, '撤回确认', 'RotateCcw', 'rvlight')
      : button('review:acceptVoice:' + id, numeric ? '已核实数值' : '已听，读音正确', 'Check', 'line', !ready)
    return `<article class="rvvoiceitem ${item.confirmed ? 'rvaudited' : ''}" data-voice="${id}">
      <header><b>${esc(item.label)}</b>　<span>${esc(item.start)}–${esc(item.end)} 秒</span><small>${item.confirmed ? '已确认' : numeric ? '单独核对' : '待确认'}</small></header>
      <div class="rvvoicecopy"><span>配音稿</span><p>${esc(item.expected || '无')}</p><span>转写</span><p>${esc(item.actual || '未识别')}</p></div>
      ${note || numeric ? '<p class="rvcaution">' + esc(note || item.message) + '</p>' : ''}
      ${refs ? '<p class="rvscope">' + refs + '</p>' : ''}
      <footer>${button('review:listen:' + id, ready ? '重听本镜' : '试听本镜', 'CirclePlay', 'line')}${confirm}
        ${button('review:voiceEdit:' + id, '编辑配音稿', 'Pencil', 'rvlight')}</footer>
    </article>`
  })
  const count = vr.items.length - vr.pending + ' / ' + vr.items.length + ' 已确认'
  return `<section class="rvgroup rvvoices">
    ${rvTitle('配音校对', '<small>' + count + '</small>', 'Volume2')}
    <p class="rvscope">按成片时间逐镜试听，播完后可确认本项。转写按文稿分镜对齐，原文保留在下方。</p>
    ${player}
    ${rows.join('')}
  </section>`
}

function rvListen(item) {
  const el = $('#rvListen')
  const prior = rvPlayback.current
  prior?.stop()
  if (prior?.item.id === item.id) return
  const play = document.querySelector('[data-cmd="review:listen:' + item.id + '"]')
  const accept = document.querySelector('[data-cmd="review:acceptVoice:' + item.id + '"]')
  const mini = play?.classList.contains('mini')
  if (!el || !play) throw new Error('当前短片不可用，请重新合成并检查。')
  const { start, end } = item
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start)
    throw new Error('缺少镜头时间，请重新合成并检查。')
  const observer = new MutationObserver(() => {
    if (!el.isConnected) stop()
  })
  const stop = (complete = false) => {
    if (rvPlayback.current?.stop !== stop) return
    rvPlayback.current = null
    observer.disconnect()
    clearInterval(timer)
    clearTimeout(deadline)
    el.onloadedmetadata = el.onerror = el.ontimeupdate = el.onended = null
    el.pause()
    play.classList.remove('rvplaying')
    if (complete && accept) {
      rvPlayback.heard.set(item.id, el.currentTime - start)
      accept.disabled = false
    }
    play.innerHTML =
      icon('CirclePlay') + (mini ? '' : complete || rvPlayback.heard.has(item.id) ? '重听本镜' : '试听本镜')
    if (mini) play.title = '试听本镜'
  }
  const fail = () => {
    if (rvPlayback.current?.stop !== stop) return
    stop()
    notify('本镜音轨未能完整播放，请检查成片文件。', true)
  }
  let began = false
  const tick = () => {
    if (!began || el.seeking || (!el.ended && el.currentTime < end - 0.012)) return
    // A seek or an early EOF is not evidence that the complete interval played.
    for (let i = 0; i < el.played.length; i++) {
      if (
        el.played.start(i) <= start + 0.08 &&
        el.played.end(i) >= end - 0.08 &&
        Math.abs(el.currentTime - end) < 0.12
      ) {
        stop(true)
        return
      }
    }
    if (el.ended || el.currentTime > end + 0.08) fail()
  }
  const begin = () => {
    if (rvPlayback.current?.stop !== stop || began) return
    if (el.duration < end - 0.08) return fail()
    el.currentTime = start
    el.play()
      .then(() => {
        began = true
      })
      .catch(fail)
  }
  rvPlayback.current = { item, stop }
  const timer = setInterval(tick, 20)
  const deadline = setTimeout(fail, (end - start + 8) * 1000)
  observer.observe($('#main'), { childList: true })
  el.onended = el.ontimeupdate = tick
  el.onerror = fail
  play.classList.add('rvplaying')
  play.innerHTML = icon('Square') + (mini ? '' : '停止试听')
  if (mini) play.title = '停止试听'
  if (el.error) fail()
  else if (el.readyState >= 1) begin()
  else el.onloadedmetadata = begin
}

async function rvVoiceAction(op, id) {
  // Unflagged shots can be replayed too. Replaying here never confirms an issue.
  if (op === 'listen' && /^shot\d+$/.test(id) && view.video?.hasAudio) {
    const index = +id.slice(4)
    const timeline = view.video.timeline
    const start =
      timeline?.[index]?.start ?? view.doc.shots.slice(0, index).reduce((sum, s) => sum + s.seconds, 0)
    const end =
      timeline?.[index + 1]?.start ?? start + (timeline?.[index]?.seconds ?? view.doc.shots[index]?.seconds)
    return rvListen({ id, start, end })
  }
  const vr = view.voiceReview
  const item = vr?.items.find((i) => i.id === id)
  if (!item || vr.videoId !== view.video?.id || vr.reportId !== view.reportId)
    throw new Error('当前短片或报告已更新，请重新试听。')
  if (op === 'listen') return rvListen(item)
  rvPlayback.current?.stop()
  if (op === 'voiceEdit') {
    ui.shotOpen = true
    await command('editShot:' + item.shot)
    const field = $('[data-field="narration"]') || $('[data-field="caption"]')
    if (field) {
      field.focus()
      field.scrollIntoView({ block: 'nearest' })
      const start = field.value.indexOf(item.expected)
      if (start >= 0 && item.expected) field.setSelectionRange(start, start + item.expected.length)
    }
    return
  }
  const confirmed = op === 'acceptVoice'
  const playedSeconds = rvPlayback.heard.get(id)
  if (confirmed && !playedSeconds) throw new Error('请完整试听本镜后再确认。')
  await mutation('action', {
    action: 'reviewVoice',
    itemId: id,
    videoId: vr.videoId,
    reportId: vr.reportId,
    confirmed,
    playedSeconds,
  })
  rvPlayback.heard.delete(id)
  draw()
  document.querySelector('[data-voice="' + id + '"]')?.scrollIntoView({ block: 'nearest' })
  notify(confirmed ? '已保存本项确认，原始转写已保留。' : '已撤回本项确认。')
}
