const wordmark = `<div class="brand"><svg width="32" height="32" viewBox="0 0 40 40" fill="currentColor"><path d="M2 5h8.5v30H2zM15 5l23 15-23 15zM26 5h12v8z"/></svg>映物</div>`
const allTasks = (v) => v.allJobs || v.jobs
function creationSteps(v) {
  const d = v.doc
  const route = { cut: 'video', map: 'image', out: 'check' }[ui.route] || ui.route
  const stages = [
    ['product', '素材', !v.source.missing],
    ['image', '主图', v.selected && !v.selected.missing && !v.dirtyStyle],
    ['copy', '文案', d.draft.trim() && !v.copyChanged],
    ['video', '短片', v.video],
    ['check', '审核导出', v.pack],
  ]
  const steps = stages
    .map(
      ([target, title, done], i) =>
        `<button data-cmd="go:${target}" class="guideStep ${done ? 'ready' : ''}" ${route === target ? 'aria-current="step"' : ''}>
      <i>${done ? icon('Check', 13) : i + 1}</i>${title}</button>`
    )
    .join('<span></span>')
  const flow = v.draftFlow
  const label = flow?.kind ? `${flow.index + 1}/${flow.total} · ${v.labels.tasks[flow.kind]}` : '一键出初稿'
  const options = v.team
    ? teamButton('assist', '模型设置', 'quiet')
    : deskButton('models', '模型设置', 'Settings2', 'quiet')
  return `<div class="guideBar"><nav aria-label="创作进度">${steps}</nav>
    <div title="使用本机生成主图、文案和短片，再做合规辅助检查。保留已有文案和分镜，需人工审核后导出。">${button(flow?.kind ? 'jobs' : 'firstDraft', label, 'Sparkles', 'guideStart', !flow?.kind && v.jobs.some(activeJob))}</div>
    <div class="spacer"></div>
    ${v.team ? '' : deskButton('batch', ui.batchActive ? '批量生产中' : '批量生产', 'Boxes', 'quiet')}
    ${deskButton('versions', '历史版本', 'History', 'quiet')}${options}</div>`
}
function toolbar(v, changed) {
  if (v.team?.foreign)
    return (
      wordmark +
      '<strong>审核　' +
      esc(v.doc.product.name) +
      '</strong><div class="spacer"></div>' +
      teamButton('inbox', '审核列表') +
      workspaceMenu(v)
    )
  const jobs = allTasks(v).filter(activeJob).length + (ui.batchActive ? 1 : 0)
  const counts = new Map()
  for (const project of v.projects) counts.set(project.name, (counts.get(project.name) || 0) + 1)
  return `${wordmark}<i class="topSep"></i>
 <div class="project"><select id="projects" aria-label="切换商品项目">${v.projects.map((p) => `<option value="${p.id}" ${p.id === v.id ? 'selected' : ''}>${esc(p.name)}${p.id !== v.id && counts.get(p.name) > 1 ? '　' + stampTime(p.modified) : ''}</option>`).join('')}</select>${icon('ChevronDown', 15)}</div>
 ${button('import', '导入商品', 'Plus', 'line importBtn')}<div class="spacer"></div>
 ${workspaceMenu(v)}<div class="savedWrap">${icon('CircleCheck', 15)}<span id="saved">${changed ? '正在保存…' : v.team ? '已存至内网' : '已存至本机'}</span></div>
 <i class="topSep"></i>
 <button data-cmd="jobs" class="quiet jobBtn">${icon('ListTodo', 18)}任务记录${jobs ? '<i></i>' + jobs : ''}</button>
 ${ui.route === 'out' ? button('go:check', '合规辅助检查', 'ShieldCheck', 'line') : button('go:out', '导出作品', 'ArrowUpFromLine', 'primary')}${creationSteps(v)}`
}
function rail(v, u) {
  if (v.team?.foreign)
    return button('go:check', '核对', 'ShieldCheck', '') + button('go:out', '作品', 'FolderOpen', '')
  const hits = rvIssueCount(v)
  return (
    steps
      .map(
        ([id, label, glyph], i) =>
          `${[4, 6].includes(i) ? '<hr>' : ''}<button data-cmd="go:${id}" ${u.route === id ? 'aria-current="page"' : ''} title="${label}　⌘${i + 1}">${icon(glyph, 21)}${label}${id === 'check' && hits ? '<span>' + hits + '</span>' : ''}</button>`
      )
      .join('') + button('guide', '帮助', 'CircleHelp', 'railHelp')
  )
}
const jobFor = (v, key) => v.jobs.find((j) => j.kind === key && activeJob(j))
const runBtn = (v, k, title, ic, cls = 'primary', off = false) => {
  const j = jobFor(v, k)
  return j
    ? button(
        'cancel:' + j.id,
        '取消' +
          {
            ocr: '识别',
            cutout: '抠图',
            analyze: '分析',
            image: '生成',
            video: '生成',
            check: '检查',
            export: '导出',
          }[k],
        'Square',
        'line cancel'
      )
    : button('run:' + k, title, ic, cls, off)
}
function jobBar(v, kind) {
  const j = jobFor(v, kind)
  return j
    ? `<div class="jobStrip">${icon('LoaderCircle', 17)}${v.labels.tasks[kind]}中<progress id="jobProgress" max="1" value="${j.progress}"></progress>${button('jobs', '查看任务', 'ChevronRight', 'link')}</div>`
    : ''
}
const lineHead = (a, b = '') => `<div class="pair groupHeading"><h4>${a}</h4>${b}</div>`
const sourceBox = (v) => `<button class="sourceBox" data-cmd="go:product" title="编辑商品资料">
 <span>${pic(v.cut || v.source)}</span><div><strong>${esc(v.doc.product.name)}</strong><small>${esc(v.doc.product.spec || '商品原图')}${v.cut ? '　·　已抠图' : ''}</small></div>${icon('ChevronRight', 16)}</button>`
