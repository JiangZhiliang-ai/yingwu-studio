// This is a preview of the exact saved shot list. Nothing is rendered until
// the user accepts the plan, and the queue checks the token again on submit.
function motionHint(v) {
  const p = v.motionPlan
  if (!p || !p.shots.length) return ''
  const message = p.blocked
    ? p.blocked + ' 镜用图缺失'
    : !p.ready
      ? '动态模型未就绪'
      : p.missing
        ? p.missing + ' 镜需补齐 ' + p.prepare + ' 张用图的分层'
        : '全部镜头已具备前景和背景'
  return '<div class="motionHint">' + message + button('motion:plan', '逐镜查看', '', 'link') + '</div>'
}

function motionDialog(v, index) {
  const p = v.motionPlan
  const titles = {
    ready: '已有分层',
    reuse: '沿用已有分层',
    missing: '用图已移走',
    prepare: '补齐前景与背景',
  }
  const rows = p.shots
    .map((s) => {
      const img = v.images.find((a) => a.id === s.imageId)
      const action =
        s.status === 'prepare' && s.index !== s.first ? '与第 ' + (s.first + 1) + ' 镜共用' : titles[s.status]
      const detail = s.white && s.status !== 'missing' ? '白底 · 浅色海岛柔光' : img?.label || '商品图'
      return (
        '<div class="motionRow">' +
        (img && !img.missing ? pic(img) : icon('Image', 26)) +
        '<span>第 ' +
        (s.index + 1) +
        ' 镜<small>' +
        esc(detail) +
        '</small></span><span class="motionState ' +
        s.status +
        '">' +
        action +
        '</span>' +
        (s.status === 'missing' ? button('editShot:' + s.index, '换图', 'ArrowUpRight', 'link') : '') +
        '</div>'
      )
    })
    .join('')
  const estimate = p.shots.length + ' 镜 · 计划 ' + p.seconds + ' 秒 · 需补 ' + p.prepare + ' 张图'
  const message = p.blocked
    ? '请先恢复缺失文件或替换用图。'
    : !p.ready
      ? '请安装本机动态模型，或改用快速运镜。'
      : '本机处理，外部费用 ¥0。预计最多生成 ' + p.maxMotion + ' 组动态背景，已有缓存可减少计算。'
  const white = p.shots.some((s) => s.white && s.status === 'prepare')
  const reason = p.prepare
    ? (white ? '白底图将使用内置海岛空景，叠回浅白底色，背景会出现海浪和天光。' : '') +
      '从镜头用图保留静止商品和标题，仅生成背景动态。原图、分镜不变，请核对包装边缘与文字。'
    : '保留现有商品前景，只处理需要更新的镜头。'
  const cta =
    p.blocked || !p.ready
      ? button('dismiss', '知道了', '', 'line')
      : button('dismiss', '取消', '', 'line') +
        button(
          'motion:confirm:' + v.rev + ':' + p.token + ':' + (index ?? ''),
          index != null ? '确认重做并合成' : p.prepare ? '确认补齐并生成' : '生成视频',
          'Video',
          'primary',
          !!jobFor(v, 'video')
        )
  floatDialog(
    '动态背景预检',
    '<div class="motionPlan"><b>' +
      estimate +
      '</b>' +
      note(message, !!p.blocked || !p.ready) +
      '<div class="motionRows">' +
      rows +
      '</div>' +
      (!p.blocked && p.ready ? note(reason) : '') +
      '<div class="motionActions">' +
      cta +
      '</div></div>'
  )
}

async function motionCommand(value) {
  const [op, arg, token, requested] = value.split(':')
  if (view.models.selected.videoEngine !== 'motion') throw Error('请先选择 AI 动态背景')
  if (op === 'plan') {
    view = await rpc('get', { id: view.id })
    if (!view.motionPlan?.shots.length) throw Error('请先添加镜头')
    return motionDialog(view, arg == null ? undefined : Number(arg))
  }
  if (op !== 'confirm') return
  if (+arg !== view.rev || token !== view.motionPlan?.token) {
    closeDialog()
    throw Error('分镜已变化，请重新核对')
  }
  const refresh = view.motionPlan.missing ? { prepareMotion: token } : {}
  if (requested) refresh.shots = [Number(requested)]
  closeDialog()
  await mutation('run', { kind: 'video', refresh })
  goto('video')
  draw()
}
