// The reporting engine indexes the unmodified UTF-16 source. Escape only after slicing.
const reviewState = { project: null, report: null, selected: 0, preview: '', latestPack: '', scrollTo: '' }
function rvSync(v) {
  if (reviewState.project !== v.id)
    Object.assign(reviewState, {
      project: v.id,
      preview: '',
      selected: 0,
      scrollTo: '',
      latestPack: v.pack?.id || '',
    })
  const key = v.reportId || v.report?.checkedAt || ''
  if (reviewState.report !== key) Object.assign(reviewState, { report: key, selected: 0, scrollTo: '' })
}
// The server retains confirmed file defects across draft edits, even without a current report.
const rvIssues = (v) => v.issues ?? v.report?.quality?.issues ?? []
const rvErrors = (v) => rvIssues(v).filter((x) => x.severity === 'error' || x.code === 'ISOLATED_FOREGROUND')
const rvRemaining = (v) => v.wordReview?.pending ?? v.report?.hits?.length ?? 0
const rvSummary = (v) =>
  v.report?.semantic?.status === 'failed'
    ? '未完成审核'
    : v.report?.missing?.length
      ? '信息不足'
      : v.report?.hits?.length
        ? rvRemaining(v)
          ? v.report.result
          : '已逐条确认'
        : '放行 · 未命中本次规则'
const rvIssueCount = (v) => rvIssues(v).length + rvRemaining(v)
const rvReportFile = (v) => v.artifacts.find((a) => a.id === v.reportId)
const rvVideoMissing = (v) => !v.video && !!(v.videoId || v.report?.quality?.metrics?.video?.id)
const rvSnapshot = (issue) => ['STALE_PRODUCT', 'UNKNOWN_PRODUCT'].includes(issue.code)
const rvFields = { name: '名称', brand: '品牌', spec: '规格', price: '售价', facts: '卖点' }
const rvExtra = (d, id) => (d.outputImages || []).includes(id)
const rvRequired = (d, id) => id === d.selected || d.shots.some((s) => s.imageId === id)
const rvRole = (d, id) =>
  id === d.selected ? '主图' : rvRequired(d, id) ? '分镜用图' : rvExtra(d, id) ? '附加图' : ''
const rvNum = (n) => String(n).padStart(2, '0')
const rvTime = (n) => rvNum(Math.floor(n / 60)) + ':' + rvNum(Math.floor(n % 60))
const rvDate = (ts) =>
  new Date(ts).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
const rvJob = (v, kind) => v.jobs.find((j) => j.kind === kind && activeJob(j))
const rvMatches = (r, key) =>
  (r?.hits || [])
    .map((h, i) => ({ ...h, i }))
    .filter((h) => h.key === key)
    .sort((a, b) => a.start - b.start)
const rvPictures = (v) =>
  [
    ...new Set(
      [v.doc.selected, ...v.doc.shots.map((s) => s.imageId), ...(v.doc.outputImages || [])].filter(Boolean)
    ),
  ]
    .map((id) => v.images.find((a) => a.id === id))
    .filter(Boolean)
const rvReady = (v) =>
  Boolean(v.selected || v.doc.draft.trim() || v.doc.shots.length || v.doc.outputImages?.length)
const rvTitle = (name, right = '', ic = '') =>
  `<div class="rvtitle"><h3>${icon(ic, 17)}${esc(name)}</h3>${right}</div>`