const shell = (body, cls = '') => '<div class="desk ' + cls + '">' + body + '</div>'
const settingsCol = (title, body, cta = '', extra = '') =>
  `<section class="params"><div class="panelTop"><h2>${title}</h2>${extra}</div><div class="options">${body}</div>${cta ? '<div class="panelFoot">' + cta + '</div>' : ''}</section>`
const panelTitle = (title, extra = '') => `<div class="panelTop"><h3>${title}</h3>${extra}</div>`
const seg = (key, choices, active) =>
  `<div class="choices">${choices.map(([k, t, ic]) => button(key + ':' + k, t, ic, k === active ? 'chosen' : '')).join('')}</div>`
function cosmeticsFields(v) {
  const p = v.doc.product
  return (
    '<hr><div class="cosFields"><label class="field"><span>商品类别</span><select id="cosCategory"><option value="">请选择类别</option>' +
    v.labels.categories
      .map(
        (c) =>
          '<option value="' +
          c +
          '" ' +
          (p.category === c ? 'selected' : '') +
          '>' +
          ({ 儿童: '儿童普通化妆品', 非化妆品: '非化妆品' }[c] || c + '化妆品') +
          '</option>'
      )
      .join('') +
    '</select></label>' +
    (p.category === '非化妆品'
      ? ''
      : input('product.registration', '注册或备案编号', p.registration, 100, 0, '按注册证或备案表填写') +
        '<details class="deskOptions" data-expand="effectOpen" ' +
        (ui.effectOpen ? 'open' : '') +
        '><summary>备案功效 · 多选' +
        icon('ChevronDown', 14) +
        '</summary><div class="cosEffects">' +
        v.labels.effectOptions
          .map(
            (e) =>
              '<label><input type="checkbox" value="' +
              e +
              '" ' +
              (p.effects?.includes(e) ? 'checked' : '') +
              '><span>' +
              e +
              '</span></label>'
          )
          .join('') +
        '</div></details><p class="note" id="selectedEffects">' +
        esc(p.effects?.join('、') || '尚未选择功效') +
        '</p>' +
        input(
          'product.evidence',
          '功效依据',
          p.evidence,
          1000,
          3,
          '填写试验报告、依据摘要或可核对的材料编号'
        )) +
    '</div>'
  )
}
function materialPage(v, u) {
  const d = v.doc,
    cut = v.cut && !v.cut.missing && !u.original,
    src = cut ? v.cut : v.source,
    guess = v.analysis?.product,
    det = guess?.facts || ''
  const projects = v.projects
    .map(
      (p) =>
        `<button class="matRef ${p.id === v.id ? 'chosen' : ''}" data-cmd="project:${p.id}"><div>${pic(p.source)}</div><span><b>${esc(p.name)}</b><small>${stampTime(p.modified).slice(0, -3)}</small></span>${p.id === v.id ? icon('Check', 16) : ''}</button>`
    )
    .join('')
  return shell(
    `<section class="params">${panelTitle('商品素材', '<small>' + v.projects.length + ' 个项目</small>')}<div class="options matList">${projects}
 <button class="matAdd" data-cmd="import">${icon('Plus', 19)}导入新商品</button>${!v.team && v.projects.filter((p) => p.name.startsWith('澄屿 ')).length < 5 ? `<button class="matAdd" data-cmd="examples">${icon('Sparkles', 19)}载入化妆品示例</button>` : ''}</div>
 <div class="panelFoot">${note('每件商品独立保存原图、文案、镜头与作品。')}</div></section>
 <section class="workstage">${panelTitle(cut ? '透明主体' : '商品原图', (v.cut ? button('toggleSource', u.original ? '查看抠图' : '查看原图', 'Replace', 'quiet') : '') + mini('zoom:source', '放大', 'Expand'))}
 ${assetStrip(v)}<div class="stagePad"><div class="sourceStage">${pic(src)}</div></div>
 <div class="stageActions">${runBtn(v, 'ocr', '识别包装', 'ScanText', 'line') + runBtn(v, 'cutout', v.cut ? '重新抠图' : '主体抠图', 'Scissors', 'line') + button('erase', '手动擦除', '', 'line') + runBtn(v, 'analyze', '分析商品', 'Sparkles', 'line')}</div></section>
 ${settingsCol(
   '商品资料',
   projectTools(v) +
     input('product.name', '商品名称', d.product.name, 60) +
     input('product.spec', '规格', d.product.spec, 80, 0, '容量或尺寸') +
     input('product.facts', '已确认的卖点', d.product.facts, 600, 3, '填写商品实际特点') +
     extraProductFields(d) +
     cosmeticsFields(v) +
     (guess
       ? `<div class="insight">${lineHead(icon('Sparkles', 16) + ' 识别建议', button('facts', '采纳卖点', 'Plus', 'link', !det || d.product.facts.includes(det)))}<p>${esc(v.analysis.category)}　${esc(det)}</p>${button('desk:candidate', '核对识别结果', 'Check', 'link')}</div>`
       : '') +
     '<hr>' +
     input('ocr', '包装文字', d.ocr, 8000, 3, '点击「识别包装」后，在此核对文字') +
     button('addFacts', '添加包装文字至卖点', 'Plus', 'line', !d.ocr.trim()),
   button('go:image', '去生成商品图', 'ArrowRight', 'primary')
 )}`,
    'matDesk'
  )
}
function picPage(v, u) {
  const d = v.doc,
    s = d.style,
    sel = v.selected,
    base = v.cut || v.source,
    gen = d.assist?.image ? 'assist' : v.models.selected.imageEngine,
    ai = gen === 'diffusion' && s.scene !== 'white'
  const tiles = ['water', 'rock', 'shore', 'velvet', 'mist', 'stone', 'beach', 'garden', 'orange', 'white']
    .map((id) => [id, v.labels.scenes[id]])
    .map(
      ([id, label]) =>
        `<button data-cmd="set:scene:${id}" class="sceneTile ${s.scene === id ? 'chosen' : ''}">${id === 'white' ? '<div class="pure"></div>' : '<img src="../media/scenes/' + id + '.jpg" alt="">'}<b>${label}</b>${id === s.scene ? '<i>' + icon('Check', 14) + '</i>' : ''}</button>`
    )
    .join('')
  const params =
    sourceBox(v) +
    `<div class="optGroup">${lineHead(d.assist?.image ? teamMode(v) + ' · 空景模式' : '生成模式', d.assist?.image ? teamButton('assist', '设置', 'link') : ['local', 'diffusion'].includes(gen) ? '' : button('desk:models', gen, 'CloudCheck', 'link'))}${seg(
      'genImage',
      [
        ['local', '背景合成', 'Layers'],
        ['diffusion', 'AI 场景', 'Sparkles'],
        ...(v.team && !d.unreleased ? [['assist', v.team.demo ? '空景演练' : '云端空景', '']] : []),
      ],
      gen
    )}</div>
 <div class="optGroup">${lineHead('场景风格', ai ? button('reseed', '换一组光影', 'RefreshCw', 'link') : '')}<div class="sceneTiles">${tiles}</div></div>
 <div class="optGroup">${lineHead('画面比例')}${group('styleRatio', ['1:1', '3:4', '9:16', '16:9'], s.ratio)}</div>
 ${ai ? input('creative.prompt', '背景补充描述', d.creative.prompt || '', 600, 2, '可用中文，如柔光、浅粉色花瓣、大理石台面') : note(!['local', 'diffusion'].includes(gen) ? '将使用已选云端模型生成图片。' : s.scene === 'white' ? '纯白背景使用本地排版，保留商品主体。' : '使用本地场景素材合成，建议先提取主体。')}
 ${creativeSettings(d)}<details class="addText" ${ui.textOpen ? 'open' : ''}><summary>${icon('Type', 16)} 海报文字 ${s.title || s.subtitle ? '<small>已添加</small>' : ''}${icon('ChevronDown', 16)}</summary>
 ${input('style.title', '标题', s.title, 20, 0, '留空制作纯商品图') + input('style.subtitle', '副标题', s.subtitle, 48, 0, '选填')}</details>`
  const chosen = sel && !v.dirtyStyle
  const detail = sel
    ? `<span class="stageMeta">${esc(sel.label)}<i></i>${sel.style.ratio}</span>`
    : '原始素材'
  const compare = u.compare && sel
  const process = jobBar(v, 'image')
  return shell(
    settingsCol(
      'AI 生图',
      params,
      runBtn(v, 'image', ai ? '生成商品图' : '制作商品图', ai ? 'Sparkles' : 'Layers'),
      button('plan', '摄影方案', 'FileText', 'quiet sm')
    ) +
      `<section class="workstage">
 <div class="stageHead"><strong>${detail}</strong><div class="spacer"></div>${sel ? button('diff', compare ? '退出对照' : '对照原图', 'Columns2', 'quiet ' + (compare ? 'lit' : '')) + mini('reveal:' + sel.id, '在访达中查看', 'FolderOpen') : ''}${mini('zoom:image', '放大预览', 'Expand')}</div>
 <div class="stagePad productPad"><div class="pictureFrame" data-ratio="${sel?.style?.ratio || '1:1'}" style="aspect-ratio:${(sel?.style?.ratio || '1:1').replace(':', '/')}">
 ${pic(sel || base, 'pictureFull')}${compare ? `<div class="imCompare" style="--div:${u.divider || 45}%"><div class="leftHalf">${pic(base)}</div><span>原图</span><span>主图</span><i>${icon('ChevronLeft', 15) + icon('ChevronRight', 15)}</i><input type="range" aria-label="拖动对照商品原图" id="splitImage" min="0" max="100" value="${u.divider || 45}"></div>` : ''}
 </div>${process}</div>
 <div class="stageCaption"><span id="imageLabel" class="${v.dirtyStyle ? 'warn' : ''}">${v.dirtyStyle ? '正在预览上一张主图，新设置待生成' : sel ? (sel.sample ? '示例素材 · 预制场景图' : sel.sceneInfo ? 'AI 生成背景' : '本地合成') + '　·　' + (sel.width || 1080) + ' × ' + (sel.height || 1080) : '设置场景后生成第一张主图'}</span>${button('resetStyle', '恢复设置', 'RotateCcw', 'link resetAction ' + (!v.dirtyStyle ? 'off' : ''))}</div>
 <div class="stageActions">${button('append', '加入分镜', 'Clapperboard', 'line', !chosen || d.shots.length >= 9)}
 ${button('toMovie', '用此图生视频', 'Video', 'line', !chosen)}${button('go:copy', '写配套文案', 'PenLine', 'line')}</div></section>
 <section class="historyRail">${panelTitle('作品集', '<small>' + v.images.length + ' 张</small>')}
 <div class="historyList">${
   v.images
     .map(
       (
         a,
         i
       ) => `<button data-cmd="select:${a.id}" class="workThumb ${a.style.ratio === '16:9' ? 'wideThumb' : ''} ${sel?.id === a.id ? 'chosen' : ''}" title="选为主图">
 <span>${pic(a)}${sel?.id === a.id ? '<i>' + icon('Check', 14) + '</i>' : ''}</span><div><b>${esc(a.label)}</b><small>${a.style.ratio}</small></div></button>`
     )
     .join('') || note('生成的商品图会保存在这里。')
 }</div>
 <div class="panelFoot">${button('desk:images', '选交付图', 'Images', 'quiet')}</div></section>`,
    'imageDesk'
  )
}
function copyPageV4(v) {
  const d = v.doc,
    l = v.labels.platforms,
    r = d.draft,
    shot = d.shots.length
  const params =
    sourceBox(v) +
    `<div class="optGroup">${lineHead('发布平台')}<div class="platformGrid">${[
      'douyin',
      'xiaohongshu',
      'taobao',
      'jd',
    ]
      .map((id) => [id, l[id]])
      .map(([k, n]) => button('platform:' + k, n, '', k === d.platform ? 'chosen' : ''))
      .join('')}</div></div>` +
    input('product.facts', '商品卖点', d.product.facts, 600, 5, '只写已核实的商品特点') +
    `<p id="copyNotice" class="alert" ${v.copyChanged ? '' : 'hidden'}>平台或资料已更改，原稿已保留。</p><div class="modelNote">${icon('Sparkles', 17)} ${d.assist?.compose ? teamMode(v) + ' · 三版候选稿' : v.models.estimates.find((e) => e.kind === 'compose').cloud ? '云端文案模型　方舟' : '本机生成文案'}</div>`
  return shell(
    settingsCol(
      'AI 文案',
      params,
      jobFor(v, 'compose')
        ? button('cancel:' + jobFor(v, 'compose').id, '取消生成', 'X', 'line')
        : button(
            'compose',
            d.assist?.compose ? '生成三版候选稿' : r ? '换一版文案' : '生成文案',
            'Sparkles',
            'primary'
          )
    ) +
      `<section class="copyMiddle">${panelTitle('发布文案', (d.candidates?.length ? teamButton('candidates', '候选稿', 'quiet') : '') + (ui.lastDraft != null ? button('restoreDraft', '切换上一稿', 'History', 'quiet') : '') + button('copyDraft', '复制正文', 'Copy', 'quiet'))}
 <div class="paperArea"><div class="paperBar"><span>${l[d.platform]}</span>${esc(d.product.name)}</div>
 <textarea id="draft" data-field="draft" aria-label="发布文案" maxlength="5000" placeholder="直接写下商品介绍，或点击「生成文案」。">${esc(r)}</textarea>
 <div class="pair"><small id="count">${[...r].length} 字</small>${button('go:check', '检查用词', 'ShieldCheck', 'line')}</div></div>
 <div class="textReuse">${button('title', '首句做海报', 'Type', 'line', !r.trim()) + button('split', '按镜头拆字幕', 'Clapperboard', 'line', !r.trim() || !shot)}</div>
 </section><section class="copyPreview">${panelTitle('图文预览', button('go:image', '换图', 'Images', 'quiet'))}
 <div class="mockPost"><div class="postHead">${pic(v.source)}<b>${esc(d.product.name)}</b></div>
 ${v.selected ? pic(v.selected, 'postImage') : button('go:image', '生成第一张主图', 'ImagePlus', 'line')}<p id="liveText">${esc(r)}</p></div>
 <div class="prevText">${icon('Eye', 15)} 预览仅供排版参考</div></section>`,
    'copyDesk'
  )
}
function moviePlayer(v, video) {
  const cover =
    video.directory && video.frames?.[0]?.first
      ? new URL(
          encodeURIComponent(video.directory) + '/' + encodeURIComponent(video.frames[0].first),
          video.url
        ).href
      : v.images.find((x) => x.id === video.shots?.[0]?.imageId)?.url
  return `<button id="startMovie" aria-label="播放成片" style="aspect-ratio:${video.width}/${video.height}"><img src="${esc(cover)}" alt="短片首帧"><span>${icon('Play', 17)} 播放成片</span></button><video hidden class="videoPlayer" playsinline controls preload="metadata" poster="${esc(cover)}" src="${esc(video.url)}"></video>`
}
function moviePage(v, u) {
  const d = v.doc,
    shots = d.shots,
    n = shots.length,
    ai = v.models.selected.videoEngine === 'motion',
    a = shots[u.index],
    thumb = v.images.find((x) => x.id === a?.imageId)
  const inspect = ai && (v.motionPlan?.blocked || !v.motionPlan?.ready)
  const prepare = ai && v.motionPlan?.missing
  const engine = d.assist?.video
    ? teamMode(v) + ' · 空景视频'
    : ai
      ? '动态背景'
      : v.models.selected.videoEngine === 'agnes'
        ? 'Agnes 云端'
        : '快速运镜'
  const voice = v.models.selected.voice === 'say'
  const config = `<div class="optGroup">${lineHead('生成方式', v.models.selected.videoEngine === 'agnes' ? button('desk:models', 'Agnes', 'CloudCheck', 'link') : '')}<div class="methods">
 ${[
   ['local', 'Move', '快速运镜', '逐镜设置推进、横移或拉远'],
   ['motion', 'Sparkles', 'AI 动态背景', '商品保持清晰，背景生成动态'],
   ...(v.team && !d.unreleased
     ? [['assist', 'Layers', teamMode(v) + ' · 空景视频', '只让空景运动，原商品独立叠加']]
     : []),
 ]
   .map(
     ([m, ic, t, desc]) =>
       `<button data-cmd="videoMode:${m}" class="${(d.assist?.video ? 'assist' : v.models.selected.videoEngine) === m ? 'chosen' : ''}">${icon(ic, 20)}<div><b>${t}</b><small>${desc}</small></div><i></i></button>`
   )
   .join('')}</div>
 ${ai ? motionHint(v) : ''}</div>
 <div class="optGroup">${lineHead('成片画幅', '<small>合成时按画幅排版</small>')}${group('ratio', ['9:16', '1:1', '16:9'], d.ratio)}</div>
 <div class="optGroup">${lineHead('声音')}${seg(
   'voice',
   [
     ['none', '静音', 'VolumeX'],
     ['say', '中文配音', 'Volume2'],
   ],
   voice ? 'say' : 'none'
 )}</div>
 <hr><div class="optGroup">${lineHead('自动分镜', button('go:copy', '编辑文案', 'SquarePen', 'link'))}
 <p class="scriptExcerpt">${esc(d.draft || '先准备图片和文案，再自动拆分镜头。')}</p>
 <div class="pair"><select id="boardCount" aria-label="镜头数量">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => `<option value="${i}" ${(u.count || n || Math.min(9, v.images.length) || 3) === i ? 'selected' : ''}>${i} 镜</option>`).join('')}</select>${button('autoBoard', '生成分镜', 'WandSparkles', 'line', !d.draft.trim() || !v.images.length)}</div></div>`
  const render = !!v.video && u.movie

  return shell(
    settingsCol(
      'AI 视频',
      config,
      runBtn(
        v,
        'video',
        inspect ? '查看待处理镜头' : prepare ? '补齐并生成视频' : v.video ? '重新生成视频' : '生成视频',
        'Video',
        'primary',
        !n
      )
    ) +
      `<section class="workstage movieStage"><div class="stageHead"><strong>${render ? '成片预览' : '镜头预览'}</strong><div class="spacer"></div>
 ${v.video ? button('toggleMovie', render ? '查看分镜' : '播放成片', render ? 'Clapperboard' : 'Play', 'quiet') + mini('open:' + v.video.id, '在播放器中打开', 'Expand') : ''}</div>
 <div class="stagePad">${render ? moviePlayer(v, v.video) : thumb ? `<div class="beforeMovie" style="aspect-ratio:${d.ratio.replace(':', '/')}">${pic(thumb)}${a.caption ? '<b>' + esc(a.caption) + '</b>' : ''}</div>` : button('go:image', '选择商品图', 'ImagePlus', 'line')}
 ${jobBar(v, 'video')}</div>
 <div class="movieMeta">${render ? v.video.width + ' × ' + v.video.height + '　·　' + v.video.fps + ' fps　·　' + (v.video.hasAudio ? '中文配音' : '静音') : '当前为静帧预览　·　' + engine}</div>
 <div class="stageActions">${button('go:cut', '分镜剪辑', 'Clapperboard', 'line') + button('go:check', '合规辅助检查', 'ShieldCheck', 'line')}</div>
 </section><section class="seqList">${panelTitle('镜头顺序', '<small>' + n + ' 镜　' + Number(Number(v.video?.seconds || duration(d)).toFixed(1)) + ' 秒</small>')}
 <div class="sequence">${shots
   .map(
     (
       s,
       i
     ) => `<button data-cmd="peekShot:${i}" class="seqItem ${!render && u.index === i ? 'chosen' : ''}"><span>${String(i + 1).padStart(2, '0')}</span>
 ${pic(v.images.find((x) => x.id === s.imageId))}<div><b>${esc(s.caption || '未设置字幕')}</b><small>${s.seconds} 秒</small></div></button>`
   )
   .join('')}
 ${button('go:image', '从商品图添加', 'Plus', 'matAdd')}</div>
 <div class="panelFoot">${button('go:cut', '调整顺序和时长', 'Scissors', 'line')}</div></section>`,
    'movieDesk'
  )
}
const pages = {
  product: materialPage,
  image: picPage,
  copy: copyPageV4,
  video: moviePage,
  map: (v, u) => mapPage(v, u),
  cut: (v, u) => cutPage(v, u),
  check: (v, u) => checkPage(v, u),
  out: (v, u) => outPage(v, u),
}
