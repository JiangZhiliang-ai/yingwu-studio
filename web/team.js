// The desktop bridge is injected by WebKit. HTTP workspaces use cookie sessions.
const teamWeb = ['http:', 'https:'].includes(location.protocol)
let account,
  reviewOwner = null
const roleTitles = { maker: '制作', reviewer: '审核放行', admin: '管理员' }
const teamButton = (cmd, label, cls = 'line', off = false) => button('team:' + cmd, label, '', cls, off)
const teamMode = (v) => (v.team?.demo ? '本机演练' : '方舟')
async function postTeam(path, data, headers = {}) {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'X-Yingwu': '1', 'Content-Type': 'application/json', ...headers },
    body: data instanceof File ? data : JSON.stringify(data),
  })
  const x = await res.json()
  if (x.error) {
    if (x.error.code === 'LOGIN' && account) location.reload()
    throw Object.assign(Error(x.error.message), x.error)
  }
  return x.result
}
async function webRpc(method, params = {}) {
  if (method === 'native.pick') {
    const el = document.createElement('input')
    el.type = 'file'
    el.accept = '.png,.jpg,.jpeg,.webp'
    const file = await new Promise((resolve) => {
      el.onchange = () => resolve(el.files[0])
      el.oncancel = () => resolve(null)
      el.click()
    })
    if (!file) return null
    if (file.size > 50 * 1024 * 1024) throw Error('请使用 50 MB 以内的图片')
    return postTeam('/upload', file, { 'X-Name': encodeURIComponent(file.name), 'Content-Type': file.type })
  }
  if (method === 'native.copy') return navigator.clipboard.writeText(params.text)
  if (method === 'native.open' || method === 'native.reveal') {
    const url = new URL(params.path)
    if (url.origin !== location.origin) throw Error('文件不在当前服务')
    if (url.pathname.startsWith('/download/')) url.pathname = url.pathname.split('/').slice(0, 5).join('/')
    const a = document.createElement('a')
    a.href = url.href
    a.download = ''
    a.click()
    return
  }
  if (method.startsWith('native.')) throw Error('此操作仅限桌面工作台')
  if (reviewOwner && !['inbox', 'dashboard'].includes(method)) params = { ...params, owner: reviewOwner }
  return postTeam('/rpc', { method, params })
}
if (teamWeb) window.rpc = webRpc
function loginBox(first, demo) {
  document.body.classList.add('landing')
  $('#main').innerHTML =
    `<section class="signin"><div class="sceneCover"><div>${wordmark}</div><div><h1>商品创作工作台</h1><p>从商品原图到团队审核与交付</p></div></div>
 <form id="signIn"><h2>${first ? '创建首位管理员' : '登录工作台'}</h2><p>${first ? '管理员可在团队设置中添加制作和审核账号。' : '使用团队分配的账号和密码。'}</p>
 <label>账号<input id="loginName" required minlength="2" maxlength="32" autocomplete="username"></label>
 <label>密码<input type="password" id="loginPassword" required minlength="12" maxlength="128" autocomplete="${first ? 'new-password' : 'current-password'}" placeholder="至少 12 位"></label>
 <button class="primary" type="submit">${first ? '创建并进入' : '登录'}</button><p id="loginError" role="alert"></p><small>${demo ? '本机演练模式 · 外部模型调用已关闭' : '团队内网版'}</small></form></section>`
  $('#signIn').onsubmit = async (e) => {
    e.preventDefault()
    const submit = $('#signIn button')
    submit.disabled = true
    try {
      await postTeam(first ? '/setup' : '/login', {
        name: $('#loginName').value.trim(),
        password: $('#loginPassword').value,
      })
      location.reload()
    } catch (error) {
      $('#loginError').textContent = error.message
      submit.disabled = false
    }
  }
}
async function teamBoot() {
  if (!teamWeb) return rpc('boot')
  const session = await (await fetch('/session')).json()
  if (!session.user) {
    loginBox(session.first, session.demo)
    return null
  }
  account = session.user
  if (account.role === 'reviewer') {
    await inbox(true)
    return null
  }
  return rpc('boot')
}
async function inbox(home = false) {
  const list = await rpc('inbox')
  const body = `<div class="teamSheet">${list.map((t) => `<div class="tLine"><div><b>${esc(t.name)}</b><small>${esc(t.maker)}　v${t.rev}　${stampTime(t.time)}</small></div>${teamButton('inspect:' + t.owner + ':' + t.id, t.status === 'pending' ? '核对并放行' : '查看已放行', t.status === 'pending' ? 'primary' : 'line')}</div>`).join('') || note('暂时没有待审核的作品。制作人提交后，点击刷新即可查看。')}${teamButton('inbox', '刷新列表')}</div>`
  if (home) {
    document.body.classList.add('landing')
    $('#main').innerHTML =
      `<section class="inbox"><div class="tLine">${wordmark}${teamButton('logout', '退出登录')}</div><h2>团队审核</h2>${body}</section>`
  } else floatDialog('团队审核', body)
}
function workspaceMenu(v) {
  const a = v.team
  if (!a) return ''
  return teamButton(
    'panel',
    (a.foreign ? '审核工作区' : a.name + ' · ' + roleTitles[a.role]) + (a.demo ? ' · 演练' : ''),
    'quiet'
  )
}
function workflowBar(v) {
  const a = v.team
  if (!a) return ''
  const t = a.ticket
  const status = t?.status
  if (a.foreign) {
    return `<div class="teamSheet">${note(status === 'approved' ? '已独立放行' : '请逐条核实用词，检查原图、视频及证明材料。')}${teamButton('profile', '查看商品资料')}${status === 'pending' ? teamButton('verdict', '填写放行意见', 'primary') : ''}${teamButton('return', '退回修改')}</div>`
  }
  if (v.report?.semantic?.status === 'failed') return note('未完成审核。' + v.report.semantic.message, true)
  if (!v.report) return ''
  return `<div class="teamSheet">${status === 'approved' ? note('审核员已放行。' + (t.note || '')) : status === 'pending' ? note('等待其他同事审核，修改作品后需要重新提交。') : status === 'returned' ? note('已退回。' + t.note, true) : ''}${!status || status === 'returned' ? teamButton('submitReview', '提交独立审核', 'line', !!v.report.missing?.length) : teamButton('refresh', '刷新审核状态')}${status === 'pending' ? teamButton('withdraw', '撤回申请', 'quiet') : ''}</div>`
}
function projectTools(v) {
  const d = v.doc
  return `<div class="protection">${teamButton('privacy', d.unreleased ? '未上市新品 · 已保护' : '未上市新品 · 关闭', d.unreleased ? 'on' : 'line')}${teamButton('files', '管理素材与项目', 'quiet')}</div>`
}
function candidateDialog() {
  const items = view.doc.candidates || []
  const blocks = items.flatMap((x) =>
    (x.choices || [x]).map((c, i) => {
      const text = c.draft || c.shots.map((s, k) => k + 1 + '　' + s.caption).join('\n')
      return `<article class="candidate"><div class="tLine"><b>${esc(c.label || view.labels.tasks[x.kind])}　${esc(c.result || '')}</b>${teamButton('adopt:' + x.id + ':' + i, '采用此稿', 'line', c.result === '未完成审核')}</div><p>${esc(text)}</p>${(c.hits || []).map((h) => note(h.word + ' · ' + h.reason, true)).join('')}<small>${esc(x.engine)}　${stampTime(x.created)}</small></article>`
    })
  )
  floatDialog(
    '候选稿',
    `<div class="teamSheet">${note('采用后请按当前商品与平台重新检查。')}${blocks.join('') || note('完成文案或分镜任务后，结果会保留在这里。')}</div>`
  )
}
async function adminPanel(tab = 'members') {
  const { users, policy: p, logs, providers } = await rpc('dashboard')
  const money = (id, value, placeholder = '元') =>
    `<input id="${id}" type="number" min="0" max="1000000" step="0.000001" placeholder="${placeholder}" value="${value ?? ''}">`
  const titles = { members: '成员与权限', cloud: '模型与费用', audit: '操作记录' }
  let body = ''
  if (tab === 'members') {
    body = `<div class="tForm"><label>账号<input id="memberName" maxlength="32"></label><label>初始密码<input id="memberPassword" type="password" autocomplete="new-password" placeholder="至少 12 位"></label><label>角色<select id="memberRole"><option value="maker">制作</option><option value="reviewer">审核放行</option><option value="admin">管理员</option></select></label>${teamButton('add', '添加账号', 'primary')}</div>
   <div class="tLine"><b>成员</b><small>已预留 ¥${users.reduce((sum, x) => sum + x.spent, 0).toFixed(3)}　/　每日总额 ¥${p.limit}</small></div>
   ${users.map((u) => `<div class="tLine"><div><b>${esc(u.name)}　${roleTitles[u.role]}</b><small>今日已预留 ¥${u.spent} ${u.disabled ? ' · 已停用' : ''}</small></div>${u.id === account.id ? note('当前账号 · 使用默认每人限额') : `<label>每日限额 ${money('cap-' + u.id, u.cap, '跟随默认')}</label>${teamButton('user:' + u.id + ':' + u.disabled, '保存额度')}${teamButton('user:' + u.id + ':' + Number(!u.disabled), u.disabled ? '启用' : '停用')}`}</div>`).join('')}
   ${note('已预留 ' + providers.join('、') + ' 的账号绑定字段。当前使用账号密码登录。')}`
  } else if (tab === 'cloud') {
    body = `<div class="teamSheet">${note(p.allowed ? '按管理员设定金额预留预算。请求异常仍保留额度，请核对服务商账单。' : '本次只在本机演练。模型接口已关闭，演练无需密钥，不会产生服务商费用。')}
   <label>方舟 API 密钥<input type="password" id="providerKey" autocomplete="new-password" placeholder="${p.keySet ? '已保存，留空维持原值' : '仅在开启外部服务后填写'}" ${p.allowed ? '' : 'disabled'}></label>
   <div class="tLine"><label>团队每日总额（元）${money('daily', p.limit)}</label><label>默认每人每日上限（元）${money('perUser', p.perUser)}</label></div>
   ${[
     ['text', '文案与复核', '每次'],
     ['image', '空景图', '每张'],
     ['video', '空景视频', '每秒'],
   ]
     .map(
       ([k, n, r]) =>
         `<div class="tLine"><label>${n}<input id="model-${k}" value="${esc(p.models[k])}"></label><label>${r}预留（元）${money('rate-' + k, p.costs[k])}</label></div>`
     )
     .join('')}
   ${note('三版文案含编排和检查两次请求。短片每镜至少按 4 秒预留。未上市新品仅在本机运行。')}
   <label><select id="enableCloud"><option value="0">外部调用关闭</option><option value="1" ${p.enabled ? 'selected' : ''} ${p.allowed ? '' : 'disabled'}>启用外部调用</option></select></label>
   ${teamButton('savePolicy', '保存模型与限额', 'primary')}${p.keySet ? teamButton('clearKey', '移除密钥并停用') : ''}</div>`
  } else
    body = logs
      .map(
        (x) =>
          `<div class="tLine"><small>${stampTime(x.time)}</small><b>${esc(x.actor)}</b><span>${esc(x.operation)}　${esc(x.detail)}</span><small>${esc(x.status)}　${esc(x.pid.slice(0, 8))}</small></div>`
      )
      .join('')
  floatDialog(
    '团队管理',
    `<div class="teamSheet"><div class="tTabs">${Object.keys(titles)
      .map((k) => teamButton('admin:' + k, titles[k], k === tab ? 'chosen' : 'quiet'))
      .join('')}</div>${body}</div>`,
    false
  )
}
async function teamCommand(code) {
  const [op, id, extra] = code.split(':')
  if (op === 'logout') {
    await postTeam('/logout', {})
    location.reload()
    return
  }
  if (op === 'inbox') return inbox(!view)
  if (op === 'inspect' || op === 'back') {
    const result = op === 'back' ? await webRpc('boot') : await webRpc('get', { owner: id, id: extra })
    reviewOwner = op === 'back' ? null : id
    document.body.classList.remove('landing')
    resetProjectState()
    view = result
    goto(reviewOwner ? 'check' : 'product')
    draw()
    return
  }
  if (op === 'panel') {
    const t = view.team
    return floatDialog(
      account.name + ' · ' + roleTitles[account.role],
      `<div class="teamSheet">
  ${note(t.demo ? '演练模式只使用本机资源。' : '模型按管理员配置启用。')}
  ${!t.foreign ? teamButton('assist', '模型选项') : account.role === 'admin' ? teamButton('back', '返回我的项目') : ''}
  ${account.role !== 'maker' ? teamButton('inbox', '团队审核') : ''}
  ${account.role === 'admin' ? teamButton('admin:members', '团队管理') : ''}
  ${teamButton('logout', '退出登录')}</div>`
    )
  }
  if (op === 'admin') return adminPanel(id)
  if (op === 'add') {
    await rpc('addUser', {
      name: $('#memberName').value.trim(),
      password: $('#memberPassword').value,
      role: $('#memberRole').value,
    })
    return adminPanel()
  }
  if (op === 'user') {
    const el = $('#cap-' + id)
    await rpc('changeUser', { id, disabled: !!Number(extra), cap: el.value === '' ? null : el.valueAsNumber })
    return adminPanel()
  }
  if (op === 'savePolicy' || op === 'clearKey') {
    const models = {},
      costs = {}
    for (const key of ['text', 'image', 'video']) {
      models[key] = $('#model-' + key).value
      costs[key] = $('#rate-' + key).valueAsNumber
    }
    await rpc('configure', {
      enabled: op !== 'clearKey' && $('#enableCloud').value === '1',
      key: op === 'clearKey' ? '' : $('#providerKey').value,
      clearKey: op === 'clearKey',
      models,
      costs,
      limit: $('#daily').valueAsNumber,
      perUser: $('#perUser').valueAsNumber,
    })
    await adminPanel('cloud')
    notify('已保存设置')
    return
  }
  const d = view.doc
  if (op === 'assist') {
    const labels = {
      compose: '三版文案和用词复核',
      image: '生成空景，本机合成商品',
      video: '空景图生视频及逐帧包装检查',
      check: '规则检查后追加语义复核',
    }
    return floatDialog(
      '模型选项 · ' + teamMode(view),
      `<div class="teamSheet">${note(d.unreleased ? '未上市新品保护中。所有资料只在服务器本机处理。' : view.team.demo ? '由本机模型编排卖点、逐段复核。空景用预置背景和本机光影演练，全程无需密钥。' : '仅向方舟发送必要文字和空景。未开启的项目使用本机工具。')}${Object.entries(
        labels
      )
        .map(
          ([k, text]) =>
            `<label class="tLine">${text}<select id="opt-${k}" ${d.unreleased ? 'disabled' : ''}><option value="0">关闭</option><option value="1" ${d.assist?.[k] ? 'selected' : ''}>${teamMode(view)}</option></select></label>`
        )
        .join(
          ''
        )}${note('图生视频请先制作空景主图，并选择相同画幅。画幅不符、缺少图层或校验失败时改用本机运镜。')}${teamButton('saveAssist', '应用到当前商品', 'primary', d.unreleased)}</div>`
    )
  }
  if (op === 'saveAssist') {
    const assist = {}
    for (const k of ['compose', 'image', 'video', 'check']) assist[k] = $('#opt-' + k).value === '1'
    await mutation('change', {
      patch: {
        assist,
        ...(assist.video ? { videoEngine: 'local' } : {}),
        ...(assist.image ? { imageEngine: 'local' } : {}),
      },
    })
  } else if (op === 'files') {
    const removed = await rpc('trashList')
    return floatDialog(
      '管理素材与项目',
      `<div class="teamSheet">${note('移除素材后可从历史版本恢复。删除项目后可在回收站找回。')}
   ${teamButton('removeAsset', '移除当前原素材', 'line', d.assets.length <= 1)}${teamButton('removeProject', '将当前项目移到回收站')}
   <h4>回收站</h4>${removed.map((t) => `<div class="tLine">${esc(t.name)}${teamButton('recover:' + t.id, '恢复项目')}</div>`).join('') || note('暂无已删除项目')}</div>`
    )
  } else if (op === 'candidates') return candidateDialog()
  else if (op === 'adopt') {
    if (!confirm('采用此稿会替换对应的文案或分镜，已有内容可从历史版本找回。')) return
    await mutation('action', { action: 'adopt', candidateId: id, index: +extra })
  } else if (op === 'privacy') {
    if (d.unreleased && !confirm('关闭未上市新品保护？模型选项仍需手动开启。')) return
    await mutation('change', { patch: { unreleased: !d.unreleased } })
  } else if (op === 'profile') {
    const p = d.product
    return floatDialog(
      '核对商品资料',
      `<div class="teamSheet">${pic(view.source, 'tSource')}${[
        p.name,
        p.brand,
        p.category,
        p.spec,
        p.registration,
        p.effects?.join('、'),
        p.evidence,
        p.facts,
      ]
        .filter(Boolean)
        .map((x) => note(x))
        .join('')}</div>`
    )
  } else if (op === 'verdict' || op === 'return') {
    return floatDialog(
      '审核意见',
      `<div class="teamSheet"><textarea id="opinion" maxlength="500" rows="4" placeholder="请填写核实依据或退回原因"></textarea>${op === 'verdict' ? teamButton('approve', '确认放行', 'primary') : teamButton('reject', '确认退回', 'primary')}</div>`
    )
  } else if (op === 'approve' || op === 'reject') {
    const opinion = $('#opinion').value.trim()
    if (!opinion) throw Error('请填写意见')
    await rpc(op, { id: view.id, rev: view.rev, note: opinion })
    location.reload()
    return
  } else if (op === 'refresh') view = await rpc('get', { id: view.id })
  else if (op === 'recover' || op === 'removeAsset' || op === 'removeProject') {
    if (
      op !== 'recover' &&
      !confirm(op === 'removeProject' ? '将当前项目移到回收站？' : '从当前版本移除这张素材？')
    )
      return
    view = await rpc(op, { id: id || view.id, rev: view.rev, assetId: d.assetId })
    resetProjectState()
    goto('product')
  } else if (op === 'submitReview' || op === 'withdraw') await mutation(op, {})
  closeDialog()
  draw(true)
}
function guardTeamUI(v) {
  if (!v.team) return
  if (v.team.foreign) {
    for (const el of document.querySelectorAll('#main input,#main textarea,#main select')) el.disabled = true
    for (const el of document.querySelectorAll('#main [data-cmd]')) {
      if (el.dataset.cmd.startsWith('platform:')) {
        el.disabled = true
        continue
      }
      if (
        !/^(team:|review:(preview|hit|sample|word|undoWord|listen|acceptVoice|undoVoice|verify|source)|go:(check|out)|toggleMovie)/.test(
          el.dataset.cmd
        )
      )
        el.hidden = true
    }
  } else
    for (const el of document.querySelectorAll('#main [data-cmd]')) {
      if (/^review:(word|undoWord|acceptVoice|undoVoice|verify):/.test(el.dataset.cmd)) el.hidden = true
    }
}