function rvDecorate(text, report, key) {
  if (!text) return '<span class="rvmuted">暂无内容</span>'
  let content = '',
    pos = 0
  for (const h of rvMatches(report, key)) {
    if (h.start < pos || text.slice(h.start, h.end) !== h.word) continue
    content +=
      esc(text.slice(pos, h.start)) +
      `<button class="rvmark" data-cmd="review:hit:${h.i}" title="查看用词建议">${esc(h.word)}</button>`
    pos = h.end
  }
  return content + esc(text.slice(pos))
}
function rvPrimary(v, kind) {
  if (v.team?.foreign) return teamButton('inbox', '返回审核列表')
  if (kind === 'export' && v.report?.semantic?.status === 'failed')
    return button('go:check', '重新完成审核', 'ShieldCheck', 'primary rvgo')
  if (v.team && kind === 'export' && v.pack) return ''
  if (v.team && kind === 'export' && v.report && v.team.ticket?.status !== 'approved')
    return button('go:check', '查看独立审核', 'ShieldCheck', 'line rvgo')
  const job = rvJob(v, kind),
    check = kind === 'check'
  if (job) return button('cancel:' + job.id, '取消' + (check ? '检查' : '导出'), 'X', 'line rvgo cancel')
  if (v.dirtyStyle) return button('go:image', '处理主图改动', 'ArrowRight', 'primary rvgo')
  if (!rvReady(v)) return button('go:image', '先制作商品图', 'ImagePlus', 'primary rvgo')
  const missing = rvPictures(v).find((a) => a.missing)
  if (missing) return button('review:preview:' + missing.id, '处理缺失图片', 'ArrowRight', 'primary rvgo')
  if (rvVideoMissing(v)) return button('go:video', '重新合成缺失短片', 'ArrowRight', 'primary rvgo')
  if (check)
    return button(
      'run:check',
      v.artifacts.some((a) => a.kind === 'check') ? '重新检查' : '开始检查',
      'ShieldCheck',
      'primary rvgo'
    )
  if (!v.report) return button('go:check', '先检查当前版本', 'ShieldCheck', 'primary rvgo')
  if (v.report.missing?.length) return button('go:product', '补充商品资料', 'ArrowRight', 'primary rvgo')
  if (rvRemaining(v))
    return button('go:check', '处理 ' + rvRemaining(v) + ' 处用词', 'ArrowRight', 'primary rvgo')
  if (rvErrors(v).length)
    return button('go:check', '处理 ' + rvErrors(v).length + ' 项后导出', 'ArrowRight', 'primary rvgo')
  if (rvReportFile(v)?.missing || v.missingEvidence?.length)
    return button('go:check', '重新生成报告', 'ArrowRight', 'primary rvgo')
  if (rvJob(v, 'check')) return button('go:check', '查看检查进度', 'ArrowRight', 'primary rvgo')
  return button('run:export', v.pack ? '另存作品包' : '导出作品包', 'FolderOutput', 'primary rvgo')
}
function rvSemantic(v) {
  const s = v.report?.semantic
  if (s?.status === 'failed') return v.team ? '' : note(s.message, true)
  if (s?.status === 'local') return note('本机语义复核完成 · 新增 ' + s.added + ' 处提示')
  if (s) return note('语义复核 · ' + s.model)
  if (!v.team) return note('先查用词，再由本机模型结合上下文复核。')
  return v.doc.assist?.check ? note('将追加语义复核 · ' + teamMode(v)) : ''
}
function rvSettings(v, pictures) {
  const d = v.doc,
    audio = !!v.video?.hasAudio
  const scope =
    v.report?.scope ||
    '通用词库和' +
      v.labels.platforms[d.platform] +
      (['taobao', 'jd'].includes(d.platform) ? '场景规则（本地预检）' : '专属词库')
  const coverage = [
    ['PenLine', '发布文案', d.draft.trim() ? [...d.draft].length + ' 字' : '未填写'],
    ['Images', '图片文字', pictures.length + ' 张'],
    ['Clapperboard', '字幕与配音稿', d.shots.length + ' 镜'],
    ['Film', '视频画面', v.video ? '全片播放检查' : '暂无成片'],
    [
      'Image',
      '画面文字抽检',
      !v.report && v.video?.timeline?.length
        ? '按镜抽检'
        : (v.report?.samples?.length ?? (v.selected?.gridName ? 1 : 0) + (v.video?.frames?.length || 0) * 2) +
          ' 张',
    ],
    ['FileVideo', '口播转写', audio ? '含音轨' : v.video ? '静音' : '暂无成片'],
  ]
  return `<section class="rvpanel rvside">
    <div class="rvscroll">
      <h2>合规辅助检查</h2>
      ${workflowBar(v)}
      ${rvSemantic(v)}
      <h4>发布平台</h4>
      <div class="rvplatform">${['douyin', 'xiaohongshu', 'taobao', 'jd']
        .map((id) => [id, v.labels.platforms[id]])
        .map(([k, n]) => button('platform:' + k, n, '', d.platform === k ? 'rvison' : ''))
        .join('')}</div>
      <p class="rvscope">${esc(scope)}${v.report?.ruleVersion ? '<br>规则版本　' + esc(v.report.ruleVersion) : ''}${v.report?.generalVersion ? '<br>通用商品规则 ' + esc(v.report.generalVersion) : ''}${v.report?.cosmeticsVersion ? '<br>化妆品规则 ' + esc(v.report.cosmeticsVersion) : ''}${v.report?.dictionaryVersion ? '<br>词库版本 ' + esc(v.report.dictionaryVersion.slice(0, 8)) : ''}</p>
      ${v.report?.missing?.length ? '<p class="rvcaution">信息不足 · ' + esc(v.report.missing.join('、')) + '</p>' + button('go:product', '补充资料', 'ArrowRight', 'rvlight') : ''}
      <label><h4>自定义词</h4><textarea data-field="customWords" maxlength="3000" rows="3" placeholder="用逗号或换行分隔">${esc(d.customWords.join('，'))}</textarea></label>
      <div class="rvdivider"></div><h4>本次范围</h4>
      ${coverage.map(([ic, n, t]) => `<div class="rvinventory">${icon(ic, 16)}${n}<span>${esc(t)}</span></div>`).join('')}
    </div>
    <div class="rvbottom">${rvPrimary(v, 'check')}</div>
  </section>`
}
function rvTarget(v, item) {
  const [type, detail, index] = item.key.split('.')
  if (item.code === 'ISOLATED_FOREGROUND') return { cmd: 'go:product', label: '去擦除残留' }
  if (rvSnapshot(item)) return { cmd: 'review:verify:' + type, label: '复核图片' }
  if (type === 'draft') return { cmd: 'go:copy', label: '编辑文案', field: 'draft' }
  if (type === 'product') return { cmd: 'go:product', label: '核对资料', field: item.key }
  if (type === 'shot') return { cmd: 'editShot:' + detail, label: '编辑字幕', field: 'caption' }
  if (type === 'narration') return { cmd: 'editShot:' + detail, label: '编辑配音稿', field: 'narration' }
  if (type === 'voice' && detail === 'shot')
    return { cmd: 'editShot:' + index, label: '核对配音稿', field: 'narration' }
  if (type === 'frame' && v.report?.samples?.some((s) => s.key === item.key))
    return { cmd: 'review:sample:' + item.key, label: '查看画面' }
  if (['voice', 'video', 'frame'].includes(type)) return { cmd: 'go:video', label: '核对成片' }
  if (type === 'grid') return { cmd: 'review:sample:grid.ocr', label: '查看九宫格' }
  if (type === v.doc.selected && ['title', 'subtitle'].includes(detail))
    return { cmd: 'go:image', label: '编辑海报文字', field: 'style.' + detail }
  if (v.images.some((a) => a.id === type)) return { cmd: 'review:preview:' + type, label: '核对用图' }
  return { cmd: 'go:product', label: '核对资料' }
}
function rvQuality(v, pics) {
  const issues = rvIssues(v)
  const rows = issues
    .map((item, n) => ({ item, n }))
    .filter(({ item }) => !v.video || !item.id || !v.voiceReview?.items.some((i) => i.id === item.id))
    .sort((a, b) => Number(b.item.severity === 'error') - Number(a.item.severity === 'error'))
    .map(({ item, n }) => {
      const target = rvTarget(v, item)
      const error = item.severity === 'error' || item.code === 'ISOLATED_FOREGROUND'
      const diff =
        item.code === 'VOICE_MISMATCH' && item.expected != null
          ? '<small>配音稿　' +
            esc(item.expected || '无') +
            '<br>转写　' +
            esc(item.actual || '未识别') +
            '</small>'
          : ''
      const listen = item.key.startsWith('voice.shot.')
        ? button('go:video', '回听成片', 'CirclePlay', 'rvlight')
        : ''
      return `<div class="rvfinding ${error ? 'rvblock' : ''}">
        <div><b>${error ? '需处理' : '请核对'}</b>　${esc(item.label)}<p>${esc(item.message)}</p>${diff}</div>
        <div>${button('review:issue:' + n + ':' + v.rev, target.label, 'ArrowUpRight', 'rvlight')}${listen}</div>
      </div>`
    })
  for (const pic of pics.filter((a) => a.missing))
    rows.unshift(
      `<div class="rvfinding rvblock"><div><b>缺少图片</b>　${esc(pic.label)}<p>文件已移走，请替换用图或恢复原文件。</p></div>${button('review:preview:' + pic.id, '查看引用', 'ArrowUpRight', 'rvlight')}</div>`
    )
  if (v.missingEvidence?.length)
    rows.unshift('<p class="rvcaution">部分抽检画面已移走，请重新检查后导出。</p>')
  if (rvReportFile(v)?.missing)
    rows.unshift('<p class="rvcaution">报告文件已移走，以下结果来自项目记录。请重新检查后导出。</p>')
  if (rvVideoMissing(v)) rows.unshift('<p class="rvcaution">当前短片文件已移走，请恢复文件或重新合成。</p>')
  if (!rows.length) return ''
  return `<section class="rvgroup rvquality">
    ${rvTitle('质量检查', button('go:product', '商品资料', 'Package', 'rvlight'), 'ShieldCheck')}
    ${rows.join('')}
  </section>`
}
function rvEvidence(v) {
  const r = v.report
  if (!r) return ''
  const m = r.quality?.metrics?.video
  const samples = (r.samples || [])
    .map(
      (s) =>
        `<details ${reviewState.scrollTo === s.key ? 'open' : ''}><summary>${esc(s.label)}　${s.text ? '识别文字' : '未读出文字'}</summary>
      <p class="rvword">${rvDecorate(s.text, r, s.key)}</p>${button('review:sample:' + s.key, '查看画面', 'Image', 'rvlight')}</details>`
    )
    .join('')
  const metric = m?.decoded
    ? `<p class="rvscope">${m.width} × ${m.height}　·　${m.frames} 帧　·　${m.duration} 秒　·　${m.audio ? '有音轨' : '无音轨'}<br>黑帧 ${m.black.length} 段　·　画面冻结 ${m.frozen.length} 段</p>`
    : ''
  const file = rvReportFile(v)
  return `<section class="rvgroup rvevidence">
    ${rvTitle('本次检查', file && !file.missing ? button('open:' + file.id, '打开报告', 'ExternalLink', 'rvlight') : '', 'ShieldCheck')}
    ${metric}${samples}
    <p class="rvscope">${esc(r.quality?.limits || r.limits)}</p>
  </section>`
}
function rvCenter(v, pics) {
  const d = v.doc,
    r = v.report,
    job = rvJob(v, 'check'),
    count = rvIssueCount(v),
    errors = rvErrors(v).length,
    stale = v.artifacts.some((a) => a.kind === 'check')
  const status = job
    ? '检查中'
    : r?.semantic?.status === 'failed'
      ? '未完成审核'
      : r?.missing?.length
        ? '信息不足'
        : v.dirtyStyle
          ? '待更新主图'
          : pics.some((x) => x.missing) || rvVideoMissing(v)
            ? '缺少作品文件'
            : errors
              ? errors + ' 项需处理后导出'
              : r
                ? count
                  ? (rvRemaining(v) ? r.result + ' · ' : '') + count + ' 项待核对'
                  : rvReportFile(v)?.missing
                    ? '缺少报告文件'
                    : v.voiceReview?.items.length
                      ? '配音已核对'
                      : rvSummary(v)
                : stale
                  ? v.outdatedWords
                    ? '词库已更新'
                    : '内容已改动'
                  : '待检查'
  const detail = job
    ? '可切换到其他功能，进度见任务记录'
    : v.dirtyStyle
      ? '请先生成主图或恢复已选图片的设置'
      : r
        ? '质量 ' + rvIssues(v).length + ' 项　·　用词 ' + r.hits.length + ' 处　·　' + rvDate(r.checkedAt)
        : stale
          ? v.outdatedWords
            ? '旧报告已失效，请按新词库重新检查'
            : '重新检查后显示当前版本的结果'
          : '核对素材后开始检查'
  let start = 0
  const shots = d.shots
    .map((s, i) => {
      const a = v.images.find((p) => p.id === s.imageId)
      const t = v.video?.timeline?.[i]?.start ?? start
      start += s.seconds
      const narration =
        s.narration != null && s.narration !== s.caption
          ? '<small>配音稿　' +
            (s.narration ? rvDecorate(s.narration, r, 'narration.' + i) : '无') +
            '</small>'
          : ''
      const listen = v.video?.hasAudio
        ? mini('review:listen:shot' + i, '试听镜头 ' + (i + 1), 'CirclePlay')
        : ''
      return `<div class="rvshot">${pic(a)}<span class="rvmono">${rvTime(t)}</span><div class="rvword">${s.caption ? rvDecorate(s.caption, r, 'shot.' + i) : '<span class="rvmuted">未添加字幕</span>'}${narration}</div>${listen}${mini('editShot:' + i, '编辑镜头 ' + (i + 1), 'Pencil')}</div>`
    })
    .join('')
  return `<section class="rvcontent">
    <div class="rvhead"><div><h2>${esc(status)}</h2><p>${esc(detail)}</p></div>${r ? button('go:out', '查看作品', 'ArrowUpRight', 'line') : button('jobs', '任务记录', 'Clock3', 'line')}</div>
    <div class="rvproof rvscroll">
      ${rvQuality(v, pics)}
      ${rvVoice(v)}
      <div class="rvgroup">
        ${rvTitle('发布文案', button('go:copy', '编辑', 'PenLine', 'rvlight'), 'FileText')}
        <div class="rvdraft rvword">${d.draft.trim() ? rvDecorate(d.draft, r, 'draft') : '<span class="rvmuted">暂无发布文案，可前往文案页起草。</span>'}</div>
      </div>
      <div class="rvgroup">
        ${rvTitle('画面文字', '<small>' + pics.length + ' 张图片</small>', 'Images')}
        ${
          pics.length
            ? `<div class="rvpictures">${pics
                .map((a) => {
                  const o = r?.ocr?.find((o) => o.id === a.id)
                  const key = a.id + '.ocr',
                    found = r?.hits.filter((h) => h.key.startsWith(a.id + '.')).length
                  const label = rvRole(d, a.id)
                  const desc = found
                    ? found + ' 处待核对'
                    : o?.status === 'read'
                      ? '查看识别文字'
                      : o
                        ? '请核对'
                        : '待识别'
                  const opened = reviewState.scrollTo.startsWith(a.id + '.')
                  return `<div class="rvpicture">
            <button data-cmd="zoom:${a.id}" ${a.missing ? 'disabled' : ''} title="放大查看${esc(a.label)}">${pic(a)}<span>${esc(label)}</span>${icon('ArrowUpRight', 17)}</button>
            <details data-rv-source="${a.id}" ${opened ? 'open' : ''}><summary class="${found ? 'rvcaution' : ''}">${desc}${icon('ChevronDown', 14)}</summary>
              ${['title', 'subtitle'].map((k) => (a.style[k] ? `<p class="rvword">${rvDecorate(a.style[k], r, a.id + '.' + k)}</p>` : '')).join('')}
              <p class="rvword">${o?.text ? rvDecorate(o.text, r, key) : o ? '未读出文字，请检查原图。' : '检查后显示识别文字。'}</p>
            </details>
          </div>`
                })
                .join('')}</div>`
            : button('go:image', '制作商品图', 'ImagePlus', 'line')
        }
      </div>
      <div class="rvgroup">${rvTitle('分镜字幕', '<small>' + d.shots.length + ' 个镜头</small>', 'Clapperboard')}
        ${shots || button('go:video', '准备视频素材', 'Video', 'line')}
      </div>
      ${
        v.video?.hasAudio
          ? `<div class="rvgroup">${rvTitle('口播转写', button('go:video', '核对成片', 'CirclePlay', 'rvlight'), 'FileVideo')}
        ${r?.voice?.matchesScript === false ? (v.voiceReview?.items.length && !v.voiceReview.pending ? '<p class="rvscope">差异已人工确认，以下为原始转写。</p>' : '<p class="rvcaution">转写与配音稿有差异，请核对口播。</p>') : ''}
        ${r?.voice?.segments?.map((seg, i) => `<div class="rvshot"><span class="rvmono">${rvTime(seg.start)}</span><div class="rvword">${rvDecorate(seg.simplified || seg.text, r, 'voice.' + i)}${seg.text && seg.simplified && seg.text !== seg.simplified ? '<small>原文　' + esc(seg.text) + '</small>' : ''}</div></div>`).join('') || '<p class="rvmuted">' + (r ? '未识别到口播，请回听成片。' : '检查后显示口播转写。') + '</p>'}
      </div>`
          : ''
      }
      ${rvEvidence(v)}
    </div>
  </section>`
}
function rvDetails(v, pictures) {
  const r = v.report,
    hits = r?.hits || [],
    first = hits[reviewState.selected],
    n = reviewState.selected
  const job = rvJob(v, 'check'),
    title = hits.length ? '用词建议' : r ? '人工复核' : '待审素材'
  let body = ''
  if (first) {
    const key = first.key,
      shot = key.startsWith('shot.'),
      voice = key.startsWith('voice.'),
      editable = shot || key === 'draft'
    const line = r.sources.find((x) => x.key === key)?.text || ''
    const ctx = (word) =>
      (first.start > 26 ? '…' : '') +
      esc(line.slice(Math.max(0, first.start - 26), first.start)) +
      word +
      esc(line.slice(first.end, first.end + 30)) +
      (line.length > first.end + 30 ? '…' : '')
    const target = rvTarget(v, first)
    body = `<div class="rvissue">
      <div class="rvissueTitle">${icon('CircleAlert', 20)}<b>${esc(first.word)}</b></div>
      <div class="rvkind">${esc(first.level)} · ${esc(first.category)}　·　${esc(first.source)}</div>
      <h4>${esc(first.label)}</h4>
      <p class="rvword">${ctx('<mark>' + esc(first.word) + '</mark>')}</p>
      ${
        first.advice
          ? '<h4>人工核实建议</h4><p class="rvword">' +
            esc(first.advice) +
            '</p><small>' +
            esc(first.ruleId) +
            '</small>'
          : '<p class="rvword">' + esc(first.reason) + '</p><small>' + esc(first.basis) + '</small>'
      }
      ${
        editable && first.suggestion
          ? `<h4>替换预览</h4><p class="rvword">${ctx('<mark class="rvbetter">' + esc(first.suggestion) + '</mark>')}</p>
        ${button('fix:' + n, '替换为「' + first.suggestion + '」', 'Replace', 'line rvreplace')}`
          : ''
      }
      ${button('review:edit:' + n, target.label, 'ArrowUpRight', 'rvlight rvedit')}
      ${v.wordReview?.decisions[n] ? '<p class="rvscope">已确认 · ' + rvDate(v.wordReview.decisions[n].confirmedAt) + '<br>' + esc(v.wordReview.decisions[n].reason) + '</p>' + button('review:undoWord:' + n + ':' + v.reportId, '撤回确认', '', 'line rvreplace') : button('review:word:' + n + ':' + v.reportId, '填写核实依据', '', 'line rvreplace')}
      ${!editable && !voice && !key.startsWith('narration.') ? '<p class="rvscope">请对照原画面。如需改字，请修改后重新制作，更新引用它的镜头。</p>' : ''}
    </div>
    ${hits.length > 1 ? `<h4>待核对 · ${rvRemaining(v)} / ${hits.length}</h4>${hits.map((a, i) => `<button class="rvtarget ${i === n ? 'rvison' : ''}" data-cmd="review:hit:${i}"><span>${esc(a.label)}</span><b>${v.wordReview?.decisions[i] ? '✓ ' : ''}${esc(a.word)}</b></button>`).join('')}` : ''}`
  } else {
    const image = pictures[0] || v.cut || v.source
    body = `<div class="rvhero">${pic(image)}</div>
      <h3 class="rvsubject">${esc(v.doc.product.name)}</h3>
      <p class="rvscope">${esc(v.labels.platforms[v.doc.platform])}　·　${pictures[0] ? '项目用图' : '商品原图'}</p>
      <div class="rvdivider"></div>
      ${rvTitle(job ? '正在检查提交的版本' : r ? '仍需人工确认' : '核对重点', '', 'ShieldCheck')}
      <p class="rvscope">${[...(r?.ocr || []), ...(r?.samples || [])].some((o) => o.status !== 'read') ? '部分画面未读出文字，请核对原图。' : ''}请核实包装信息、商品卖点和宣传依据。画面文字抽检用图、九宫格及镜头首尾帧，按画面变化加采中间帧，建议回看全片。</p>
      ${v.video ? button('go:video', '回看成片', 'CirclePlay', 'line rvreplace') : pictures[0] && !pictures[0].missing ? button('zoom:' + pictures[0].id, '放大用图', 'Image', 'line rvreplace') : ''}`
  }
  return `<section class="rvpanel rvright"><div class="rvscroll">
    ${rvTitle(title, hits.length ? `<div class="rvstep">${mini('review:hit:' + (n - 1), '上一处', 'ChevronLeft', n === 0)}<span>${n + 1} / ${hits.length}</span>${mini('review:hit:' + (n + 1), '下一处', 'ChevronRight', n === hits.length - 1)}</div>` : '')}
    ${body}
  </div>
  <div class="rvbottom"><small class="manualReview">未命中不代表合规，发布前须人工审核</small></div></section>`
}
function checkPage(v, u) {
  rvSync(v)
  const pictures = rvPictures(v)
  return `<div class="rvworkspace rvcheck">${rvSettings(v, pictures)}${rvCenter(v, pictures)}${rvDetails(v, pictures)}</div>`
}

