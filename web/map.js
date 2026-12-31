// 项目画布。素材和作品来自当前项目，拖移只改变画布视角。
const linkMap = (() => {
  const states = new Map()
  let shell, stage, board, wires, nodes, state, observer, listeners, panDrag
  const num = (n) => String(n).padStart(2, '0')
  const clamp = (n, a, b) => Math.max(a, Math.min(b, n))
  const point = () => ({ x: 0, y: 0 })
  const fresh = () => ({
    scale: 1,
    shift: point(),
    offsets: Array.from({ length: 6 }, point),
    z: 0,
    order: [0, 0, 0, 0, 0, 0],
  })
  const moveEl = (el, dx, dy) => (el.style.transform = `translate(${dx}px,${dy}px)`)
  const control = (cmd, ic, title, titleVisible = '') =>
    `<button type="button" data-cmd="map:${cmd}" title="${title}" aria-label="${title}">${ic ? icon(ic, 17) : ''}${titleVisible}</button>`
  const jump = (route, title) =>
    `<button type="button" data-cmd="go:${route}" class="lm-open" title="${title}" aria-label="${title}">${icon('ArrowUpRight', 17)}</button>`
  function card(id, glyph, label, right, content) {
    return `<section class="lm-node lm-n${id}" data-node="${id}">
      ${id === 2 ? '<i class="lm-port p1"></i><i class="lm-port p2"></i><i class="lm-port p3"></i><i class="lm-port p4"></i><i class="lm-port p5"></i>' : ''}
      <div class="lm-handle" data-handle="${id}" tabindex="0" aria-label="${label}，可拖动或按方向键移动" title="拖动标题移动节点">
        ${icon(glyph, 18)}<b>${label}</b><span class="lm-grow"></span>${right}
      </div>${content}</section>`
  }
  function product(v) {
    const cut = v.cut && !v.cut.missing
    const d = v.doc
    return card(
      0,
      'Package',
      '商品素材',
      jump('product', '编辑商品资料'),
      `
      <button data-cmd="go:product" class="lm-src${cut ? ' lm-transparent' : ''}" title="查看商品素材">
        ${pic(cut ? v.cut : v.source)}<span>${cut ? '抠图' : '原图'}</span>
      </button>
      <div class="lm-name" title="${esc(d.product.name)}　${esc(d.product.spec)}"><b>${esc(d.product.name)}</b><small>${esc(d.product.spec)}</small></div>`
    )
  }
  function gallery(v) {
    const images = v.images,
      test = ui.mapTrialId
    let list = images
      .map((a) => {
        const chosen = a.id === v.doc.selected
        const title =
          (a.missing ? '文件已移走' : chosen ? '当前主图' : test ? '对照此图' : '选为主图') + ' · ' + a.label
        return `<button class="${a.id === test ? 'lm-alt' : ''}" data-cmd="${test ? 'mapTry' : 'select'}:${esc(a.id)}" title="${esc(title)}" aria-label="${esc(title)}" aria-pressed="${chosen}"
       ${a.missing || chosen ? 'disabled' : ''}>${pic(a)}${chosen ? '<span>' + icon('Check', 13) + '</span>' : ''}</button>`
      })
      .join('')
    if (!images.length) list = button('go:image', '制作第一张图', 'ImagePlus', 'lm-blank')
    return card(
      1,
      'Images',
      test ? '选择对照图' : '切换主图',
      `<small>${images.length} 张</small>`,
      `<div class="lm-gallery">${list}</div><small class="lm-caption">${test ? '对照中，主图和镜头保持不变' : '切换主图会保留分镜用图'}</small>`
    )
  }
  function hero(v) {
    const image = v.selected
    const missing = !image || image.missing
    const dirty = v.dirtyStyle
    const full = v.doc.shots.length >= 9
    const ratio = image?.style?.ratio
    const trial = v.images.find((a) => a.id === ui.mapTrialId && !a.missing && a.id !== image?.id)
    const alt = v.images.find((a) => a.id !== image?.id && !a.missing)
    if (trial && image && !missing) {
      return card(
        2,
        'Columns2',
        '滑动对照',
        button('mapTry', '退出对照', 'X', 'lm-quiet'),
        `<div class="lm-hero lm-try">
          ${pic(trial)}
          <div class="imCompare" style="--div:${ui.mapDivider ?? 50}%">
            <div class="leftHalf">${pic(image)}</div>
            <span>当前主图</span><span>试看　${esc(trial.label)}</span>
            <i>${icon('ChevronLeft', 16) + icon('ChevronRight', 16)}</i>
            <input id="mapSplit" type="range" aria-label="拖动对照图片" min="0" max="100" value="${ui.mapDivider ?? 50}">
          </div>
        </div>
        <div class="lm-commands"><b>未写入</b><span class="lm-grow"></span>${button('tryInCut:' + trial.id, '去剪辑试看', 'Clapperboard', 'line')}${button('select:' + trial.id, '设为主图', 'Check', 'primary')}</div>`
      )
    }
    const status = dirty
      ? '有未制作的修改'
      : image?.missing
        ? '文件已移走'
        : image
          ? image.label
          : '尚未生成主图'
    const action =
      dirty || missing
        ? button('go:image', dirty ? '处理修改' : '去生图', 'ImagePlus', 'primary')
        : button('append', full ? '已有 9 镜' : '加入分镜', 'Plus', 'primary', full)
    return card(
      2,
      'Image',
      '商品主图',
      `${alt && !missing && !dirty ? button('mapTry:' + alt.id, '对照', 'Columns2', 'lm-quiet') : ''}<small>${esc(ratio)}</small>${jump('image', '调整主图')}`,
      `<button class="lm-hero" data-cmd="go:image" title="进入 AI 生图">${
        missing
          ? '<span class="lm-blank">' + icon('ImagePlus', 35) + '选择场景，制作商品图</span>'
          : pic(image)
      }</button>
       <div class="lm-commands">${dirty ? icon('CircleAlert', 17) : ''}
       <b class="${dirty ? 'lm-alert' : ''}" title="${esc(status)}">${esc(status)}</b>
       <span class="lm-grow"></span>${!dirty && !missing ? button('go:image', '调整主图', '', 'line') : ''}${action}</div>`
    )
  }
  function sequence(v, u) {
    const d = v.doc
    const shots = d.shots
    let list = shots
      .map((shot, i) => {
        const item = v.images.find((a) => a.id === shot.imageId)
        const title = '镜头 ' + num(i + 1) + '　' + shot.seconds + ' 秒　' + shot.caption
        return `<button data-cmd="shot:${i}" aria-label="${esc(title)}" title="${esc(title)}" class="${i === u.index ? 'lm-current' : ''}">${pic(item)}
                <span>${num(i + 1)}</span></button>`
      })
      .join('')
    const seconds = v.video?.seconds || duration(d)
    const stat =
      shots.length + ' 镜' + (shots.length ? '　' + Number(Number(seconds).toFixed(1)) + ' 秒' : '')
    const linked = shots.some((s) => s.imageId === d.selected)
    if (!shots.length) list = button('go:cut', '添加第一镜', 'Plus', 'lm-blank')
    return card(
      3,
      'Clapperboard',
      '视频分镜',
      `<small>${stat}</small>${jump('cut', '进入分镜剪辑')}`,
      `<div class="lm-film">${list}</div>
       <div class="lm-film-actions">
       <small>${v.video ? '已合成' : !shots.length ? '待添加' : linked ? '已引用主图' : '未引用主图'}</small><span class="lm-grow"></span>
       ${button('go:cut', '剪辑', 'Scissors', 'lm-quiet')}${button('go:video', v.video ? '查看视频' : 'AI 视频', v.video ? 'CirclePlay' : 'Video', 'line')}</div>`
    )
  }
  function copy(v) {
    const d = v.doc
    const hits = (v.report?.hits || []).filter((h) => h.key === 'draft').sort((a, b) => a.start - b.start)
    let at = 0,
      body = ''
    for (const hit of hits) {
      if (hit.start < at) continue
      body +=
        esc(d.draft.slice(at, hit.start)) + '<mark>' + esc(d.draft.slice(hit.start, hit.end)) + '</mark>'
      at = hit.end
    }
    body += esc(d.draft.slice(at))
    return card(
      4,
      'PenLine',
      '发布文案',
      `<small>${esc(v.labels.platforms[d.platform])}</small>${jump('copy', '编辑文案')}`,
      d.draft.trim()
        ? `<button class="lm-copy" data-cmd="go:copy" title="查看完整文案"><span>${body}</span>
        ${v.copyChanged ? '<small class="lm-alert">商品或平台已变更，请核对</small>' : ''}</button>`
        : button('go:copy', '生成文案', 'PenLine', 'lm-blank')
    )
  }
  function review(v) {
    const hits = rvIssueCount(v)
    const stale = v.artifacts.some((a) => a.kind === 'check')
    const running = (kind) =>
      v.jobs.some((j) => j.kind === kind && (j.status === 'running' || j.status === 'queued'))
    const check = running('check')
      ? '正在检查'
      : v.report?.missing?.length
        ? '信息不足'
        : hits
          ? hits + ' 处待核对'
          : v.report
            ? rvSummary(v)
            : stale
              ? '待复检'
              : '待检查'
    const files = running('export') ? '正在导出' : v.pack ? '已导出' : '查看作品'
    return `<section class="lm-node lm-n5" data-node="5">
      <div class="lm-handle lm-pull" data-handle="5" tabindex="0" aria-label="检查和作品，按方向键移动" title="拖动移动节点"><i></i></div>
      <button data-cmd="go:check">${icon(hits ? 'ShieldAlert' : 'ShieldCheck', 18)}<b>合规辅助检查</b><span class="lm-grow"></span>
        <small class="${hits ? 'lm-alert' : ''}">${check}</small>${icon('ChevronRight', 16)}</button>
      <button data-cmd="go:out">${icon('FolderOpen', 18)}<b>作品管理</b><span class="lm-grow"></span>
        <small>${files}</small>${icon('ChevronRight', 16)}</button>
    </section>`
  }
  function render(v, u) {
    const referenced = v.doc.shots.some((s) => s.imageId === v.doc.selected)
    return `<div class="map-root ${ui.mapTrialId ? 'lm-trying' : ''}">
      <div class="lm-toolbar">
        <h2>关联画布</h2><span class="lm-tip">拖动标题移动节点，拖动空白处平移</span><span class="lm-grow"></span>
        <div class="lm-tools">
          ${control('minus', 'Minus', '缩小')}${control('reset', '', '恢复 100%', '<span id="lm-scale">100%</span>')}${control('plus', 'Plus', '放大')}
          <i></i>${control('fit', 'Frame', '居中显示全部节点')}${control('layout', 'LayoutGrid', '恢复默认布局', '重排')}
        </div>
      </div>
      <div class="lm-stage">
        <div class="lm-board" data-ref="${referenced}">
          <svg class="lm-wires" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" fill="none"></svg>
          ${product(v)}${gallery(v)}${hero(v)}${sequence(v, u)}${copy(v)}${review(v)}
        </div>
      </div>
    </div>`
  }
  function connect() {
    const paths = []
    const link = (a, fa, b, fb, dashed = false) => {
      const start = nodes[a],
        end = nodes[b]
      const x1 = start.offsetLeft + start.offsetWidth + state.offsets[a].x,
        y1 = start.offsetTop + start.offsetHeight * fa + state.offsets[a].y
      const x2 = end.offsetLeft + state.offsets[b].x,
        y2 = end.offsetTop + end.offsetHeight * fb + state.offsets[b].y
      const bend = x2 > x1 ? (x2 - x1) * 0.52 : Math.max(42, (x1 - x2) * 0.2)
      // Keep the arrow on the curve when cards change size or position.
      const t = 0.71,
        s = 1 - t,
        q = t * t * (3 - 2 * t)
      const x = x1 + (x2 - x1) * q + 3 * bend * t * s * (s - t)
      const y = y1 + (y2 - y1) * q
      const angle =
        (Math.atan2(2 * s * t * (y2 - y1), bend * (s * s + t * t) + 2 * s * t * (x2 - x1 - 2 * bend)) * 180) /
        Math.PI
      paths.push(`<path d="M ${x1} ${y1} C ${x1 + bend} ${y1} ${x2 - bend} ${y2} ${x2} ${y2}" ${dashed ? 'stroke-dasharray="6 5"' : ''} />
       <path transform="translate(${x} ${y}) rotate(${angle})" d="M-5 -4L0 0L-5 4"/>`)
    }
    link(0, 0.53, 2, 0.28)
    link(1, 0.45, 2, 0.74)
    link(2, 0.25, 3, 0.49, board.dataset.ref !== 'true')
    link(2, 0.53, 4, 0.5)
    link(2, 0.78, 5, 0.51)
    wires.innerHTML = paths.join('')
  }
  function paint() {
    board.style.transform = `translate(${state.shift.x}px,${state.shift.y}px) scale(${state.scale})`
    shell.querySelector('#lm-scale').textContent = Math.round(state.scale * 100) + '%'
    shell.querySelector('[data-cmd="map:minus"]').disabled = state.scale <= 0.4
    shell.querySelector('[data-cmd="map:plus"]').disabled = state.scale >= 1.8
    const gap = 22 * clamp(state.scale, 0.75, 1.5)
    shell.style.backgroundSize = gap + 'px ' + gap + 'px'
    shell.style.backgroundPosition = state.shift.x + 'px ' + state.shift.y + 'px'
  }
  function reposition() {
    nodes.forEach((n, i) => {
      const d = state.offsets[i]
      moveEl(n, d.x, d.y)
      n.style.zIndex = state.order[i]
    })
    connect()
    paint()
  }
  function zoom(value, ox = 0, oy = 0) {
    const prev = state.scale
    state.scale = clamp(Math.round(value * 100) / 100, 0.4, 1.8)
    const factor = state.scale / prev
    state.shift = { x: ox - (ox - state.shift.x) * factor, y: oy - (oy - state.shift.y) * factor }
    paint()
  }
  function fit() {
    const bb = nodes.map((n, i) => ({
      x: n.offsetLeft + state.offsets[i].x,
      y: n.offsetTop + state.offsets[i].y,
      w: n.offsetWidth,
      h: n.offsetHeight,
    }))
    const minX = Math.min(...bb.map((r) => r.x)),
      maxX = Math.max(...bb.map((r) => r.x + r.w))
    const minY = Math.min(...bb.map((r) => r.y)),
      maxY = Math.max(...bb.map((r) => r.y + r.h))
    const w = stage.clientWidth,
      h = stage.clientHeight
    state.scale = clamp(
      Math.floor(100 * Math.min(1, (w - 22) / (maxX - minX), (h - 22) / (maxY - minY))) / 100,
      0.4,
      1
    )
    state.shift = { x: ((w - minX - maxX) * state.scale) / 2, y: ((h - minY - maxY) * state.scale) / 2 }
    paint()
  }
  function action(value) {
    if (!shell || !shell.isConnected) return
    if (value === 'layout') {
      Object.assign(state, fresh())
      reposition()
    } else if (value === 'fit') fit()
    else if (value === 'reset') {
      state.shift = point()
      state.scale = 1
      paint()
    } else zoom(state.scale + (value === 'plus' ? 0.1 : -0.1))
  }
  function pointerdown(e) {
    if (e.button !== 0 || e.target.closest('button,input,.lm-toolbar')) return
    const grip = e.target.closest('[data-handle]')
    if (!grip && e.target.closest('.lm-node')) return
    const i = grip ? +grip.dataset.handle : -1
    if (i >= 0) {
      state.order[i] = ++state.z
      nodes[i].style.zIndex = state.z
    }
    panDrag = {
      id: e.pointerId,
      i,
      x: e.clientX,
      y: e.clientY,
      base: { ...(i < 0 ? state.shift : state.offsets[i]) },
    }
    shell.classList.add('lm-drag')
    if (e.isTrusted) shell.setPointerCapture(e.pointerId)
    e.preventDefault()
  }
  function pointermove(e) {
    if (!panDrag || panDrag.id !== e.pointerId) return
    const { i, base, x, y } = panDrag
    if (i < 0) {
      state.shift = { x: base.x + e.clientX - x, y: base.y + e.clientY - y }
      paint()
    } else {
      const nx = base.x + (e.clientX - x) / state.scale,
        ny = base.y + (e.clientY - y) / state.scale
      state.offsets[i] = {
        x: clamp(nx, -stage.clientWidth * 0.7, stage.clientWidth * 0.7),
        y: clamp(ny, -stage.clientHeight * 0.7, stage.clientHeight * 0.7),
      }
      moveEl(nodes[i], state.offsets[i].x, state.offsets[i].y)
      connect()
    }
  }
  function stop() {
    if (!panDrag) return
    shell.classList.remove('lm-drag')
    panDrag = null
  }
  function onkey(e) {
    const el = e.target.closest('[data-handle]')
    if (!el || e.target.closest('button')) return
    const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]
    if (!delta) return
    e.preventDefault()
    const off = state.offsets[Number(el.dataset.handle)],
      step = e.shiftKey ? 30 : 8
    off.x = clamp(off.x + delta[0] * step, -stage.clientWidth * 0.7, stage.clientWidth * 0.7)
    off.y = clamp(off.y + delta[1] * step, -stage.clientHeight * 0.7, stage.clientHeight * 0.7)
    reposition()
  }
  function wheel(e) {
    const strip = e.target.closest('.lm-gallery,.lm-film')
    if (strip && strip.scrollWidth > strip.clientWidth && !e.ctrlKey) {
      e.preventDefault()
      strip.scrollLeft += Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX
      return
    }
    e.preventDefault()
    const r = stage.getBoundingClientRect()
    zoom(
      state.scale * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0017)),
      e.clientX - r.left - r.width / 2,
      e.clientY - r.top - r.height / 2
    )
  }
  function mount() {
    unmount()
    shell = document.querySelector('.map-root')
    if (!shell) return
    stage = shell.querySelector('.lm-stage')
    board = shell.querySelector('.lm-board')
    wires = shell.querySelector('.lm-wires')
    nodes = Array.from(board.querySelectorAll('[data-node]'))
    if (!states.has(view.id)) states.set(view.id, fresh())
    state = states.get(view.id)
    reposition()
    for (const active of shell.querySelectorAll('.lm-current,.lm-gallery [aria-pressed=true]')) {
      const strip = active.parentElement
      if (strip.scrollWidth > strip.clientWidth)
        strip.scrollLeft = Math.max(0, active.offsetLeft - strip.clientWidth / 2 + active.offsetWidth / 2)
    }
    observer = new ResizeObserver(() => {
      if (shell?.isConnected) connect()
    })
    observer.observe(stage)
    listeners = new AbortController()
    const on = (el, kind, fn, options = {}) =>
      el.addEventListener(kind, fn, { signal: listeners.signal, ...options })
    on(shell, 'pointerdown', pointerdown)
    on(window, 'pointermove', pointermove)
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture', 'blur']) on(window, ev, stop)
    on(shell, 'keydown', onkey)
    on(shell, 'wheel', wheel, { passive: false })
  }
  function unmount() {
    stop()
    observer?.disconnect()
    listeners?.abort()
    shell = board = stage = wires = nodes = observer = listeners = null
  }
  return { render, mount, unmount, action }
})()
function mapPage(v, u) {
  return linkMap.render(v, u)
}
function mapMount() {
  linkMap.mount()
}
function mapUnmount() {
  linkMap.unmount()
}
async function mapCommand(value) {
  linkMap.action(value)
}
