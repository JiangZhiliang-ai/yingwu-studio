const $ = (s) => document.querySelector(s)
const ui = {
  route: 'image',
  index: 0,
  drawer: false,
  movie: false,
  original: false,
  compare: false,
  divider: 45,
  textOpen: false,
  count: 0,
}
let view,
  serial = Promise.resolve(),
  pending = new Map(),
  timer,
  noticeTimer,
  pollTimer
const later = (fn) => {
  const task = serial.then(fn)
  serial = task.catch((error) => {
    notify(error.message, true)
    mark()
  })
  return serial
}
const notify = (message, error = false) => {
  const el = $('#notice')
  el.textContent = message
  el.hidden = false
  el.className = error ? 'error' : ''
  clearTimeout(noticeTimer)
  noticeTimer = setTimeout(() => (el.hidden = true), error ? 6500 : 3200)
}
function mark() {
  if ($('#saved'))
    $('#saved').textContent = pending.size
      ? ui.saveError
        ? '未保存'
        : '正在保存…'
      : teamWeb
        ? '已存至内网'
        : '已存至本机'
}
function startMovie() {
  const cover = $('#startMovie'),
    v = $('.videoPlayer')
  if (!v || !cover) return
  const done = () => {
    v.hidden = true
    cover.hidden = false
  }
  v.onended = done
  v.hidden = false
  cover.hidden = true
  v.play().catch(() => {
    if (v.isConnected) {
      done()
      notify('暂时无法预览，可在播放器中打开成片。', true)
    }
  })
}
// Capture the editor identity when its DOM node is created, before any await.
const editors = new WeakMap()
let composing = null
function editorFor(field) {
  const shot = field === 'caption' || field === 'narration' ? ui.index : null
  const asset = field === 'ocr' ? view.doc.assetId : null
  const image = shot === null ? null : view.doc.shots[shot]?.imageId
  const key = JSON.stringify([view.id, field, shot, image, asset])
  return { key, project: view.id, field, shot, image, asset }
}
function draw(reuse = false) {
  if (composing?.isConnected) {
    ui.deferDraw = true
    return
  }
  const old = $('.options'),
    offset = old?.scrollTop || 0,
    active = document.activeElement
  const name = active?.dataset.field,
    start = active?.selectionStart,
    end = active?.selectionEnd
  const focused = editors.get(active)
  ui.index = Math.max(0, Math.min(ui.index, view.doc.shots.length - 1))
  if ($('.cut-root')) cutUnmount()
  if ($('.map-root')) mapUnmount()
  $('#rail').innerHTML = rail(view, ui)
  $('#top').innerHTML = toolbar(view, pending.size)
  $('#main').innerHTML = pages[ui.route](view, ui)
  if ($('#startMovie')) $('#startMovie').addEventListener('click', startMovie)
  if (ui.route === 'cut') cutMount()
  if (ui.route === 'map') mapMount()
  if (['out', 'check'].includes(ui.route)) reviewMount()
  if (ui.route === 'image') $('.historyList .chosen')?.scrollIntoView({ block: 'nearest' })
  for (const el of document.querySelectorAll('#main [data-field]')) {
    const owner = editorFor(el.dataset.field)
    editors.set(el, owner)
    if (pending.has(owner.key)) el.value = pending.get(owner.key).value
    if (!pending.has(owner.key)) el.defaultValue = el.value
  }
  mark()
  if (reuse) {
    if ($('.options')) $('.options').scrollTop = offset
    const el = name && $('[data-field="' + name + '"]')
    if (el && focused && editors.get(el)?.key === focused.key) {
      el.focus({ preventScroll: true })
      el.setSelectionRange(start, end)
    }
  }
  if (ui.route === 'video') $('.shot.chosen')?.scrollIntoView({ block: 'nearest' })
  taskDrawer()
  guardTeamUI(view)
  schedulePoll()
}
function taskDrawer() {
  const panel = $('#tasks')
  panel.hidden = !ui.drawer
  if (ui.drawer) {
    const top = $('.drawer')?.scrollTop || 0
    panel.innerHTML = taskList(view)
    $('.drawer').scrollTop = top
  }
}
function schedulePoll() {
  clearTimeout(pollTimer)
  if (!view || view.team?.foreign) return
  const running = allTasks(view).some(activeJob)
  if (!running && !view.reportId && !ui.drawer) return
  pollTimer = setTimeout(
    () =>
      later(async () => {
        if (!view || view.team?.foreign) return
        if (composing || (!running && (document.hidden || pending.size))) return schedulePoll()
        await refreshJobs()
      }),
    running ? 350 : ui.drawer ? 2000 : 8000
  )
}
async function refreshJobs() {
  const state = await rpc('poll', { id: view.id })
  const completed = state.jobs.filter(
    (j) => !activeJob(j) && view.jobs.some((old) => old.id === j.id && activeJob(old))
  )
  if (state.rev !== view.rev || completed.length || (view.reportId && view.reportId !== state.reportId)) {
    const focus = document.activeElement?.dataset.field
    const latest = await rpc('get', { id: view.id })
    for (const job of completed) {
      const failed = job.status === 'failed'
      if (job.kind === 'video' && job.status === 'done' && latest.video?.id === job.id) ui.movie = true
      if (job.kind === 'cutout' && job.status === 'done') ui.original = false
      notify(job.message || view.labels.tasks[job.kind] + '已' + jobStatus[job.status], failed)
    }
    if (view.draftFlow?.kind && !latest.draftFlow?.kind) {
      if (latest.draftFlow?.message) notify(latest.draftFlow.message, true)
      else if (latest.report) {
        notify('初稿已生成，请核对作品与检查结果')
        if (!focus && !pending.size && !ui.drawer && $('#floating').hidden) goto('check')
      }
    }
    view = latest
    if (focus && pending.size && !composing) await flush()
    draw(true)
  } else {
    const running = allTasks(view).filter(activeJob).length
    Object.assign(view, { jobs: state.jobs, allJobs: state.allJobs, draftFlow: state.draftFlow })
    if (running !== allTasks(view).filter(activeJob).length) {
      const badge = $('.jobBtn')
      if (badge) {
        const count = allTasks(view).filter(activeJob).length + (ui.batchActive ? 1 : 0)
        badge.innerHTML = icon('ListTodo', 18) + '任务记录' + (count ? '<i></i>' + count : '')
      }
    }
    taskDrawer()
    if ($('#jobProgress')) $('#jobProgress').value = jobFor(view, ui.route)?.progress || 0
  }
  schedulePoll()
}
function makePatch(changes) {
  const patch = {}
  for (const { project, field: k, shot, image, asset, value: v } of changes.values()) {
    if (
      project !== view.id ||
      (asset && asset !== view.doc.assetId) ||
      (shot !== null && (!image || view.doc.shots[shot]?.imageId !== image))
    )
      throw new Error('编辑对象已变化，已暂停保存，请核对商品和镜头')
    if (k === 'product.name' && !v.trim()) throw Object.assign(new Error('请填写商品名称'), { field: k })
    if (k === 'caption' || k === 'narration') {
      patch.shots ??= structuredClone(view.doc.shots)
      patch.shots[shot][k] = v
    } else if (k === 'customWords')
      patch.customWords = v
        .split(/[,，\n]+/)
        .map((w) => w.trim())
        .filter(Boolean)
    else if (k.includes('.')) {
      const [part, key] = k.split('.')
      ;(patch[part] ??= {})[key] = v
    } else patch[k] = v
  }
  return patch
}
async function mutation(method, params, changes) {
  const hadJobs = allTasks(view).some(activeJob)
  try {
    view = await rpc(method, { id: view.id, rev: view.rev, ...params })
  } catch (e) {
    if (e.code !== 'CONFLICT') throw e
    view = await rpc('get', { id: view.id })
    if (method !== 'change') {
      draw(true)
      throw e
    }
    // Background tasks append outputs. Only the fields explicitly typed by
    // this editor are merged; revision checks still guard the retry.
    if (changes) params = { patch: makePatch(changes) }
    view = await rpc(method, { id: view.id, rev: view.rev, ...params })
  }
  if (hadJobs || view.reportId || allTasks(view).some(activeJob)) schedulePoll()
}
function locateError(field) {
  const el = field && document.querySelector('[data-field="' + field + '"]')
  if (!el) return
  el.setAttribute('aria-invalid', 'true')
  el.closest('details')?.setAttribute('open', '')
  el.focus()
  el.scrollIntoView({ block: 'nearest' })
}
async function flush() {
  if (composing) throw new Error('请先完成中文选词，再保存或切换商品')
  clearTimeout(timer)
  while (pending.size) {
    const changes = new Map(pending)
    try {
      await mutation('change', { patch: makePatch(changes) }, changes)
      ui.saveError = false
    } catch (e) {
      ui.saveError = true
      e.field ??= [...changes.values()].at(-1).field
      if (!ui.switching && [...changes].every(([k, item]) => pending.get(k) === item)) locateError(e.field)
      mark()
      throw e
    }
    for (const [k, v] of changes)
      if (pending.get(k) === v) {
        pending.delete(k)
        const el = document.querySelector('[data-field="' + v.field + '"]')
        if (el && editors.get(el)?.key === k) el.defaultValue = v.value
      }
  }
  mark()
}
function autosave() {
  clearTimeout(timer)
  timer = setTimeout(
    () =>
      later(async () => {
        if (composing) return
        await flush()
        if (!pending.size && !composing) {
          $('#top').innerHTML = toolbar(view, false)
          $('#rail').innerHTML = rail(view, ui)
          if (ui.route === 'image') {
            const reset = $('.resetAction')
            if (reset) reset.classList.toggle('off', !view.dirtyStyle)
            for (const b of document.querySelectorAll(
              '.stageActions button[data-cmd=append],.stageActions button[data-cmd=toMovie]'
            ))
              b.disabled =
                !view.selected ||
                view.dirtyStyle ||
                (b.dataset.cmd === 'append' && view.doc.shots.length >= 9)
          }
          if (ui.route === 'copy') {
            if ($('[data-cmd=compose]') && !view.doc.assist?.compose)
              $('[data-cmd=compose]').lastChild.textContent = view.doc.draft ? '换一版文案' : '生成文案'
            $('[data-cmd=title]').disabled = !view.doc.draft.trim()
            $('[data-cmd=split]').disabled = !view.doc.draft.trim() || !view.doc.shots.length
          }
          if (ui.route === 'product' && $('[data-cmd=addFacts]'))
            $('[data-cmd=addFacts]').disabled = !view.doc.ocr.trim()

          if ($('#imageLabel')) {
            $('#imageLabel').textContent = view.dirtyStyle
              ? '设置已改，制作后更新主图'
              : view.selected
                ? view.selected.sample
                  ? '示例素材 · 预制场景图'
                  : '当前主图'
                : '请制作商品图'
            $('#imageLabel').classList.toggle('warn', view.dirtyStyle)
          }
          if ($('#prompt')) $('#prompt').textContent = view.prompt
          if ($('#copyNotice')) $('#copyNotice').hidden = !view.copyChanged
          if (ui.route === 'product') $('#top').innerHTML = toolbar(view, false)
          if ($('#videoLabel') && !view.video) $('#videoLabel').textContent = '字幕已保存，请重新合成短片'
          if (['check', 'video', 'cut'].includes(ui.route)) {
            if (!view.video) ui.movie = false
            draw(true)
          }
        }
      }),
    420
  )
}
function goto(route) {
  if (view?.team?.foreign && !['check', 'out'].includes(route)) return
  if (!pages[route]) throw new Error('未找到该功能')
  if (route !== ui.route) ui.mapTrialId = null
  ui.route = route
  closeDialog()
  ui.drawer = false
  if (route === 'video') ui.movie = !!view.video
}
async function command(code) {
  if (ui.switching) return
  if (!/^(import$|project:|desk:(asset$|chooseAsset:|restore:))/.test(code)) return performCommand(code)
  // Keep the selector on the committed project until the new view is ready.
  if ($('#projects')) $('#projects').value = view.id
  if ($('#assetChoice')) $('#assetChoice').value = view.doc.assetId
  if (composing) throw new Error('请先完成中文选词，再切换商品')
  const panels = ['#main', '#top', '#rail', '#tasks'].map($)
  ui.switching = true
  for (const panel of panels) panel.inert = true
  let failure
  try {
    await performCommand(code)
  } catch (e) {
    failure = e
    throw e
  } finally {
    ui.switching = false
    for (const panel of panels) panel.inert = false
    if ($('#projects')) $('#projects').value = view.id
    if ($('#assetChoice')) $('#assetChoice').value = view.doc.assetId
    if (failure) {
      draw(true)
      locateError(failure.field)
    }
  }
}
async function performCommand(code) {
  const [op, ...rest] = code.split(':'),
    value = rest.join(':')
  const was = ui.route
  if (op === 'team') {
    if (view && !view.team?.foreign) await flush()
    if (ui.drawer) {
      ui.drawer = false
      taskDrawer()
    }
    return teamCommand(value)
  }
  if (op === 'dismiss') {
    closeDialog()
    return
  }
  if (op === 'desk') {
    await flush()
    return deskCommand(value)
  }
  if (op === 'jobs') {
    if (!ui.drawer) await flush()
    ui.drawer = !ui.drawer
    if (ui.drawer) await refreshJobs()
    taskDrawer()
    return
  }
  if (op === 'cancel') {
    const job = allTasks(view).find((j) => j.id === value)
    await rpc('cancel', { id: job?.pid || view.id, jobId: value })
    await refreshJobs()
    return
  }
  if (op === 'open' || op === 'reveal') {
    const artifact = view.artifacts.find((a) => a.id === value)
    if (artifact) await rpc('native.' + op, { path: artifact.path })
    return
  }
  await flush()
  const change = (patch) => mutation('change', { patch })
  const action = (key, extra = {}) => mutation('action', { action: key, ...extra })
  const d = view.doc
  switch (op) {
    case 'cut':
      return cutCommand(value)
    case 'map':
      return mapCommand(value)
    case 'mapTry':
      ui.mapTrialId = value || null
      ui.mapDivider = 50
      break
    case 'tryInCut': {
      const index = d.shots.findIndex((s) => s.imageId === d.selected)
      if (index >= 0) ui.index = index
      goto('cut')
      draw()
      if (d.shots[ui.index]?.imageId !== value) await cutCommand('trial:' + value)
      return
    }
    case 'review':
      return reviewCommand(value)
    case 'firstDraft':
      await mutation('firstDraft', {})
      notify('已开始本机制作，保留已有文案和分镜。可切换商品，在任务记录查看进度。')
      break
    case 'guide':
      return showGuide()

    case 'zoom':
      return showZoom(value)
    case 'plan':
      return showPlan()
    case 'promptCopy':
      await rpc('native.copy', { text: view.prompt })
      notify('已复制摄影方案')
      return
    case 'copyDraft':
      if (!d.draft.trim()) return notify('还没有文案')
      await rpc('native.copy', { text: d.draft })
      notify('已复制文案')
      return
    case 'facts': {
      const facts = view.analysis?.product?.facts
      if (!facts) return
      if (!d.product.facts.includes(facts))
        await change({ product: { facts: [d.product.facts, facts].filter(Boolean).join('、') } })
      break
    }
    case 'erase':
      return editSubject()
    case 'genImage':
      if (value === 'assist') return teamCommand('assist')
      if (d.assist?.image || view.models.selected.imageEngine !== value)
        await change({ imageEngine: value, ...(d.assist?.image ? { assist: { image: false } } : {}) })
      break
    case 'voice':
      await change({ voice: value })
      break
    case 'videoMode':
      if (value === 'assist') return teamCommand('assist')
      await change({ videoEngine: value, ...(d.assist?.video ? { assist: { video: false } } : {}) })
      break
    case 'diff':
      ui.compare = !ui.compare
      break
    case 'reseed':
      await change({ sceneSeed: Math.floor(Math.random() * 0xffffffff) })
      notify('已更换光影，生成后查看效果')
      break
    case 'autoBoard': {
      if (!allowRequest('storyboard')) return
      if (d.shots.length && !confirm('按发布文案重新生成分镜？将替换现有镜头顺序和字幕，历史作品仍保留。'))
        return
      await mutation('run', { kind: 'storyboard', refresh: { count: Number($('#boardCount').value) } })
      notify('分镜已加入任务，可在任务记录中取消')
      ui.movie = false
      ui.index = 0
      goto('cut')
      break
    }
    case 'peekShot':
      ui.index = Number(value)
      ui.movie = false
      break
    case 'toMovie': {
      let index = d.shots.findIndex((s) => s.imageId === d.selected)
      if (index < 0) {
        if (d.shots.length >= 9) {
          goto('cut')
          notify('已满 9 镜，可在左侧选图替换')
          break
        }
        if (d.shots.length && !confirm('把此图作为新镜头追加到当前短片末尾？')) return
        await action('append')
        index = view.doc.shots.length - 1
      }
      ui.index = index
      goto('video')
      ui.movie = false
      break
    }
    case 'go':
      if (view.reportId && !view.team?.foreign && ['check', 'out'].includes(value))
        view = await rpc('get', { id: view.id })
      goto(value)
      break
    case 'import': {
      const file = await rpc('native.pick')
      if (!file) {
        draw(true)
        return
      }
      notify('正在导入图片…')
      view = await rpc('create', { file })
      ui.original = false
      resetProjectState()
      ui.index = 0
      goto('product')
      break
    }
    case 'examples':
      notify('正在载入示例…')
      view = await rpc('examples')
      ui.original = false
      resetProjectState()
      ui.index = 0
      goto('image')
      break
    case 'project':
      view = await rpc('open', { id: value })
      ui.original = false
      resetProjectState()
      ui.index = 0
      goto(view.selected ? 'image' : 'product')
      break
    case 'motion':
      return motionCommand(value)
    case 'run':
      if (
        value === 'video' &&
        view.models.selected.videoEngine === 'motion' &&
        (view.motionPlan?.missing || view.motionPlan?.blocked || view.motionPlan?.ready === false)
      )
        return motionCommand('plan')
      if (value === 'ocr' && d.ocr && !confirm('重新识别会替换当前包装文字，已确认的卖点不变。继续吗？'))
        break
      if (!allowRequest(value)) return
      await mutation('run', { kind: value })
      break
    case 'retry':
      if (!allowRequest(view.jobs.find((j) => j.id === value)?.kind)) return
      await mutation('retry', { jobId: value })
      break
    case 'toggleSource':
      ui.original = !ui.original
      break
    case 'toggleMovie':
      ui.movie = !ui.movie
      break
    case 'select':
      if (!view.dirtyStyle || confirm('换图会使用这张图保存时的设置，继续吗？')) {
        await change({ selected: value })
        ui.mapTrialId = null
      }
      break
    case 'resetStyle':
      await change({ selected: d.selected })
      break
    case 'platform':
      await change({ platform: value })
      break
    case 'layout':
      await change({ creative: { layout: value } })
      break
    case 'set': {
      const [k, ...parts] = rest,
        v = parts.join(':')
      if (k === 'scene' || k === 'styleRatio')
        await change({ style: { [k === 'scene' ? 'scene' : 'ratio']: v } })
      if (k === 'ratio') {
        await change({ ratio: v })
        ui.movie = false
      }
      if (k === 'seconds') {
        const shots = structuredClone(d.shots)
        shots[ui.index].seconds = Number(v)
        await change({ shots })
        ui.movie = false
      }
      break
    }
    case 'addFacts':
      await action(op)
      notify('包装文字已添加，请核对卖点')
      break
    case 'fix':
      await action('fix', { index: Number(value) })
      notify('已替换，请重新检查')
      break
    case 'compose':
      if (!allowRequest('compose')) return
      if (d.assist?.compose || !d.draft || confirm('生成新文案将替换当前草稿，继续吗？')) {
        ui.lastDraft = d.draft
        await mutation('run', { kind: 'compose' })
        notify('文案已加入任务，可在任务记录中取消')
      }
      break
    case 'restoreDraft': {
      const before = d.draft
      if (ui.lastDraft != null) {
        await change({ draft: ui.lastDraft })
        ui.lastDraft = before
      }
      break
    }
    case 'title':
      if (!d.style.title || confirm('用文案首句替换海报标题？')) {
        await action(op)
        ui.textOpen = true
        goto('image')
      }
      break
    case 'split':
      if (
        !d.shots.some((s) => s.caption) ||
        confirm('按现有镜头数重新分配文字，会替换各镜头的字幕，继续吗？')
      ) {
        await action(op)
        ui.index = 0
        goto('cut')
      }
      break
    case 'shot':
    case 'editShot':
      ui.index = Number(value)
      goto('cut')
      ui.movie = false
      break
    case 'append':
      await action(op)
      ui.index = view.doc.shots.length - 1
      goto('cut')
      ui.movie = false
      break
    case 'up':
    case 'down':
    case 'remove':
    case 'replace': {
      const shots = structuredClone(d.shots),
        idx = ui.index
      if (op === 'remove') {
        if (!confirm('移除这个镜头及字幕？已生成的作品会保留。')) return
        shots.splice(idx, 1)
      } else if (op === 'replace') shots[idx].imageId = value
      else {
        const next = idx + (op === 'up' ? -1 : 1)
        ;[shots[next], shots[idx]] = [shots[idx], shots[next]]
        ui.index = next
      }
      await change({ shots })
      ui.movie = false
      break
    }
  }
  draw(was === ui.route && op !== 'project' && op !== 'import')
  if (op === 'toggleMovie' && ui.movie) startMovie()
}
for (const event of [
  'beforeinput',
  'input',
  'compositionstart',
  'compositionend',
  'change',
  'click',
  'keydown',
]) {
  document.addEventListener(
    event,
    (e) => {
      if (!ui.switching) return
      e.stopImmediatePropagation()
      e.preventDefault()
      const owner = editors.get(e.target)
      if (owner) e.target.value = pending.get(owner.key)?.value ?? e.target.defaultValue
      if (e.target.id === 'projects') e.target.value = view.id
    },
    true
  )
}
document.addEventListener('compositionstart', (e) => {
  if (!editors.has(e.target)) return
  clearTimeout(timer)
  composing = e.target
})
document.addEventListener('compositionend', (e) => {
  if (composing !== e.target) return
  composing = null
  saveInput(e.target)
  if (ui.deferDraw) {
    ui.deferDraw = false
    later(() => draw(true))
  }
})
function saveInput(el) {
  const owner = editors.get(el)
  if (!el.isConnected || !owner || owner.project !== view.id || owner.field !== el.dataset.field) return
  el.removeAttribute('aria-invalid')
  pending.set(owner.key, { ...owner, value: el.value })
  ui.saveError = false
  mark()
  autosave()
}
document.addEventListener('input', (e) => {
  const k = e.target.dataset.field
  if (e.target.id === 'mapSplit') {
    ui.mapDivider = Number(e.target.value)
    $('.imCompare').style.setProperty('--div', ui.mapDivider + '%')
  }
  if (e.target.id === 'splitImage') {
    ui.divider = Number(e.target.value)
    $('.imCompare').style.setProperty('--div', ui.divider + '%')
  }
  if (!k) return
  if (k === 'draft' && $('#liveText')) $('#liveText').textContent = e.target.value
  if (k === 'caption' && $('video')) $('video').pause()
  if (e.isComposing || e.target === composing) return
  saveInput(e.target)
  if (k === 'draft' && $('#count')) $('#count').textContent = [...e.target.value].length + ' 字'
  if (k === 'caption' && $('#videoLabel')) $('#videoLabel').textContent = '字幕已改，请重新合成'
})
document.addEventListener('change', (e) => {
  if (e.target.id === 'cosCategory' || e.target.closest('.cosEffects')) {
    const category = e.target.id === 'cosCategory'
    const field = category ? 'product.category' : 'product.effects'
    const value = category
      ? e.target.value
      : [...document.querySelectorAll('.cosEffects input:checked')].map((x) => x.value)
    const owner = editorFor(field)
    pending.set(owner.key, { ...owner, value })
    if (!category) $('#selectedEffects').textContent = value.join('、') || '尚未选择'
    mark()
    if (category)
      later(async () => {
        await flush()
        draw(true)
      })
    else autosave()
  }
  if (e.target.id === 'boardCount') ui.count = Number(e.target.value)
  const a = e.target.id === 'projects' ? 'project' : e.target.id === 'platform' ? 'platform' : ''
  if (a) {
    const key = a + ':' + e.target.value
    if (a === 'project') e.target.value = view.id
    later(() => command(key))
  }
})
document.addEventListener('click', (e) => {
  if (e.target === $('#floating')) {
    if (!ui.busy) closeDialog()
    return
  }
  if (e.target === $('#tasks')) {
    ui.drawer = false
    taskDrawer()
    return
  }
  const b = e.target.closest('button[data-cmd]')
  if (b && !b.disabled) {
    const code = b.dataset.cmd
    later(() => command(code))
  }
})
document.addEventListener('keydown', (e) => {
  if (ui.busy || !view) return
  if (!$('#floating').hidden) {
    if (e.key === 'Escape') closeDialog()
    return
  }
  if (e.metaKey && /^[1-8]$/.test(e.key) && !ui.drawer) {
    e.preventDefault()
    later(() => command('go:' + steps[Number(e.key) - 1][0]))
    return
  }
  if (e.key === 'Escape' && ui.route === 'map' && ui.mapTrialId && !ui.drawer) {
    later(() => command('mapTry'))
    return
  }
  if (e.key === 'Escape') {
    ui.drawer = false
    taskDrawer()
  }
  if (e.metaKey && e.key === 's') {
    e.preventDefault()
    later(async () => {
      await flush()
      draw(true)
      notify('已存至本机')
    })
  }
})
window.studioBeforeClose = async () => {
  await serial
  if (composing) return false
  if (!view) return true
  try {
    await flush()
  } catch (e) {
    return confirm(e.message + '。有未保存的修改，仍然退出吗？')
  }
  if (await rpc('busy')) return confirm('有任务仍在执行。退出后任务会中断，可在任务记录中重试。仍然退出吗？')
  return true
}
function resetProjectState() {
  Object.assign(ui, {
    count: 0,
    compare: false,
    lastDraft: null,
    divider: 45,
    textOpen: false,
    creativeOpen: false,
    identityOpen: false,
    effectOpen: false,
    shotOpen: false,
    mapTrialId: null,
  })
}
document.addEventListener(
  'toggle',
  (e) => {
    if (e.target.isConnected && e.target.dataset?.expand) ui[e.target.dataset.expand] = e.target.open
    if (e.target.matches?.('.addText') && e.target.isConnected) {
      ui.textOpen = e.target.open
      if (ui.textOpen) e.target.scrollIntoView({ block: 'nearest' })
    }
  },
  true
)
function changeDoc(patch) {
  return mutation('change', { patch })
}
function closeDialog() {
  $('#floating').hidden = true
  $('#floating').innerHTML = ''
}
function floatDialog(title, body, small = true, closable = true) {
  $('#floating').innerHTML =
    '<section class="' +
    (small ? 'smallDialog' : '') +
    '">' +
    row('<h2>' + esc(title) + '</h2>', closable ? mini('dismiss', '关闭', 'X') : '') +
    body +
    '</section>'
  $('#floating').hidden = false
}
async function busyWork(title, fn) {
  ui.busy = true
  floatDialog(title, '<progress class="running"></progress>', true, false)
  try {
    await fn()
  } finally {
    ui.busy = false
    closeDialog()
  }
}
function showZoom(key) {
  const ref =
    key === 'source'
      ? ui.original
        ? view.source
        : view.cut || view.source
      : view.images.find((a) => a.id === key) || view.selected || view.cut || view.source
  floatDialog(ref.label || view.doc.product.name, pic(ref, 'zoomed'), false)
}
function showPlan() {
  floatDialog(
    '摄影方案',
    '<p class="planText">' +
      esc(view.prompt) +
      '</p><hr>' +
      note('方案根据商品资料和场景拟定，供拍摄与构图参考。AI 场景使用所选风格和背景补充描述。') +
      button('promptCopy', '复制摄影方案', 'Copy', 'line')
  )
}
function showGuide() {
  floatDialog(
    '创作工作台',
    '<div class="how"><p><b>一键出初稿</b>导入后核对商品资料，点击顶部的一键出初稿。本机会补齐主图、文案、分镜和短片，再检查用词。已有文案和分镜会保留。请在审核导出中检查作品，确认后手动导出。</p><p><b>商品素材</b>导入一张商品图片建立新项目，通过左上角名称切换。先核对包装文字和卖点。</p><p><b>AI 生图</b>选择场景生成主图。选择 AI 场景可保留独立商品前景，用于动态视频。可用中文描述光线、颜色和场景。</p><p><b>AI 视频</b>从商品图添加镜头，或从文案生成分镜。快速运镜可直接使用静态图。选择动态背景后，先核对需要补齐的镜头及处理量，再确认生成。</p><p><b>分镜剪辑</b>选图试看，确认替换或插入。用空格播放或暂停，拖动片段调整顺序。</p><p><b>合规辅助检查</b>按平台检查文案、字幕、图片识字及已有配音。淘宝和京东的场景提示需对照实际活动条件。配音差异可按镜试听、确认或回到原稿修改。</p><p><b>任务记录</b>比较或恢复版本，查看模型用量和费用，导入 Excel 或 JSON 订单。先预检，再确认批量生产。重新选择相同订单即可续跑。</p><p><b>快捷键</b>⌘1 至 ⌘8 切换功能区，⌘S 保存，Esc 关闭浮层。</p></div>'
  )
}
window.ready = teamBoot()
  .then((result) => {
    if (!result) return
    view = result
    goto(view.video ? 'video' : view.selected ? 'image' : 'product')
    draw()
  })
  .catch((error) => {
    $('#main').innerHTML = '<section class="placeholder">' + esc(error.message) + '</section>'
    throw error
  })