const rvIcon = (kind) =>
  ({
    image: 'Image',
    cutout: 'Scissors',
    video: 'Film',
    check: 'ShieldCheck',
    export: 'FolderOutput',
    analyze: 'ScanText',
    draft: 'PenLine',
    source: 'Package',
  })[kind] || 'FileText'
function rvOutList(v, a) {
  const selected = a.id
  const history = v.artifacts.filter((x) => x.kind !== 'image')
  const label = (x) => (x.kind === 'video' ? (x.hasAudio ? '配音短片' : '静音短片') : x.label)
  return `<section class="rvpanel rvoutlist"><div class="rvscroll">
    <h2>项目作品</h2>
    ${rvTitle('商品图 · ' + v.images.length, button('desk:images', '选交付图', 'Images', 'rvlight'))}
    <div class="rvthumbs">${v.images.map((x) => `<button title="${esc(x.label + ' · ' + x.style.ratio)}" data-cmd="review:preview:${x.id}" data-rv-id="${x.id}" class="${selected === x.id ? 'rvcurrent' : ''}">${x.missing ? icon('CircleAlert') : pic(x)}${x.id === v.doc.selected ? '<span>主图</span>' : rvExtra(v.doc, x.id) ? '<span>附加</span>' : ''}</button>`).join('')}${`<button data-cmd="go:image" title="制作商品图" aria-label="制作商品图" class="rvnew">${icon('Plus', 18)}</button>`}</div>
    <div class="rvdivider"></div>
    ${rvTitle('发布文案')}
    <button class="rvcopytile ${selected === 'draft' ? 'rvcurrent' : ''}" data-rv-id="draft" data-cmd="${v.doc.draft.trim() ? 'review:preview:draft' : 'go:copy'}"><span>${esc(v.doc.draft.trim() || '撰写发布文案')}</span><small>${esc(v.labels.platforms[v.doc.platform])}　·　${[...v.doc.draft].length} 字</small></button>
    <div class="rvdivider"></div>
    ${rvTitle('项目文件', '<small>' + history.length + ' 项</small>')}
    ${history.length ? history.map((x) => `<button data-cmd="review:preview:${x.id}" data-rv-id="${x.id}" class="rvhistory ${selected === x.id ? 'rvison' : ''}">${icon(rvIcon(x.kind), 19)}<div>${esc(label(x))}<small>${x.missing ? '文件已移走' : rvDate(x.created) + '　·　v' + x.rev}</small></div>${icon('ChevronRight', 16)}</button>`).join('') : '<p class="rvscope">生成的短片、报告和作品包会保留在这里。</p>'}
  </div></section>`
}
function rvOutPreview(v, a) {
  const d = v.doc,
    label = a.kind === 'export' ? '作品包' : a.label
  const isVideo = a.kind === 'video',
    isImage = a.kind === 'image',
    ff = a.kind === 'draft'
  const canOpen = !a.missing && (isImage || isVideo || a.kind === 'cutout' || a.kind === 'source')
  let media = '',
    note = '',
    action = ''
  if (a.missing) {
    media = `<div class="rvsummary">${icon('CircleAlert', 30)}<h3>文件已移走</h3></div>`
    if (isImage) {
      const index = d.shots.findIndex((s) => s.imageId === a.id)
      note = rvRole(d, a.id)
      if (a.id === d.selected) action = button('go:image', '重新选择主图', 'Image', 'line')
      else if (index >= 0) action = button('editShot:' + index, '替换镜头用图', 'Clapperboard', 'line')
    }
  } else if (a.kind === 'draft') {
    media = `<div class="rvmanuscript"><h4>${esc(v.labels.platforms[d.platform])}　·　${[...d.draft].length} 字</h4><p class="rvword">${esc(d.draft)}</p></div>`
    note = '当前文案'
    action = button('go:copy', '编辑文案', 'PenLine', 'line')
  } else if (isImage || a.kind === 'cutout' || a.kind === 'source') {
    media = pic(a)
    note = [
      a.id === d.selected ? '当前主图' : isImage ? rvRole(d, a.id) || '未加入作品包' : a.label,
      a.style?.ratio,
      a.width && a.height ? a.width + ' × ' + a.height : '',
      'PNG',
    ]
      .filter(Boolean)
      .join('　·　')
    if (isImage && a.id !== d.selected) action = button('select:' + a.id, '设为主图', 'Check', 'line')
    else
      action = button(
        'go:' + (isImage ? 'image' : 'product'),
        isImage ? '编辑商品图' : '商品资料',
        'ArrowUpRight',
        'line'
      )
  } else if (isVideo) {
    media = moviePlayer(v, a)
    note = [
      a.id === v.video?.id ? '当前短片' : '历史短片',
      a.ratio,
      a.seconds ? Number(Number(a.seconds).toFixed(1)) + ' 秒' : '',
      a.hasAudio ? '有声' : '静音',
      'MP4',
    ]
      .filter(Boolean)
      .join('　·　')
    action = button('go:cut', '当前分镜', 'Scissors', 'line')
  } else if (a.kind === 'export') {
    media = `<div class="rvmanifest">${rvTitle('作品包清单', '<small>' + a.files.length + ' 个文件</small>', 'FolderCheck')}
    <div class="rvfiles">${a.files.map((f, i) => button('review:file:' + a.id + ':' + i, f, /\.(png|jpe?g)$/i.test(f) ? 'Image' : /mp4$/.test(f) ? 'Film' : 'FileText', 'rvopen')).join('')}</div></div>`
    note = (a.id === v.pack?.id ? '当前作品包' : '历史作品包') + '　·　' + rvDate(a.created)
    action = v.selected ? button('review:preview:' + v.selected.id, '回到主图', 'Image', 'line') : ''
  } else {
    media = `<div class="rvsummary">${icon(rvIcon(a.kind), 42)}<h3>${esc(a.label)}</h3><p>v${a.rev}　·　${rvDate(a.created)}</p>${button('open:' + a.id, '打开文件', 'ExternalLink', 'line')}</div>`
    note = (a.kind === 'check' ? (a.id === v.reportId ? '当前报告' : '历史报告') : '本机记录') + '　·　JSON'
    action = button(
      'go:' + (a.kind === 'check' ? 'check' : 'product'),
      a.kind === 'check' ? '查看当前审核' : '商品资料',
      'ArrowUpRight',
      'line'
    )
  }
  const related = rvPictures(v)
  const extra =
    isImage && !rvRequired(d, a.id) && (!a.missing || rvExtra(d, a.id))
      ? button(
          'review:extra:' + a.id,
          rvExtra(d, a.id) ? '移出本次用图' : '加入本次用图',
          rvExtra(d, a.id) ? 'X' : 'Plus',
          'rvlight'
        )
      : ''
  const fileCmd = (op) => (a.kind === 'source' ? 'review:source:' + op : op + ':' + a.id)
  return `<section class="rvpreview">
    <div class="rvpreviewbar"><h3>${icon(rvIcon(a.kind), 17)}${esc(label)}</h3><div>
      ${canOpen ? mini(fileCmd('open'), '打开文件', 'ExternalLink') : ''}${!a.missing && !ff && a.id !== v.pack?.id ? button(fileCmd('reveal'), '显示位置', 'FolderOpen', 'rvlight') : ''}
    </div></div>
    <div class="rvframe ${a.kind === 'cutout' || a.kind === 'source' ? 'rvtransparent' : ''}">${media}</div>
    <div class="rvpreviewbar rvmetadata"><span>${esc(note)}</span><div>${extra}${action}</div></div>
    ${related.length && a.kind !== 'export' ? `<div class="rvused"><h4>本次用图</h4><div>${related.map((x) => `<button data-cmd="review:preview:${x.id}" title="${esc(x.label)}" class="${x.id === a.id ? 'rvcurrent' : ''}">${pic(x)}</button>`).join('')}</div></div>` : ''}
  </section>`
}
function rvDelivery(v) {
  const d = v.doc,
    count = d.shots.length,
    report = v.report,
    pack = v.pack
  const pics = rvPictures(v)
  const extra = pics.filter((a) => !rvRequired(d, a.id))
  const missing = pics.filter((a) => a.missing)
  const blocked = rvErrors(v).length
  const fileMissing = rvReportFile(v)?.missing || !!v.missingEvidence?.length
  const reportInfo =
    report?.semantic?.status === 'failed'
      ? '未完成审核'
      : fileMissing
        ? '文件已移走，请重新检查'
        : blocked
          ? blocked + ' 项需处理后导出'
          : report?.missing?.length
            ? '信息不足'
            : report
              ? rvIssueCount(v)
                ? rvIssueCount(v) + ' 项待核对'
                : rvSummary(v)
              : '当前版本待检查'
  const checked = new Set(rvIssues(v).map((i) => i.label + ' ' + i.message))
  const warnings = v.warnings.filter((s) => !checked.has(s))
  if (missing.length) warnings.unshift('缺少 ' + missing.length + ' 张用图，请更换或恢复原文件。')
  if (rvVideoMissing(v)) warnings.unshift('当前短片文件已移走，请恢复文件或重新合成。')
  if (rvIssues(v).length) warnings.unshift(rvIssues(v).length + ' 项质量提示，请前往审核页核对。')
  const pending = new Set(
    [...rvIssues(v), ...(report?.hits || []).filter((_, i) => !v.wordReview?.decisions[i])].map(
      (x) => x.key.split('.')[0]
    )
  )
  const attention = {
    Image: pending.has(d.selected) || pending.has('grid') || v.dirtyStyle,
    Images: extra.some((x) => pending.has(x.id)),
    PenLine: pending.has('draft') || v.copyChanged,
    Clapperboard:
      pending.has('shot') || pending.has('narration') || d.shots.some((s) => pending.has(s.imageId)),
    Film: pending.has('frame') || pending.has('video') || pending.has('voice') || rvVideoMissing(v),
    ShieldCheck: rvIssueCount(v) || fileMissing,
  }
  const rows = [
    [
      'Image',
      '商品主图',
      v.selected?.missing
        ? '文件已移走'
        : v.selected
          ? v.selected.label + ' · ' + v.selected.style.ratio + (v.selected.gridName ? ' · 含九宫格' : '')
          : '未选择',
      'image',
      !!v.selected && !v.selected.missing && !v.dirtyStyle,
    ],
    ...(extra.length
      ? [['Images', '附加用图', extra.length + ' 张', 'check', !extra.some((a) => a.missing)]]
      : []),
    [
      'PenLine',
      '发布文案',
      d.draft.trim() ? v.labels.platforms[d.platform] + ' · ' + [...d.draft].length + ' 字' : '未填写',
      'copy',
      !!d.draft.trim(),
    ],
    [
      'Clapperboard',
      '视频分镜',
      count ? count + ' 镜 · 计划 ' + duration(d) + ' 秒' : '暂无镜头',
      'cut',
      !!count && !missing.some((a) => d.shots.some((s) => s.imageId === a.id)),
    ],
    [
      'Film',
      '成片',
      v.video
        ? (v.video.hasAudio ? '配音' : '静音') +
          ' MP4' +
          (v.video.seconds ? ' · ' + v.video.seconds + ' 秒' : '')
        : rvVideoMissing(v)
          ? '文件已移走'
          : '暂无当前短片',
      'video',
      !!v.video,
    ],
    ['ShieldCheck', '检查报告', reportInfo, 'check', !!report && !fileMissing],
  ]
  return `<section class="rvpanel rvright rvdelivery"><div class="rvscroll">
    <h2>导出清单</h2>
    <p class="rvscope">仅打包当前版本，保留历史文件。</p>
    <div class="rvdeliverables">${rows
      .map(([ic, title, info, route, ok]) => {
        const caution = attention[ic]
        return `<button class="rvfile ${caution ? 'rvattention' : !ok ? 'rvmissing' : ''}" data-cmd="go:${route}">${icon(ic, 18)}<span>${title}<small>${esc(info)}</small></span>${caution ? icon('CircleAlert', 16) : !ok ? icon('ChevronRight', 16) : icon('Check', 16)}</button>`
      })
      .join('')}</div>
    ${v.dirtyStyle ? '<p class="rvcaution">请先生成主图或恢复已选图片的设置。</p>' : ''}
    ${warnings.length ? `<div class="rvwarnings">${warnings.map((text) => `<p>${icon('CircleAlert', 15)}${esc(text)}</p>`).join('')}</div>` : ''}
    ${pack ? `<button data-cmd="review:preview:${pack.id}" class="rvpack">${icon('FolderCheck', 20)}<span>作品包已保存<small>共 ${pack.files.length} 个文件</small></span>${icon('ChevronRight', 17)}</button>` : ''}
  </div>
  <div class="rvbottom">${pack ? button('reveal:' + pack.id, teamWeb ? '下载 ZIP' : '在访达中显示', 'FolderOpen', 'line rvgo') : ''}${rvPrimary(v, 'export')}</div></section>`
}
function outPage(v, u) {
  rvSync(v)
  if (reviewState.revision !== v.rev) {
    reviewState.revision = v.rev
    reviewState.preview = ''
  }
  if (v.pack && v.pack.id !== reviewState.latestPack) {
    reviewState.preview = v.pack.id
    reviewState.latestPack = v.pack.id
  }
  const chosen =
    reviewState.preview === 'draft' && v.doc.draft.trim()
      ? { kind: 'draft', id: 'draft', label: '发布文案' }
      : v.artifacts.find((a) => a.id === reviewState.preview)
  const a =
    chosen ||
    v.selected ||
    v.video ||
    v.pack ||
    (v.doc.draft.trim()
      ? { kind: 'draft', id: 'draft', label: '发布文案' }
      : { ...v.source, id: 'source', kind: 'source', label: '商品原图' })
  return `<div class="rvworkspace rvout">${rvOutList(v, a)}${rvOutPreview(v, a)}${rvDelivery(v)}</div>`
}
function rvCheckImage(id) {
  const img = rvPictures(view).find((a) => a.id === id)
  if (!img || img.missing || !rvIssues(view).some((x) => x.key === id && rvSnapshot(x)))
    throw new Error('图片已移走或复核范围已变化，请刷新后再试。')
  return img
}
function rvVerify(img) {
  const prev = img.productSnapshot
  const now = view.doc.product
  const rows = Object.entries(rvFields)
    .filter(([k]) => prev?.[k] || now[k])
    .map(
      ([k, name]) =>
        `<tr><th>${name}</th><td>${esc(prev?.[k] || '—')}</td><td>${esc(now[k] || '—')}</td></tr>`
    )
  floatDialog(
    '复核图片与商品资料',
    `
    <div class="rvcompare"><div>${pic(img)}</div>
      <div><h3>${esc(img.label)}　·　${rvRole(view.doc, img.id)}</h3>
        <table><thead><tr><th></th><th>制图时</th><th>当前资料</th></tr></thead><tbody>${rows.join('')}</tbody></table>
        <p class="rvscope">${prev ? '' : '这张旧图未保存制图时的商品资料。'}请逐项核对包装和画面文字。确认后仅记录这张图适用于当前资料，文字冲突仍需修正。资料变更后请重新检查。</p>
        <footer>${button('dismiss', '暂不确认', '', 'line')}${button('review:confirm:' + img.id + ':' + view.rev, '已核对，图片与资料一致', 'Check', 'primary')}</footer>
      </div>
    </div>`,
    false
  )
  // A missing or unreadable file cannot be confirmed by accident.
  const el = $('.rvcompare img')
  const submit = $('.rvcompare .primary')
  submit.disabled = true
  el.onload = () => {
    submit.disabled = false
  }
  el.onerror = () => notify('图片无法读取，请恢复文件后再核对。', true)
  if (el.complete && el.naturalWidth > 0) submit.disabled = false
}
function rvSample(key) {
  const sample = view.report?.samples?.find((a) => a.key === key)
  if (!sample) throw new Error('当前内容已变更，请重新检查。')
  const [, i, end] = key.split('.')
  const grid = key === 'grid.ocr'
  const asset = grid ? view.selected : view.video
  if (sample.evidenceFile) {
    if (view.missingEvidence?.includes(key)) throw Error('该抽检画面已移走，请重新检查。')
    const report = rvReportFile(view)
    if (
      !report ||
      report.missing ||
      /[\\/]/.test(sample.evidenceFile) ||
      !/\.(png|jpe?g)$/i.test(sample.evidenceFile)
    )
      throw new Error('未找到抽检样帧，请重新检查。')
    const url = new URL(encodeURIComponent(sample.evidenceFile), report.url).href
    floatDialog(sample.label, pic({ url, label: sample.label }, 'zoomed'), false)
    $('#floating .zoomed').onerror = () => notify('抽检样帧已移走，请重新检查。', true)
    return
  }
  if (asset && /^mid\d+$/.test(end)) {
    const at = sample.second ?? sample.time ?? Number(sample.label.match(/([\d.]+)\s*秒/)?.[1])
    floatDialog(
      sample.label,
      '<video class="zoomed" controls playsinline preload="metadata" src="' + esc(asset.url) + '"></video>',
      false
    )
    const clip = $('#floating .zoomed')
    const seek = () => {
      clip.currentTime = Number.isFinite(at) ? at : asset.timeline?.[i]?.start || 0
    }
    clip.onerror = () => notify('成片文件不可用，请重新合成。', true)
    if (clip.readyState >= 1) seek()
    else clip.onloadedmetadata = seek
    return
  }
  const parts = grid ? [asset?.gridName] : [asset?.directory, asset?.frames?.[i]?.[end]]
  if (!asset || asset.missing || parts.some((s) => !s || /[\\/]/.test(s) || s === '..'))
    throw new Error('找不到对应画面，请检查作品文件。')
  const url = new URL(parts.map(encodeURIComponent).join('/'), asset.url).href
  floatDialog(sample.label, pic({ url, label: sample.label }, 'zoomed'), false)
  $('#floating .zoomed').onerror = () => notify('画面文件不可用，请检查作品文件。', true)
}
async function reviewCommand(value) {
  const [op, arg, detail] = value.split(':')
  if (['listen', 'acceptVoice', 'undoVoice', 'voiceEdit'].includes(op)) return rvVoiceAction(op, arg)
  if (op === 'source' && ['open', 'reveal'].includes(arg))
    return rpc('native.' + arg, { path: view.source.path })
  if (op === 'file') {
    const pack = view.artifacts.find((a) => a.id === arg && a.kind === 'export')
    const file = pack?.files[Number(detail)]
    if (!pack || pack.missing || !file || /[\\/]/.test(file) || !/\.(png|jpe?g|mp4|json|txt)$/i.test(file))
      throw new Error('文件不可用，请在访达中查看作品包。')
    return rpc('native.open', { path: pack.path + '/' + file })
  }
  if (['word', 'saveWord', 'undoWord'].includes(op)) {
    const hit = view.report?.hits[+arg]
    if (!hit || view.reportId !== detail) throw Error('请重新打开当前检查报告')
    if (op === 'word') {
      floatDialog(
        '确认这一处用词',
        '<p class="rvword">' +
          esc(hit.label) +
          ' · 「' +
          esc(hit.word) +
          '」</p>' +
          note(hit.reason || hit.advice) +
          note('仅在已核实依据或确认误报后保留原文。确认内容和时间会随作品包保存。') +
          '<textarea id="wordReason" rows="4" maxlength="500" placeholder="填写核实依据或误报原因"></textarea>' +
          button('review:saveWord:' + arg + ':' + detail, '确认并保留原文', 'Check', 'primary')
      )
      $('#wordReason').focus()
      return
    }
    await mutation('action', {
      action: 'reviewHit',
      reportId: detail,
      index: +arg,
      reason: $('#wordReason')?.value,
      confirmed: op === 'saveWord',
    })
    closeDialog()
    const next = view.wordReview.decisions.findIndex((x) => !x)
    reviewState.selected = next < 0 ? +arg : next
    draw(true)
    return
  }
  if (op === 'sample') return rvSample(arg)
  if (op === 'verify') return rvVerify(rvCheckImage(arg))
  if (op === 'confirm') {
    closeDialog()
    if (+detail !== view.rev) throw new Error('版本已更新，请重新核对图片。')
    const img = rvCheckImage(arg)
    await mutation('action', { action: 'confirmImage', imageId: img.id })
    draw()
    notify('已记录图片复核，请重新检查当前版本。')
    return
  }
  if (op === 'edit' || op === 'issue') {
    const item = op === 'edit' ? view.report?.hits[+arg] : +detail === view.rev && rvIssues(view)[+arg]
    if (!item) {
      draw()
      notify('当前内容已变更，请重新检查')
      return
    }
    if (item.code === 'ISOLATED_FOREGROUND') {
      const image = view.images.find((x) => x.id === item.key)
      if (image?.assetId && view.doc.assetId !== image.assetId)
        await mutation('change', { patch: { assetId: image.assetId } })
      ui.original = false
    }
    const target = rvTarget(view, item)
    if (target.field?.startsWith('style.')) ui.textOpen = true
    if (target.field === 'narration') ui.shotOpen = true
    if (target.field === 'product.brand' || target.field === 'product.price') ui.identityOpen = true
    await command(target.cmd)
    if (!target.field) return
    const field =
      document.querySelector('[data-field="' + target.field + '"]') ||
      (target.field === 'narration' && document.querySelector('[data-field="caption"]'))
    if (!field) return
    field.focus()
    const word = item.word || item.actual
    if (typeof word === 'string' && word) {
      const start = item.word ? item.start : field.value.indexOf(word)
      if (start >= 0 && field.value.slice(start, start + word.length) === word)
        field.setSelectionRange(start, start + word.length)
    }
    return
  }
  if (op === 'extra') {
    const d = view.doc
    if (rvRequired(d, arg)) throw new Error('主图和分镜用图自动加入作品包。')
    const extra = d.outputImages || []
    const outputImages = extra.includes(arg) ? extra.filter((id) => id !== arg) : [...extra, arg]
    await mutation('change', { patch: { outputImages } })
    reviewState.revision = view.rev
    notify('本次用图已更新，请重新检查。')
  }
  if (op === 'hit') {
    const h = view.report?.hits?.[Number(arg)]
    if (!h) {
      draw()
      notify('当前内容已变更，请重新检查')
      return
    }
    reviewState.selected = Number(arg)
    reviewState.scrollTo = h.key
  } else if (op === 'preview') {
    rvSync(view)
    reviewState.revision = view.rev
    reviewState.latestPack = view.pack?.id || ''
    reviewState.preview = arg
    if (ui.route !== 'out') goto('out')
  }
  draw()
}
function reviewMount() {
  if (ui.route === 'out') {
    document.querySelector('.rvoutlist .rvcurrent, .rvoutlist .rvison')?.scrollIntoView({ block: 'nearest' })
  } else if (ui.route === 'check' && reviewState.scrollTo) {
    const selected = document.querySelector('.rvmark[data-cmd="review:hit:' + reviewState.selected + '"]')
    selected?.scrollIntoView({ block: 'nearest' })
    reviewState.scrollTo = ''
  }
}
