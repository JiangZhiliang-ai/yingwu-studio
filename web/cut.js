// 分镜编辑器。时间线始终读取已保存的镜头，试看稿单独保留在内存。
const CutStudio = (() => {
  const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n))
  const two = (n) => String(n).padStart(2, '0')
  const time = (t) => two(Math.floor(t / 60)) + ':' + two(Math.floor(t) % 60)
  const stamp = (t) => time(t) + '.' + (Math.floor((t % 1) * 10 + 0.00000001) % 10)
  const copy = (value) => structuredClone(value)
  const sum = (a) => a.reduce((v, s) => v + s.seconds, 0)
  const wrap = (cmd, body, cls = '', hint = '', disabled = false) =>
    `<button type="button" data-cmd="cut:${esc(cmd)}" class="${cls}" ${hint ? 'title="' + esc(hint) + '" aria-label="' + esc(hint) + '"' : ''} ${disabled ? 'disabled' : ''}>${body}</button>`
  const tool = (cmd, symbol, hint, off = false) => wrap(cmd, icon(symbol, 16), 'ct-tool', hint, off)
  const fill = '<span class="ct-fill"></span>'
  const get = (s) => document.querySelector('.cut-root ' + s)
  const cameraOf = (s) => s?.camera ?? (s?.seed % 2 ? 'pull' : 'push')
  const clipKey = (shots) =>
    JSON.stringify(shots.map((s) => [s.imageId, s.seconds, s.caption, s.camera, s.narration, s.seed]))
  const sig = (v) => clipKey(v.doc.shots) + '|' + v.doc.ratio
  const label = (v, image) =>
    image ? image.label || v.labels.scenes[image.style?.scene] || '商品图' : '未选择'
  const imageAt = (v, s) => v.images.find((item) => item.id === s?.imageId)
  const points = (v, i) => sum(v.doc.shots.slice(0, i))
  const keep = (stack, item) => {
    stack.push(item)
    if (stack.length > 45) stack.shift()
  }
  const snapshot = () => ({
    shots: copy(view.doc.shots),
    ratio: view.doc.ratio,
    index: ui.index,
    off: ctx.offset,
  })
  const stored = new Map()
  let ctx,
    raf = 0,
    drag = null,
    skip = false,
    rafStart = 0,
    origin = 0,
    playing = '',
    savedScroll = {},
    active = false
  function cancelPreview() {
    ctx.trial = null
    ctx.trialT = 0
    ctx.split = false
  }
  function setContext(v, u) {
    if (!stored.has(v.id))
      stored.set(v.id, {
        commit: sig(v),
        index: u.index,
        offset: 0,
        trial: null,
        split: false,
        divider: 50,
        trialT: 0,
        drafts: new Map(),
        back: [],
        forward: [],
        resume: false,
        sub: true,
      })
    ctx = stored.get(v.id)
    const current = sig(v)
    if (ctx.commit !== current) {
      if (ctx.edited) {
        keep(ctx.back, ctx.edited)
        ctx.forward = []
      } else {
        // 改自其它页面的编排不能用过期剪辑记录覆盖。
        ctx.back = []
        ctx.forward = []
        cancelPreview()
      }
      ctx.commit = current
      ctx.edited = null
    }
    if (ctx.index !== u.index) {
      ctx.offset = 0
      ctx.resume = false
      ctx.index = u.index
      cancelPreview()
    }
    ctx.offset = clamp(ctx.offset, 0, v.doc.shots[u.index]?.seconds || 0)
  }
  const idFor = (i, original, id) => JSON.stringify([i, original ? clipKey([original]) : '', id])
  function left(v, u, s) {
    const photos = v.images.slice().reverse()
    const items = photos
      .map((image) => {
        const picked = image.id === s?.imageId,
          test = image.id === ctx.trial?.imageId
        const cached = ctx.drafts.has(idFor(u.index, s, image.id))
        return wrap(
          'trial:' + image.id,
          pic(image) +
            '<span>' +
            esc(label(v, image)) +
            '</span>' +
            (picked
              ? '<b>' + icon('Check', 13) + '</b>'
              : test
                ? '<b>试看</b>'
                : cached
                  ? '<b class="ct-cache">继续</b>'
                  : ''),
          'ct-thumb ' + (test ? 'ct-test' : picked ? 'ct-sel' : ''),
          (picked ? '当前镜头 ' : cached ? '继续试看 ' : '试看 ') + label(v, image),
          image.missing
        )
      })
      .join('')
    return `<aside class="ct-left">
      <div class="ct-row"><h3>场景素材</h3>${fill}<small>单击试看</small></div>
      <div class="ct-assets">${items}<button type="button" data-cmd="go:image" class="ct-create">${icon('ImagePlus', 22)}生成图片</button></div>
      <div class="ct-row ct-scripthead"><h3>镜头脚本</h3>${fill}<small>${v.doc.shots.length} 镜</small></div>
      <div class="ct-script">${
        v.doc.shots
          .map((item, i) => {
            const focus = i === u.index,
              test = focus && ctx.trial
            const sub = (test || item).caption || '暂无字幕'
            return wrap(
              'pick:' + i,
              '<i>' + two(i + 1) + '</i><span>' + esc(sub) + '</span>',
              test ? 'ct-test' : focus ? 'ct-sel' : '',
              sub
            )
          })
          .join('') || '<small>从场景素材添加第一镜</small>'
      }</div>
    </aside>`
  }
  function screen(v, s, original = false) {
    const art = imageAt(v, s)
    const framed = s.caption ? art?.captionPreview : art?.plainPreview
    const pan = s.camera === 'pan' && v.models.selected.videoEngine === 'local'
    return `<div class="ct-layer ${original ? 'ct-base' : ''}">
      <div class="ct-zoom ${pan ? 'ct-pan' : ''}">${framed ? pic(framed, 'ct-reframed') : pic(art, 'ct-fg')}</div>
    </div>`
  }
  function centre(v, u, s) {
    const d = v.doc,
      t = ctx.trial,
      shot = t || s,
      preview = label(v, imageAt(v, shot)),
      compare = ctx.split && t && s
    if (!shot)
      return `<section class="ct-center ct-empty">
      ${icon('Clapperboard', 36)}<h3>添加第一镜</h3>
      <span>${v.images.length ? '从左侧选图试看，或直接使用当前主图。' : '先制作商品图，再加入分镜。'}</span>
      ${v.selected ? button('append', '主图加入分镜', 'Plus', 'primary') : button('go:image', '去生成图片', 'ImagePlus', 'primary')}
    </section>`
    const ratio = d.ratio === '9:16' ? 'vertical' : d.ratio === '1:1' ? 'square' : 'wide'
    const preset = { vertical: '720 × 1280', wide: '1280 × 720', square: '720 × 720' }[ratio]
    const wipe = compare
      ? `<div class="ct-wipe">${screen(v, s, true)}</div>
      <div class="ct-slice"><b>${icon('ChevronLeft', 14)}${icon('ChevronRight', 14)}</b></div>
      <span class="ct-original">原稿</span><span class="ct-option">试看</span>
      <input class="ct-slider" type="range" min="0" max="100" value="${ctx.divider}" aria-label="拖动分界线对比画面">`
      : ''
    const subtitle =
      ctx.sub && !compare
        ? `<div class="ct-sub" ${shot.caption ? '' : 'hidden'}>${esc(shot.caption)}</div>`
        : ''
    const tools = t
      ? wrap('cancel', '取消', 'ct-lite', '取消试看') +
        (s
          ? wrap(
              'diff',
              icon('Columns2', 15) + (compare ? '退出对照' : '滑动对照'),
              'ct-lite ' + (compare ? 'ct-live' : '')
            )
          : '') +
        fill +
        wrap(
          'insert',
          icon('Plus', 15) + (s ? '插入下一镜' : '加入分镜'),
          'line',
          d.shots.length >= 9 ? '最多 9 镜' : '插入分镜',
          d.shots.length >= 9
        ) +
        (s ? wrap('apply', '替换第 ' + two(u.index + 1) + ' 镜', 'primary') : '')
      : wrap(
          'single',
          icon(playing ? 'CirclePause' : 'CirclePlay', 17) + (playing ? '暂停' : '播放本镜'),
          'ct-lite'
        ) +
        fill +
        wrap(
          'cc',
          icon(ctx.sub ? 'Eye' : 'EyeOff', 16) + (ctx.sub ? '预览字幕' : '已隐藏字幕'),
          'ct-lite',
          '仅影响分镜预览，成片保留字幕'
        )
    return `<section class="ct-center">
      <div class="ct-row ct-meta"><span class="${t ? 'ct-live' : ''}">${t ? '试看' : '镜头 ' + two(u.index + 1)}　/　${esc(preview)}</span>${fill}
        ${t ? '<small class="ct-watch">' + stamp(ctx.trialT) + ' / ' + stamp(t.seconds) + '</small>' : '<small>' + d.ratio + '　·　' + preset + '</small>'}${mini('zoom:' + shot.imageId, '放大分镜用图', 'Expand')}</div>
      <div class="ct-stage"><div class="ct-frame ct-${ratio} ${shot.caption ? 'ct-withsub' : ''}" style="--wipe:${ctx.divider}%">
          ${screen(v, shot)}${wipe}${subtitle}
      </div></div>
      <div class="ct-row ct-actions">${tools}</div>
    </section>`
  }
  function right(v, u, s) {
    const t = ctx.trial,
      shot = t || s,
      img = imageAt(v, shot)
    const local = v.models.selected.videoEngine === 'local'
    const camera = [
      ['push', '推进', 'ZoomIn'],
      ['pan', '横移', 'MoveRight'],
      ['pull', '拉远', 'ZoomOut'],
    ]
      .map(([mode, name, symbol]) =>
        wrap(
          'camera:' + mode,
          icon(symbol, 15) + name,
          cameraOf(shot) === mode ? 'ct-on' : '',
          local ? name : '仅用于快速运镜',
          !local
        )
      )
      .join('')
    const sets = ['9:16', '1:1', '16:9']
      .map((r) =>
        wrap(
          'ratio:' + r,
          '<span class="ct-ratio" style="aspect-ratio:' + r.replace(':', '/') + '"></span>' + r,
          r === v.doc.ratio ? 'ct-on' : '',
          '全片画幅 ' + r,
          !!t
        )
      )
      .join('')
    return `<aside class="ct-right">
      <div class="ct-row"><h3>${t ? '试看设置' : s ? '镜头 ' + two(u.index + 1) + ' 设置' : '分镜设置'}</h3>${fill}
        <small class="${t ? 'ct-live' : ''}">${t ? '未写入' : '分镜预览'}</small></div>
      ${
        shot
          ? `<div class="ct-row ct-card">
        ${pic(img)}<div><b>${esc(label(v, img))}</b><small>${t ? '候选画面' : '当前画面'}</small></div>
      </div>`
          : ''
      }
      <div><div class="ct-row ct-label">全片画幅</div><div class="ct-ratios">${sets}</div></div>
      ${
        shot
          ? `<div class="ct-moves"><div class="ct-row ct-label">运镜${fill}<small>${local ? '快速运镜' : '仅限快速运镜'}</small></div><div class="ct-ratios">${camera}</div></div>
      <div class="ct-row ct-length">时长${fill}
        ${tool('duration:-1', 'Minus', '缩短一秒', shot.seconds <= 2)}<b>${shot.seconds} 秒</b>${tool('duration:1', 'Plus', '延长一秒', shot.seconds >= 8)}
      </div>
      <div class="ct-text">
        <div class="ct-row ct-label"><label for="ct-caption">分镜字幕</label>${fill}<small class="ct-count">${Array.from(shot.caption).length} / 48</small></div>
        <textarea id="ct-caption" ${t ? 'data-cut-draft' : 'data-field="caption"'} rows="3" placeholder="输入本镜字幕" maxlength="48">${esc(shot.caption)}</textarea>
      </div>`
          : ''
      }
      ${!t && s ? shotOptions(s) : ''}
      ${t ? '<small class="ct-explain">替换或插入时，保留本次调整。</small>' : button('go:copy', '编辑发布文案', 'PenLine', 'ct-link')}
      ${fill}
      ${
        t
          ? wrap(
              'single',
              icon(playing ? 'CirclePause' : 'CirclePlay', 18) + (playing ? '暂停' : '试播本镜'),
              'line ct-preview'
            )
          : button('go:video', '去生成视频', 'Video', 'primary', !s)
      }
    </aside>`
  }
  function tape(v, u, s) {
    const shots = v.doc.shots,
      total = sum(shots)
    const segment = (item, i) => {
      const img = imageAt(v, item),
        portion = item.seconds / total
      const count = Math.max(1, Math.round(11 * portion)),
        name = label(v, img)
      const number = two(i + 1),
        narrow = portion < 0.174,
        short = portion < 0.07
      return `<div class="ct-block ${i === u.index ? 'ct-current' : ''} ${narrow ? 'ct-small' : ''} ${short ? 'ct-tiny' : ''}" data-clip="${i}" style="width:${portion * 100}%">
        <div class="ct-strip">
          ${wrap('pick:' + i, '<div class="ct-strip-img">' + Array.from({ length: count }, () => pic(img)).join('') + '</div><b>' + number + (narrow ? '' : '　' + esc(name)) + '</b><i>' + item.seconds + 's</i>', 'ct-pick', '拖动调整顺序 · ' + name)}
          <div class="ct-trim" data-tweak="${i}" title="拖动调整时长"></div>
        </div>
        ${wrap('caption:' + i, narrow ? icon('Type', 14) + (!short ? number : '') : esc(item.caption || '＋ 添加字幕'), 'ct-subitem', '编辑字幕　' + (item.caption || ''))}
      </div>`
    }
    const unit = total <= 12 ? 1 : total <= 22 ? 2 : total <= 44 ? 4 : 8
    const marks = Array.from(
      { length: total + 1 },
      (_, i) =>
        `<span style="left:${(100 * i) / total}%">${i === total || (!(i % unit) && total - i >= unit * 0.65) ? time(i) : ''}</span>`
    ).join('')
    const canNext = u.index + 1 < shots.length
    return `<div class="ct-timeline">
      <div class="ct-row ct-head">
        ${icon('Film', 18)}<h3>分镜</h3><small>${shots.length} 镜</small><i class="ct-rule"></i>
        ${tool('undo', 'Undo2', '撤销 ⌘Z', !ctx.back.length && !ctx.edited)}${tool('redo', 'Redo2', '重做 ⇧⌘Z', !ctx.forward.length)}
        ${tool('left', 'ArrowLeft', '前移镜头', !u.index)}${tool('right', 'ArrowRight', '后移镜头', !canNext)}
        ${tool('remove', 'Trash2', '移除本镜', !s)}
        <div class="ct-row ct-transport">
          ${tool('prev', 'ChevronLeft', '上一镜', !u.index)}
          ${wrap('play', icon(playing ? 'Pause' : 'Play', 15) + (playing ? '暂停' : ctx.trial ? '播放原稿' : ctx.resume ? '继续播放' : '播放全片'), 'ct-play', '空格播放或暂停', !s)}
          ${tool('next', 'ChevronRight', '下一镜', !canNext)}
          <span><b class="ct-now">${stamp(points(v, u.index) + ctx.offset)}</b> / ${stamp(total)}</span>
        </div>
        ${fill}<small class="ct-hint">拖动画面排序　·　拖右边缘调时长</small>
        ${wrap('add', icon('Plus', 15) + '添加镜头', 'line', shots.length >= 9 ? '最多 9 镜' : '从素材选择', shots.length >= 9)}
      </div>
      ${
        total
          ? `<div class="ct-tracks"><div class="ct-names"><div>${icon('Video', 16)}画面</div><div>${icon('Type', 16)}字幕</div></div>
        <div class="ct-track"><div class="ct-ruler" title="拖动播放头">${marks}</div>
        <div class="ct-band">${shots.map(segment).join('')}</div><div class="ct-pin" style="left:${(100 * (points(v, u.index) + ctx.offset)) / total}%"></div></div>
      </div>`
          : '<div class="ct-noshots">镜头添加后会显示在这里</div>'
      }
    </div>`
  }
  function page(v, u) {
    setContext(v, u)
    const s = v.doc.shots[u.index]
    return `<div class="cut-root"><div class="ct-work">${left(v, u, s) + centre(v, u, s) + right(v, u, s)}</div>${tape(v, u, s)}</div>`
  }
  function pause() {
    cancelAnimationFrame(raf)
    playing = ''
    raf = 0
  }
  function paint() {
    const base = view.doc.shots[ui.index],
      candidate = ctx.trial,
      shot = candidate || base
    if (!shot) return
    const p = clamp((candidate ? ctx.trialT : ctx.offset) / shot.seconds, 0, 1)
    // 与 FFmpeg 快速运镜共用缓动曲线，AI 动态模式预览原始用图。
    const phase = Math.cos(Math.PI * p)
    document.querySelectorAll('.cut-root .ct-zoom').forEach((el) => {
      const item = el.closest('.ct-base') ? base : shot
      const camera = cameraOf(item),
        amount =
          item?.camera === undefined && item?.seed != null ? 0.017 + ((item.seed >>> 1) % 12) / 1000 : 0.022
      el.style.transform =
        view.models.selected.videoEngine !== 'local'
          ? 'none'
          : camera === 'pan'
            ? 'translateX(' + 2.2 * phase + '%) scale(1.044)'
            : 'scale(' + (1 + amount + (camera === 'pull' ? amount : -amount) * phase) + ')'
    })
    if (candidate && get('.ct-watch')) {
      get('.ct-watch').textContent = stamp(ctx.trialT) + ' / ' + stamp(shot.seconds)
    }
    if (!base) return
    const t = points(view, ui.index) + ctx.offset,
      pin = get('.ct-pin')
    if (pin) pin.style.left = (t / sum(view.doc.shots)) * 100 + '%'
    const now = get('.ct-now')
    if (now) now.textContent = stamp(t)
  }
  function locate(i, offset = 0) {
    const shots = view.doc.shots
    ui.index = ctx.index = clamp(i, 0, Math.max(0, shots.length - 1))
    ctx.offset = clamp(offset, 0, shots[ui.index]?.seconds || 0)
  }
  function playbackRedraw() {
    const playbackMode = playing
    draw()
    playing = playbackMode
    if (playbackMode) {
      for (const b of document.querySelectorAll(
        '.cut-root [data-cmd="cut:play"],.cut-root [data-cmd="cut:single"]'
      ))
        b.innerHTML = icon(b.classList.contains('ct-play') ? 'Pause' : 'CirclePause', 16) + '暂停'
    }
  }
  function seekTo(t) {
    const shots = view.doc.shots,
      before = ui.index
    let i = 0
    while (i < shots.length - 1 && t >= shots[i].seconds) {
      t -= shots[i].seconds
      i++
    }
    locate(i, t)
    if (before !== i) playbackRedraw()
    paint()
  }
  function tick(now) {
    if (!active || !playing) return
    const shots = view.doc.shots,
      current = shots[ui.index]
    const t = origin + Math.max(0, now - rafStart) / 1000
    const length = playing === 'trial' ? ctx.trial.seconds : playing === 'one' ? current.seconds : sum(shots)
    if (playing === 'trial') ctx.trialT = Math.min(t, length)
    else if (playing === 'one') ctx.offset = Math.min(t, length)
    else seekTo(Math.min(t, length))
    if (t >= length) {
      pause()
      ctx.resume = false
      draw()
      return
    }
    paint()
    raf = requestAnimationFrame(tick)
  }
  function play(one) {
    if (playing) {
      pause()
      draw()
      return
    }
    const item = view.doc.shots[ui.index]
    if (one && ctx.trial) {
      if (ctx.trialT >= ctx.trial.seconds - 0.01) ctx.trialT = 0
      playing = 'trial'
      origin = ctx.trialT
    } else if (one && item) {
      if (ctx.offset >= item.seconds - 0.01) ctx.offset = 0
      playing = 'one'
      origin = ctx.offset
    } else if (item) {
      if (ctx.trial) {
        cancelPreview()
        notify('播放原稿，点击同一素材可继续试看')
      }
      if (!ctx.resume || points(view, ui.index) + ctx.offset >= sum(view.doc.shots) - 0.01) locate(0)
      playing = 'all'
      origin = points(view, ui.index) + ctx.offset
      ctx.resume = true
    } else return
    playbackRedraw()
    rafStart = performance.now()
    raf = requestAnimationFrame(tick)
  }
  async function commit(patch, index = ui.index, offset = ctx.offset) {
    const before = snapshot()
    await changeDoc(patch)
    if (sig(view) !== ctx.commit) {
      keep(ctx.back, before)
      ctx.forward = []
    }
    ctx.commit = sig(view)
    ctx.edited = null
    if (ctx.trial) ctx.drafts.delete(ctx.draftKey)
    cancelPreview()
    locate(index, offset)
    ctx.resume = false
    ui.movie = false
  }
  async function undo(src, dst) {
    const previous = src[src.length - 1]
    if (!previous) return
    const old = snapshot()
    const patch = {}
    if (view.doc.ratio !== previous.ratio) patch.ratio = previous.ratio
    if (clipKey(old.shots) !== clipKey(previous.shots)) patch.shots = previous.shots
    await changeDoc(patch)
    src.pop()
    keep(dst, old)
    cancelPreview()
    ctx.commit = sig(view)
    ctx.edited = null
    ctx.resume = false
    ui.movie = false
    locate(previous.index, previous.off)
  }
  function picker() {
    if (!view.images.length) {
      goto('image')
      draw()
      return
    }
    const box = document.createElement('dialog')
    box.className = 'ct-dialog'
    box.innerHTML =
      '<div class="ct-row"><h3>' +
      (view.doc.shots.length ? '插入到第 ' + two(ui.index + 1) + ' 镜后' : '添加第一镜') +
      '</h3>' +
      fill +
      tool('close', 'X', '关闭') +
      '</div><div class="ct-choices">' +
      view.images
        .slice()
        .reverse()
        .map((x) =>
          wrap(
            'new:' + x.id,
            pic(x) + '<span>' + esc(label(view, x)) + '</span>',
            'ct-thumb',
            '添加 ' + label(view, x),
            x.missing
          )
        )
        .join('') +
      '</div>'
    box.addEventListener('close', () => box.remove())
    box.addEventListener('click', (e) => {
      if (e.target !== box) return
      const r = box.getBoundingClientRect()
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) box.close()
    })
    get('.ct-work').append(box)
    box.showModal()
  }
  async function action(value) {
    if (!active || ui.route !== 'cut') return
    setContext(view, ui)
    const [op, val, num] = value.split(':'),
      index = ui.index,
      shots = copy(view.doc.shots),
      item = shots[index]
    const t = ctx.trial,
      target = Number(val)
    if (op === 'single' || op === 'play') return play(op === 'single')
    const wasPlaying = playing
    pause()
    if (op === 'trial') {
      if (val === item?.imageId) cancelPreview()
      else if (val !== t?.imageId) {
        const key = idFor(index, item, val)
        const saved = ctx.drafts.get(key)
        ctx.trial = saved || { caption: '', seconds: 3, ...item, imageId: val }
        ctx.draftKey = key
        ctx.trialT = 0
        ctx.split = !!item
      }
    } else if (op === 'cancel') {
      ctx.drafts.delete(ctx.draftKey)
      cancelPreview()
    } else if (op === 'diff') ctx.split = !ctx.split
    else if (op === 'cc') ctx.sub = !ctx.sub
    else if (op === 'add') {
      if (wasPlaying) draw()
      picker()
      return
    } else if (op === 'close') {
      get('.ct-dialog')?.close()
      return
    } else if (op === 'apply' && t && item) {
      shots[index] = copy(t)
      await commit({ shots }, index, 0)
      notify('已替换第 ' + two(index + 1) + ' 镜')
    } else if (op === 'new' || (op === 'insert' && t)) {
      if (shots.length >= 9) {
        notify('最多可添加 9 镜')
        return
      }
      const slot = item ? index + 1 : 0
      const next = op === 'insert' ? copy(t) : { imageId: val, seconds: 3, caption: '' }
      shots.splice(slot, 0, next)
      await commit({ shots }, slot, 0)
      notify('已添加第 ' + two(slot + 1) + ' 镜')
    } else if (['pick', 'prev', 'next', 'caption'].includes(op)) {
      const k = op === 'prev' ? index - 1 : op === 'next' ? index + 1 : target
      cancelPreview()
      locate(k)
      ctx.resume = false
    } else if (op === 'ratio') {
      const ratio = val + ':' + num
      if (view.doc.ratio !== ratio) await commit({ ratio })
    } else if (op === 'camera') {
      const chosen = t || item
      if (!chosen || !['push', 'pan', 'pull'].includes(val) || view.models.selected.videoEngine !== 'local')
        return
      if (val === 'push' && chosen.seed == null) delete chosen.camera
      else chosen.camera = val
      if (t) {
        ctx.trialT = 0
        ctx.drafts.set(ctx.draftKey, t)
      } else if (cameraOf(view.doc.shots[index]) !== val) await commit({ shots }, index, 0)
    } else if (op === 'duration') {
      const chosen = t || item
      if (!chosen) return
      chosen.seconds = clamp(chosen.seconds + target, 2, 8)
      if (t) {
        ctx.trialT = 0
        ctx.drafts.set(ctx.draftKey, t)
      } else await commit({ shots })
    } else if (op === 'remove' && item) {
      shots.splice(index, 1)
      await commit({ shots }, index, 0)
      notify('已移除镜头，可撤销恢复')
    } else if (['left', 'right', 'reorder'].includes(op)) {
      const from = op === 'reorder' ? target : index
      const to = op === 'reorder' ? Number(num) : index + (op === 'left' ? -1 : 1)
      if (to !== from && to >= 0 && to < shots.length) {
        shots.splice(to, 0, shots.splice(from, 1)[0])
        await commit({ shots }, to, index === from ? ctx.offset : 0)
      }
    } else if (op === 'trim') {
      shots[target].seconds = clamp(Number(num), 2, 8)
      await commit({ shots }, target, index === target ? ctx.offset : 0)
    } else if (op === 'undo') await undo(ctx.back, ctx.forward)
    else if (op === 'redo') await undo(ctx.forward, ctx.back)
    draw()
    if (op === 'caption') get('#ct-caption')?.focus()
  }
  function handleInput(e) {
    if (!active) return
    const el = e.target
    if (el.matches('.ct-slider')) {
      ctx.divider = Number(el.value)
      get('.ct-frame').style.setProperty('--wipe', ctx.divider + '%')
    }
    if (el.dataset.field === 'narration' && !ctx.edited) ctx.edited = snapshot()
    if (el.id !== 'ct-caption') return
    if (ctx.trial) {
      ctx.trial.caption = el.value
      ctx.drafts.set(ctx.draftKey, ctx.trial)
    } else {
      if (!ctx.edited) ctx.edited = snapshot()
      const previous = get('[data-cmd="cut:undo"]')
      if (previous) previous.disabled = false
      const subtitle = get('.ct-current .ct-subitem')
      if (subtitle && !subtitle.closest('.ct-small')) subtitle.textContent = el.value || '＋ 添加字幕'
    }
    const script = get('.ct-script .ct-sel span') || get('.ct-script .ct-test span')
    if (script) script.textContent = el.value || '暂无字幕'
    const line = get('.ct-sub')
    if (line) {
      line.textContent = el.value
      line.hidden = !el.value
    }
    get('.ct-frame').classList.toggle('ct-withsub', !!el.value)
    get('.ct-count').textContent = Array.from(el.value).length + ' / 48'
  }
  function onFocus(e) {
    if (active && (e.target.id === 'ct-caption' || e.target.dataset.field === 'narration') && playing) {
      pause()
      const p = get('.ct-play'),
        s = get('[data-cmd="cut:single"]')
      if (p) p.innerHTML = icon('Play', 16) + (ctx.trial ? '播放原稿' : ctx.resume ? '继续播放' : '播放全片')
      if (s) s.innerHTML = icon('CirclePlay', 16) + (ctx.trial ? '试播本镜' : '播放本镜')
    }
  }
  const run = (id) => later(() => command('cut:' + id))
  function key(e) {
    if (
      !active ||
      e.isComposing ||
      ui.busy ||
      ui.drawer ||
      document.getElementById('floating')?.hidden === false ||
      get('.ct-dialog') ||
      e.target.closest?.('input,textarea,select,[contenteditable]')
    )
      return
    const id =
      (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z'
        ? e.shiftKey
          ? 'redo'
          : 'undo'
        : e.code === 'Space'
          ? ctx.trial
            ? 'single'
            : 'play'
          : e.key === 'ArrowLeft'
            ? 'prev'
            : e.key === 'ArrowRight'
              ? 'next'
              : e.key === 'Escape' && ctx.trial
                ? 'cancel'
                : ''
    if (id) {
      e.preventDefault()
      if (!e.repeat) run(id)
    }
  }
  function scrub(x) {
    const area = drag.rect
    const t = clamp((x - area.x) / area.width, 0, 1) * sum(view.doc.shots)
    seekTo(t)
    ctx.resume = true
  }
  function start(e) {
    if (!active || e.button || get('.ct-dialog')) return
    const p = e.target.closest('.ct-pick,.ct-trim,.ct-ruler')
    if (!p) return
    skip = false
    const kind = p.matches('.ct-ruler') ? 'seek' : p.matches('.ct-trim') ? 'trim' : 'order'
    const n = Number(p.closest('.ct-block')?.dataset.clip || 0)
    drag = {
      kind,
      n,
      x: e.clientX,
      y: e.clientY,
      rect: get('.ct-track').getBoundingClientRect(),
      initial: view.doc.shots[n].seconds,
      shots: copy(view.doc.shots),
      active: false,
      to: n,
    }
    if (kind === 'seek') {
      if (ctx.edited) {
        drag = null
        run(
          'pick:' +
            view.doc.shots.findIndex(
              (_, i) =>
                points(view, i + 1) >=
                ((e.clientX - p.getBoundingClientRect().x) / p.getBoundingClientRect().width) *
                  sum(view.doc.shots)
            )
        )
        return
      }
      pause()
      cancelPreview()
      ctx.resume = true
      redrawDrag()
      scrub(e.clientX)
    }
  }
  function redrawDrag() {
    const held = drag
    draw()
    drag = held
  }
  function move(e) {
    if (!drag || !active) return
    const d = drag,
      dx = e.clientX - d.x
    if (!d.active && d.kind !== 'seek' && Math.hypot(dx, e.clientY - d.y) < 5) return
    if (!d.active) pause()
    d.active = true
    if (d.kind === 'seek') return scrub(e.clientX)
    const parts = [...document.querySelectorAll('.cut-root .ct-block')]
    if (d.kind === 'order') {
      d.to = parts.findIndex((x) => x.getBoundingClientRect().right > e.clientX)
      if (d.to < 0) d.to = parts.length - 1
      parts.forEach((el, i) => {
        el.classList.toggle('ct-hold', i === d.n)
        el.classList.toggle('ct-target', i === d.to && d.n !== i)
      })
    } else {
      const len = clamp(d.initial + Math.round((dx * sum(view.doc.shots)) / d.rect.width), 2, 8)
      d.shots[d.n].seconds = len
      parts.forEach((el, i) => {
        el.style.width = (d.shots[i].seconds / sum(d.shots)) * 100 + '%'
      })
      parts[d.n].classList.add('ct-adjust')
      parts[d.n].querySelector('.ct-pick i').textContent = len + 's'
    }
  }
  function end(e) {
    if (!drag || !active) return
    const d = drag
    drag = null
    if (d.active) {
      skip = true
      setTimeout(() => (skip = false), 0)
    }
    if (!d.active && d.kind !== 'seek') return
    if (e.type !== 'pointercancel' && e.type !== 'blur') {
      if (d.kind === 'order' && d.to !== d.n) return run('reorder:' + d.n + ':' + d.to)
      if (d.kind === 'trim' && d.shots[d.n].seconds !== d.initial)
        return run('trim:' + d.n + ':' + d.shots[d.n].seconds)
    }
    draw()
  }
  function mount() {
    if (!document.querySelector('.cut-root')) return
    active = true
    paint()
    const a = get('.ct-assets'),
      b = get('.ct-script')
    if (savedScroll.id === view.id) {
      a.scrollTop = savedScroll.tiles
      b.scrollTop = savedScroll.list
      get('.ct-right').scrollTop = savedScroll.right
    }
    const focus = get('.ct-script .ct-sel') || get('.ct-script .ct-test')
    if (focus && b) {
      const outer = b.getBoundingClientRect(),
        inside = focus.getBoundingClientRect()
      if (inside.y < outer.y || inside.bottom > outer.bottom) b.scrollTop += inside.y - outer.y
    }
  }
  function unmount() {
    if (!active) return
    savedScroll = {
      id: view.id,
      tiles: get('.ct-assets')?.scrollTop || 0,
      list: get('.ct-script')?.scrollTop || 0,
      right: get('.ct-right')?.scrollTop || 0,
    }
    active = false
    pause()
    if (!drag || drag.kind !== 'seek') drag = null
  }
  document.addEventListener('input', handleInput)
  document.addEventListener('focusin', onFocus)
  document.addEventListener('keydown', key)
  document.addEventListener('pointerdown', start)
  document.addEventListener('pointermove', move)
  document.addEventListener('pointerup', end)
  document.addEventListener('pointercancel', end)
  document.addEventListener(
    'click',
    (e) => {
      if (skip) {
        skip = false
        e.stopImmediatePropagation()
        e.preventDefault()
      }
    },
    true
  )
  window.addEventListener('blur', end)
  return { page, action, mount, unmount }
})()
function cutPage(v, u) {
  return CutStudio.page(v, u)
}
function cutMount() {
  CutStudio.mount()
}
function cutUnmount() {
  CutStudio.unmount()
}
async function cutCommand(value) {
  return CutStudio.action(value)
}
