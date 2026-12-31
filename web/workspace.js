// Optional controls stay inside the appropriate editor or the existing task drawer.
const deskButton = (op, label, glyph = '', cls = 'line', disabled = false) =>
  button('desk:' + op, label, glyph, cls, disabled)
const detailsBlock = (key, label, body) =>
  `<details class="deskOptions" data-expand="${key}" ${ui[key] ? 'open' : ''}><summary>${label}${icon('ChevronDown', 14)}</summary><div>${body}</div></details>`
const extraProductFields = (d) =>
  detailsBlock(
    'identityOpen',
    '品牌与售价',
    input('product.brand', '品牌', d.product.brand, 80) +
      input('product.price', '售价', d.product.price, 80, 0, '例如 19.90 元')
  )
const creativeSettings = (d) =>
  detailsBlock(
    'creativeOpen',
    '构图与布光',
    seg(
      'layout',
      [
        ['auto', '自动'],
        ['left', '左'],
        ['center', '中'],
        ['right', '右'],
      ],
      d.creative.layout || 'auto'
    ) +
      input('creative.category', '品类', d.creative.category, 100, 0, '例如 食品 > 饮料') +
      input('creative.lighting', '光线', d.creative.lighting, 100, 0, '例如 柔光、暖光')
  )
function shotOptions(s) {
  const solo = s.narration !== undefined
  return detailsBlock(
    'shotOpen',
    solo ? '独立配音稿' : '配音与单镜重做',
    (solo
      ? input('narration', '独立配音稿', s.narration, 48, 2, '留空时本镜静音')
      : note('配音跟随本镜字幕。')) +
      deskButton('narration', solo ? '恢复跟随字幕' : '单独编辑配音稿', 'Volume2', 'link') +
      deskButton(
        'refreshShot',
        '重做本镜并合成',
        'RefreshCw',
        'line',
        !!jobFor(view, 'video') || !!view.doc.assist?.video || view.models.selected.videoEngine === 'agnes'
      ) +
      (view.models.selected.videoEngine === 'motion'
        ? deskButton('seed', '换一种动态效果', 'Sparkles', 'link')
        : '')
  )
}
function assetStrip(v) {
  return `<div class="assetStrip"><select id="assetChoice" aria-label="切换原始素材">${v.assets.map((a, i) => `<option value="${a.id}" ${v.doc.assetId === a.id ? 'selected' : ''}>${i + 1}　${esc(a.label)}</option>`).join('')}</select>${deskButton('asset', '添加同款素材', 'Plus', 'quiet')}</div>`
}
function drawerTools() {
  return (
    '<div class="deskTools">' +
    deskButton('versions', '历史版本', 'History') +
    (teamWeb ? teamButton('assist', '模型选项') : deskButton('models', '模型设置', 'Settings2')) +
    teamButton('candidates', '候选稿') +
    (teamWeb
      ? teamButton('panel', '团队工作区')
      : deskButton('usage', '用量与费用', 'Clock3') +
        deskButton('batch', ui.batchActive ? '批量生产中' : '批量生产', 'Boxes')) +
    '</div>'
  )
}
const names = {
  posterEngine: '识图与文案',
  imageEngine: '商品图',
  storyEngine: '自动分镜',
  videoEngine: '短片',
  voice: '声音',
  compose: '生成文案',
  storyboard: '自动分镜',
}
const priceLabel = (n) => (n == null ? '待核对' : '¥' + n)
const taskName = (k) => view.labels.tasks[k] || names[k] || k
const optionName = {
  local: '本机',
  ark: '火山方舟',
  diffusion: '本机生成场景',
  motion: '本机生成动态背景',
  none: '静音',
  say: '本机中文配音',
  seedream: 'Seedream',
  grsai: 'GRSAI',
  agnes: 'Agnes',
}
function allowRequest(kind) {
  if (view.team && view.doc.assist?.[kind]) {
    if (view.team.demo) return true
    if (!view.team.policy) throw Error('外部模型未启用，请联系管理员或选择本机模式')
    return confirm(
      kind === 'video'
        ? '将重新生成整片，按镜头分别预留费用。若上次中断，请先核对账单。继续吗？'
        : '将发送必要文字或独立空景至方舟并预留费用，继续吗？'
    )
  }
  const plan = view.models.estimates.find((x) => x.kind === kind)
  if (!plan?.cloud) return true
  if (!plan.enabled) throw Error('云端服务尚未启用，请在顶部模型设置中选择本机模式')
  return confirm(
    taskName(kind) +
      '将把有关图片或文字发送给 ' +
      (optionName[plan.model] || plan.model) +
      '。' +
      (plan.estimateCny == null
        ? '尚未设置估算单价，服务可能收费。'
        : '按设置估算 ' + priceLabel(plan.estimateCny) + '，实际以账单为准。') +
      '继续吗？'
  )
}
const settingRow = (label, control) => `<label class="deskRow"><span>${esc(label)}</span>${control}</label>`
async function showModels() {
  const m = await rpc('models', { id: view.id })
  const rows = Object.entries(m.routes)
    .map(([k, values]) =>
      settingRow(
        names[k],
        `<select data-engine="${k}">${values.map((v) => `<option value="${v}" ${m.selected[k] === v ? 'selected' : ''} ${m.availability[k][v] ? '' : 'disabled'}>${optionName[v]}${m.availability[k][v] ? '' : ' · 未配置'}</option>`).join('')}</select>`
      )
    )
    .join('')
  const voices = [
    ['Serena', '自然女声 · 温柔分享'],
    ['Vivian', '自然女声 · 轻快种草'],
    ['Uncle_Fu', '自然男声 · 沉稳讲解'],
    ['Tingting', '系统旧声音 · 机器感重'],
  ]
  if (!voices.some(([v]) => v === m.selected.voiceName)) voices.push([m.selected.voiceName, m.selected.voiceName])
  const audio = settingRow(
    '配音音色',
    `<select id="deskVoice">${voices.map(([v, label]) => `<option value="${esc(v)}" ${m.selected.voiceName === v ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select>`
  )
  floatDialog(
    '模型设置',
    '<div class="deskForm">' +
      rows +
      audio +
      note(
        '应用于当前项目。白底默认直接排版，小红书文案使用本机模型。换音色后需重新合成短片。云端服务需预先配置，调用前会再次确认。'
      ) +
      deskButton('saveModels', '保存设置', 'Check', 'primary') +
      '</div>'
  )
}
async function showVersions(before) {
  const rows = await rpc('versions', { id: view.id, limit: 30, ...(before ? { before: +before } : {}) })
  const title = '历史版本'
  let html = rows
    .map(
      (r) =>
        `<div class="deskLine"><div><b>v${r.rev}　${esc({ compose: '生成文案', storyboard: '生成分镜', editShot: '编辑镜头', confirmAnalysis: '采纳识别内容', fix: '修订用词', confirmImage: '核对用图', append: '加入分镜', split: '拆分字幕', title: '应用标题', addFacts: '补充卖点' }[r.reason] || r.reason)}</b><small>${stampTime(r.saved)}　${r.shotCount} 镜</small></div>${r.rev === view.rev ? '<small>当前版本</small>' : deskButton('compare:' + r.rev, '对比', 'Columns2', 'quiet')}</div>`
    )
    .join('')
  if (rows.length === 30)
    html += deskButton('versions:' + rows.at(-1).rev, '更早版本', 'ChevronRight', 'quiet')
  if (before) html += deskButton('versions', '回到最新版本', 'ArrowLeft', 'quiet')
  floatDialog(title, html || note('没有更早的记录。'))
}
function versionCard(v) {
  const p = v.doc.product
  return `<article><h3>v${v.rev}　${esc(p.name)}</h3>${v.selected ? pic(v.selected) : ''}${note([p.brand, p.spec, p.price, p.facts].filter(Boolean).join(' · '))}<p>${esc(v.doc.draft)}</p><hr>${v.doc.shots.map((s, i) => note(i + 1 + '　' + s.seconds + ' 秒　' + s.caption + (s.narration != null ? ' / 配音 ' + s.narration : ''))).join('')}</article>`
}
async function compareVersion(rev) {
  const id = view.id,
    now = view.rev
  const previous = await rpc('version', { id, targetRev: rev })
  const diff = await rpc('compare', { id, fromRev: rev, toRev: now })
  const labels = {
    product: '商品资料',
    draft: '文案',
    style: '图片设置',
    selected: '主图',
    assets: '素材',
    platform: '平台',
    shots: '分镜',
    ratio: '视频比例',
    creative: '摄影设置',
    ocr: '包装文字',
    cut: '抠图',
    outputImages: '交付图',
    voice: '声音',
    voiceName: '音色',
    customWords: '自定义词',
    reviewedSnapshots: '用图确认',
    sceneSeed: '光影',
    ...names,
  }
  const fields = [...new Set(diff.changes.map((k) => labels[k]).filter(Boolean))]
  floatDialog(
    '版本对比',
    note(
      (fields.length ? '变更了' + fields.join('、') + '。' : '') +
        '较旧版新增 ' +
        diff.added.length +
        ' 份成果，移出 ' +
        diff.removed.length +
        ' 份。'
    ) +
      '<div class="deskCompare">' +
      versionCard(previous) +
      versionCard(view) +
      '</div>' +
      row(
        deskButton('versions', '版本列表', 'ArrowLeft', 'quiet'),
        deskButton(
          'restore:' + rev + ':' + now,
          '恢复 v' + rev,
          'History',
          'primary',
          view.jobs.some(activeJob)
        )
      ),
    false
  )
}
const rateLabels = {
  'ark.analyze': '方舟 · 每次分析',
  'ark.compose': '方舟 · 每次文案',
  'seedream.image': 'Seedream · 每图',
  'grsai.image': 'GRSAI · 每图',
  'agnes.storyboard': 'Agnes · 每次分镜',
  'agnes.shot': 'Agnes · 每镜',
}
async function showUsage() {
  const { summary: t, records } = await rpc('usage', { id: view.id })
  const line = (r) =>
    `<div class="deskLine"><div><b>${esc(taskName(r.kind))} · ${esc(optionName[r.model] || r.model)}</b><small>v${r.rev}　${jobStatus[r.status]} · ${(r.elapsedMs / 1000).toFixed(1)} 秒 · 复用 ${r.cacheHits || 0}</small></div>${r.cloud && r.status !== 'running' ? deskButton('settle:' + r.id, { estimate: '估算 ', actual: '实付 ', unknown: '' }[r.basis] + priceLabel(r.costCny), '', 'link') : '<small>' + (r.cloud ? '计费中' : '本机') + '</small>'}</div>`
  floatDialog(
    '用量与费用',
    row(
      '<b>' + t.calls + ' 次操作 · ' + t.cloudCalls + ' 次云端</b>',
      deskButton('rates', '估算单价', 'Settings2', 'quiet')
    ) +
      note(
        '已知费用 ' +
          priceLabel(t.knownCny) +
          '，含 ' +
          t.estimated +
          ' 笔估算，另有 ' +
          t.unknownCosts +
          ' 笔待核对。按工作台操作计数，本机不含设备成本。点击云端金额可登记实际账单。'
      ) +
      records.map(line).join('')
  )
}
function trackBatch(b) {
  clearTimeout(ui.batchTimer)
  if (Boolean(ui.batchActive) !== b.busy) {
    ui.batchActive = b.busy
    $('#top').innerHTML = toolbar(view, pending.size)
    mark()
    taskDrawer()
    if (!b.busy && !$('#batchViewer'))
      notify(b.active?.step || '批量任务已结束', b.active?.status === 'failed')
  }
  if (b.busy)
    ui.batchTimer = setTimeout(
      () =>
        later(async () => {
          const info = await rpc('batchStatus')
          if ($('#batchViewer')) showBatch(info)
          else trackBatch(info)
        }),
      1250
    )
}
function previewBatch({ name, token, rows, errors }) {
  ui.batchToken = token
  const summary = name + '　共 ' + rows.length + ' 份方案'
  const warning = errors
    ? errors + ' 份需要修改。保存后请重新选择订单。'
    : '请核对下方商品和本机图片路径，确认后开始生产。'
  const controls = row(
    deskButton('pickBatch', '重新选择', 'FolderOpen'),
    deskButton('confirmBatch', '确认生产 ' + rows.length + ' 份', 'Play', 'primary', !token || !!errors)
  )
  const details = [...rows]
    .sort((a, b) => Number(!!b.errors.length) - Number(!!a.errors.length))
    .map((r) => {
      const heading = [r.line, r.id, r.product].filter(Boolean).join('　')
      const choices = [
        r.platform,
        r.spec,
        r.price,
        r.images ? r.images + ' 张图' : '',
        r.video ? (r.shots ? '镜头用图 ' + r.shots : '自动分镜') : '图文',
      ]
        .filter(Boolean)
        .join('　')
      return (
        '<div class="deskLine"><div><b>' +
        esc(heading) +
        '</b><small>' +
        esc(choices) +
        '</small>' +
        r.files.map((f) => '<small>' + esc(f) + '</small>').join('') +
        r.errors.map((m) => note(m, true)).join('') +
        r.warnings.map((m) => note('请核对　' + m)).join('') +
        '</div></div>'
      )
    })
    .join('')
  floatDialog(
    '订单预览',
    '<div id="batchPreview" class="deskForm"><div class="deskLine"><div><b>' +
      esc(summary) +
      '</b></div></div>' +
      note(warning, !!errors) +
      controls +
      '<div id="batchRows" style="max-height:42vh;overflow:auto;overflow-wrap:anywhere;user-select:text;-webkit-user-select:text" tabindex="0" aria-label="订单明细">' +
      details +
      '</div>' +
      deskButton('batch', '返回批量记录', '', 'quiet') +
      '</div>'
  )
}
function showBatch(b) {
  trackBatch(b)
  const host = $('#batchViewer')
  const status = b.active ? note(b.active.name + '　' + b.active.step, b.active.status === 'failed') : ''
  const controls = row(
    deskButton('pickBatch', '选择 Excel 或 JSON', 'FolderOpen', 'primary', b.busy),
    b.busy
      ? deskButton('stopBatch', '取消批次', 'Square', 'line', b.active?.status === 'stopping')
      : deskButton('demoBatch', '运行内置示例', 'Play', 'line')
  )
  const list = b.records
    .map(
      (r, i) =>
        `<div class="deskLine"><div><b>${esc(
          r.folder
            .split('/')
            .pop()
            .replace(/-[a-f0-9]{12}$/, '')
        )} · ${r.totals.done}/${r.totals.total} 完成</b><small>${stampTime(r.updatedAt)}　复用 ${r.totals.skipped}　失败 ${r.totals.failed}</small></div>${deskButton('locateBatch:' + i, '查看文件', 'FolderOpen', 'quiet')}</div>${r.entries
          .filter((x) => x.error)
          .map(
            (x) =>
              note([x.id, x.product, x.variant, x.step, x.error].filter(Boolean).join('　'), true) +
              (!x.redoId
                ? ''
                : r.ready
                  ? deskButton('redoBatch:' + i + ':' + x.redoId, '重做该行', 'Play', 'line', b.busy)
                  : note('请重新选择原订单续跑核对，再单独重做。'))
          )
          .join('')}`
    )
    .join('')
  ui.batchFolders = b.records.map((r) => r.folder)
  const body =
    note(
      '仅在本机生产。先预览订单，再确认生产。重新选择同一路径的订单可续跑，修改后的方案另存。退出应用会中断任务。'
    ) +
    controls +
    deskButton('batchTemplate', '在访达中定位 Excel 模板', 'FolderOpen', 'quiet') +
    status +
    list
  if (!host) floatDialog('批量生产', '<div id="batchViewer" class="deskForm">' + body + '</div>')
  else host.innerHTML = body
}
async function deskCommand(value) {
  const [op, id, version] = value.split(':')
  const d = view.doc
  const save = (patch) => mutation('change', { patch })
  const editShot = (patch) => mutation('action', { action: 'editShot', index: ui.index, patch })
  const finish = () => {
    closeDialog()
    draw(true)
  }
  if (ui.drawer) {
    ui.drawer = false
    taskDrawer()
  }
  switch (op) {
    case 'asset': {
      const file = await rpc('native.pick')
      if (!file) return
      await mutation('addAsset', { file })
      await save({ assetId: view.assets.at(-1).id })
      ui.original = true
      break
    }
    case 'chooseAsset':
      await save({ assetId: id })
      ui.original = false
      break
    case 'images':
      return floatDialog(
        '附加交付图片',
        note('主图和分镜用图会自动交付，其余图片可多选。') +
          '<div class="deskPicks">' +
          view.images
            .map(
              (a) =>
                `<label><input type="checkbox" value="${a.id}" ${d.outputImages.includes(a.id) ? 'checked' : ''} ${a.missing && !d.outputImages.includes(a.id) ? 'disabled' : ''}>${pic(a)}<span>${esc(a.label)}<small>${a.style.ratio}</small></span></label>`
            )
            .join('') +
          '</div>' +
          deskButton('chooseImages', '保存选择', 'Check', 'primary')
      )
    case 'chooseImages':
      await save({
        outputImages: [...document.querySelectorAll('.deskPicks input:checked')].map((x) => x.value),
      })
      break
    case 'candidate': {
      const fields = { ...view.analysis.product, category: view.analysis.category }
      return floatDialog(
        '核对识别结果',
        '<div class="deskForm" id="candidate" data-ref="' +
          view.analysisId +
          '">' +
          note('勾选要采用的字段，未勾选的内容保持原样。') +
          Object.entries({ name: '品名', spec: '规格', facts: '卖点', category: '品类' })
            .filter(([k]) => fields[k])
            .map(
              ([k, label]) =>
                `<label class="deskPick"><input type="checkbox" value="${k}"><span>${label}　${esc(fields[k])}</span></label>`
            )
            .join('') +
          deskButton('accept', '采纳选中内容', 'Check', 'primary') +
          '</div>'
      )
    }
    case 'accept':
      await mutation('action', {
        action: 'confirmAnalysis',
        analysisId: $('#candidate').dataset.ref,
        fields: [...document.querySelectorAll('#candidate input:checked')].map((i) => i.value),
      })
      break
    case 'narration':
      ui.shotOpen = true
      await editShot({
        narration: d.shots[ui.index].narration === undefined ? d.shots[ui.index].caption : null,
      })
      break
    case 'seed':
      await editShot({ seed: crypto.getRandomValues(new Uint32Array(1))[0] })
      notify('本镜效果已更换，重做后查看变化')
      break
    case 'refreshShot':
      if (
        view.models.selected.videoEngine === 'motion' &&
        (view.motionPlan?.missing || view.motionPlan?.blocked)
      )
        return motionCommand('plan:' + ui.index)
      if (allowRequest('video')) {
        await mutation('run', { kind: 'video', refresh: { shots: [ui.index] } })
        goto('video')
      }
      break
    case 'models':
      return showModels()
    case 'saveModels': {
      const patch = {}
      for (const el of document.querySelectorAll('[data-engine]'))
        if (el.value !== view.models.selected[el.dataset.engine]) patch[el.dataset.engine] = el.value
      if ($('#deskVoice').value !== view.models.selected.voiceName) patch.voiceName = $('#deskVoice').value
      await mutation('configureModels', { patch })
      break
    }
    case 'versions':
      return showVersions(id)
    case 'compare':
      return compareVersion(+id)
    case 'restore':
      if (+version !== view.rev) throw Error('当前版本已变化，请重新对比')
      if (!confirm('恢复到 v' + id + '？将保留现在的内容并新增一个版本。')) return
      await mutation('restore', { targetRev: +id })
      resetProjectState()
      ui.index = 0
      goto(view.video ? 'video' : view.selected ? 'image' : 'product')
      notify('已恢复为新版本 v' + view.rev)
      break
    case 'usage':
      return showUsage()
    case 'rates':
      return floatDialog(
        '估算单价 · 人民币元',
        '<div class="deskForm">' +
          note('设置适用于本资料库的新任务。留空即待核对。') +
          Object.entries(rateLabels)
            .map(([key, name]) =>
              settingRow(
                name,
                `<input type="number" min="0" max="1000000" step="0.000001" data-rate="${key}" placeholder="待核对" value="${view.models.rates[key] ?? ''}">`
              )
            )
            .join('') +
          deskButton('saveRates', '保存单价', 'Check', 'primary') +
          '</div>'
      )
    case 'saveRates': {
      const inputs = [...document.querySelectorAll('[data-rate]')]
      if (inputs.some((x) => !x.reportValidity())) return
      await rpc('setRates', {
        rates: Object.fromEntries(
          inputs.map((x) => [x.dataset.rate, x.value === '' ? null : x.valueAsNumber])
        ),
      })
      view = await rpc('get', { id: view.id })
      return showUsage()
    }
    case 'settle':
      return floatDialog(
        '核对云端账单',
        settingRow(
          '实际总额（元）',
          '<input id="paid" required type="number" step="0.000001" min="0" max="1000000">'
        ) + deskButton('paid:' + id, '登记金额', 'Check', 'primary')
      )
    case 'paid':
      if ($('#paid').reportValidity()) {
        await rpc('settleUsage', { id: view.id, usageId: id, costCny: $('#paid').valueAsNumber })
        return showUsage()
      }
      return
    case 'batch':
      ui.batchToken = null
      return showBatch(await rpc('batchStatus'))
    case 'batchTemplate':
      return rpc('native.reveal', { path: await rpc('batchTemplate') })
    case 'pickBatch': {
      const file = await rpc('native.pickOrder')
      if (!file) return
      ui.batchToken = null
      try {
        let preview
        await busyWork('正在核对订单和本机图片', async () => {
          preview = await rpc('batchPreview', { file })
        })
        return previewBatch(preview)
      } catch (error) {
        showBatch(await rpc('batchStatus'))
        throw error
      }
    }
    case 'confirmBatch': {
      const token = ui.batchToken
      if (!token) return
      ui.batchToken = null
      try {
        let status
        await busyWork('正在复核订单', async () => {
          status = await rpc('batchStart', { token })
        })
        return showBatch(status)
      } catch (error) {
        showBatch(await rpc('batchStatus'))
        throw error
      }
    }
    case 'redoBatch':
      if (!confirm('只重做这一行？原交付目录和改过的文件都会保留，新作品另存。')) return
      return showBatch(await rpc('batchRedo', { folder: ui.batchFolders[+id], redoId: version }))
    case 'demoBatch':
      return showBatch(await rpc('batchDemo'))
    case 'stopBatch':
      return showBatch(await rpc('batchCancel'))
    case 'locateBatch':
      return rpc('native.reveal', { path: ui.batchFolders[+id] })
    default:
      throw Error('操作不可用')
  }
  finish()
}
document.addEventListener('change', (e) => {
  if (e.target.id === 'assetChoice') {
    const key = e.target.value
    later(() => command('desk:chooseAsset:' + key))
  }
})
