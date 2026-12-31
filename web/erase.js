async function editSubject() {
  const source = view.cut || view.source
  const binding = { id: view.id, rev: view.rev, assetId: view.doc.assetId }
  const img = new Image()
  img.src = source.url
  await img.decode()
  floatDialog(
    '擦除背景残留',
    '<div class="maskBoard"><canvas id="maskEdit"></canvas></div><div class="maskTools"><label>笔刷大小 <input id="maskSize" type="range" min="1" max="30" value="6"></label><button id="maskUndo" class="line">撤销一笔</button><button id="maskSave" class="primary">保存新主体</button></div>' +
      note('原图会保留。保存后请重新制作商品图，并替换分镜或附加图中的旧图。'),
    false
  )
  const c = $('#maskEdit'),
    ctx = c.getContext('2d'),
    strokes = []
  c.width = img.naturalWidth
  c.height = img.naturalHeight
  const unit = Math.min(c.width, c.height)
  const drawStroke = (s) => {
    ctx.globalCompositeOperation = 'destination-out'
    ctx.lineWidth = s.size * unit
    ctx.lineCap = ctx.lineJoin = 'round'
    ctx.beginPath()
    const p = s.points[0]
    ctx.moveTo(p[0] * c.width, p[1] * c.height)
    for (const [x, y] of s.points) ctx.lineTo(x * c.width, y * c.height)
    ctx.stroke()
  }
  function redraw() {
    ctx.clearRect(0, 0, c.width, c.height)
    ctx.globalCompositeOperation = 'source-over'
    ctx.drawImage(img, 0, 0)
    strokes.forEach(drawStroke)
    $('#maskSave').disabled = $('#maskUndo').disabled = !strokes.length
  }
  redraw()
  const point = (e) => {
    const r = c.getBoundingClientRect(),
      clip = (x) => Math.min(1, Math.max(0, x))
    return [clip((e.clientX - r.left) / r.width), clip((e.clientY - r.top) / r.height)]
  }
  c.onpointerdown = (e) => {
    if (e.button !== 0 || !e.isPrimary) return
    c.setPointerCapture(e.pointerId)
    strokes.push({ size: Number($('#maskSize').value) / 100, points: [point(e)] })
    redraw()
  }
  c.onpointermove = (e) => {
    if (!c.hasPointerCapture(e.pointerId)) return
    const s = strokes.at(-1)
    s.points.push(point(e))
    drawStroke({ ...s, points: s.points.slice(-2) })
  }
  $('#maskUndo').onclick = () => {
    strokes.pop()
    redraw()
  }
  $('#maskSave').onclick = () =>
    later(async () => {
      if (view.id !== binding.id || view.rev !== binding.rev)
        throw Error('素材版本已更新，请重新打开擦除工具')
      view = await rpc('erase', { ...binding, strokes })
      ui.original = false
      closeDialog()
      draw(true)
      notify('已保存新主体，请重新制图并替换引用的旧图')
    })
}
