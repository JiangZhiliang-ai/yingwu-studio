import { voiceReview, voiceIssues, voiceWarning } from './voice-review.mjs'
import { defaultVoice } from './voice-default.mjs'
import { dictionaryVersion } from '../content/dictionary.mjs'
import { ruleVersion } from '../content/commerce.mjs'
import { consistency } from './quality-text.mjs'
import { imageEngine, posterEngine } from './config.mjs'
// 纯业务规则。存储、界面和外部生成服务均不参与版本判定。
import { createHash, randomInt } from 'node:crypto'
import { generalVersion } from '../content/general.mjs'
import { cosmeticsVersion, categories, effectOptions, disclaimer } from '../content/cosmetics.mjs'
// The processing version is shared by personal review keys and batch resume.
export const semanticVersion = 'local-semantic-v2'
export function reviewComplete(d, report) {
  if (d.assist?.check) return ['done', 'demo'].includes(report?.semantic?.status)
  return report?.semantic?.status === 'local' || (report?.reviewMode === 'team-rules' && !report.semantic)
}
export const scenes = {
  water: '水光石台',
  rock: '暗岩光束',
  shore: '海岸白沙',
  velvet: '丝绒红幕',
  mist: '晨雾花园',
  stone: '暖调石阶',
  beach: '海岛晴空',
  garden: '阳光果园',
  orange: '鲜橙水花',
  white: '纯白背景',
}
export const platforms = { douyin: '抖音', xiaohongshu: '小红书', taobao: '淘宝', jd: '京东' }
export const tasks = {
  compose: '生成文案',
  storyboard: '自动分镜',
  ocr: '识别包装',
  analyze: '商品分析',
  cutout: '提取主体',
  image: '制作商品图',
  video: '合成短片',
  check: '合规辅助检查',
  export: '导出作品包',
}
export const stamp = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
export function check(valid, message, code = 'INVALID') {
  if (!valid) throw Object.assign(new Error(message), { code })
}
function text(value, max, min = 0) {
  check(
    typeof value === 'string' &&
      [...value].length <= max &&
      value.trim().length >= min &&
      !value.includes('\0'),
    '内容为空或超出 ' + max + ' 字，请修改后再试'
  )
  return value
}
function pick(value, choices) {
  check(choices.includes(value), '选项无效')
  return value
}
function fields(obj, keys) {
  check(
    obj && typeof obj === 'object' && !Array.isArray(obj) && Object.keys(obj).every((k) => keys.includes(k)),
    '不支持的字段'
  )
}

export function makeDoc(name, sample) {
  const product = sample
    ? { name: 'MORI 鲜橙气泡水', spec: '330 mL', facts: '鲜橙风味、细密气泡、便携罐装', category: '非化妆品' }
    : { name: text(name, 60, 1), spec: '', facts: '' }
  return {
    product,
    sample,
    sceneSeed: randomInt(2 ** 32),
    source: 'source.png',
    assets: [{ id: 'main', file: 'source.png', label: '主素材', ocr: '', cut: null }],
    assetId: 'main',
    outputImages: [],
    creative: {},
    cut: null,
    ocr: '',
    platform: 'douyin',
    customWords: [],
    draft: sample ? '一口鲜橙，气泡绽放。冰镇后的 MORI 鲜橙气泡水，是夏日午后的最佳搭档。' : '',
    variant: 0,
    copyBase: null,
    style: { scene: 'orange', ratio: '1:1', title: '', subtitle: '' },
    selected: null,
    shots: [],
    ratio: '9:16',
    artifacts: [],
  }
}
// Legacy projects have a single source with separate OCR and cutout fields.
export function normalizeDoc(d, projectId) {
  // The project UUID supplies a stable random fallback for pre-upgrade snapshots.
  if (projectId && d.sceneSeed == null) d.sceneSeed = parseInt(stamp(projectId).slice(0, 8), 16)
  d.assets ??= [{ id: 'main', file: d.source, label: '主素材', ocr: d.ocr, cut: d.cut }]
  if (d.sample && d.product.category === undefined && d.product.name === 'MORI 鲜橙气泡水')
    d.product.category = '非化妆品'
  d.assetId ??= 'main'
  d.outputImages ??= []
  d.creative ??= {}
  return d
}
export function imageOf(d, id = d.selected) {
  const image = d.artifacts.find((a) => a.id === id && a.kind === 'image')
  check(image, '请先制作或选用一张本商品的图片', 'NO_IMAGE')
  return image
}
export function patchDoc(d, patch) {
  fields(patch, [
    'product',
    'platform',
    'draft',
    'customWords',
    'style',
    'shots',
    'ratio',
    'selected',
    'ocr',
    'voice',
    'videoEngine',
    'imageEngine',
    'sceneSeed',
    'assetId',
    'outputImages',
    'creative',
    'posterEngine',
    'storyEngine',
    'voiceName',
    'unreleased',
    'assist',
  ])
  if (patch.unreleased !== undefined) {
    check(typeof patch.unreleased === 'boolean', '请确认是否为未上市新品')
    d.unreleased = patch.unreleased
    if (d.unreleased) {
      d.assist = {}
      d.posterEngine = 'local'
      d.storyEngine = 'local'
      if (!['local', 'diffusion'].includes(d.imageEngine)) d.imageEngine = 'local'
      if (!['motion', 'local'].includes(d.videoEngine)) d.videoEngine = 'local'
    }
  }
  if (patch.assist !== undefined) {
    fields(patch.assist, ['compose', 'image', 'video', 'check'])
    check(
      Object.values(patch.assist).every((v) => typeof v === 'boolean'),
      '请核对云端选项'
    )
    check(!d.unreleased || !Object.values(patch.assist).some(Boolean), '新品仅使用本机处理')
    const next = { ...d.assist, ...patch.assist }
    if (Boolean(next.image) !== Boolean(d.assist?.image) && d.selected) d.pendingImage = true
    d.assist = next
  }
  if (patch.product !== undefined) {
    fields(patch.product, [
      'name',
      'spec',
      'facts',
      'price',
      'brand',
      'category',
      'registration',
      'effects',
      'evidence',
    ])
    const p = { ...d.product, ...patch.product }
    if (typeof p.name !== 'string' || !p.name.trim())
      throw Object.assign(new Error('请填写商品名称'), { code: 'INVALID', field: 'product.name' })
    d.product = { name: text(p.name, 60, 1), spec: text(p.spec, 80), facts: text(p.facts, 600) }
    for (const key of ['brand', 'price']) if (p[key] !== undefined) d.product[key] = text(p[key], 80).trim()
    if (p.category !== undefined) d.product.category = pick(p.category, ['', ...categories])
    if (p.registration !== undefined) d.product.registration = text(p.registration, 100).trim()
    if (p.evidence !== undefined) d.product.evidence = text(p.evidence, 1000).trim()
    if (p.effects !== undefined) {
      check(Array.isArray(p.effects) && p.effects.length <= effectOptions.length, '请选择备案功效')
      d.product.effects = [...new Set(p.effects.map((effect) => pick(effect, effectOptions)))]
    }
  }
  if (patch.assetId !== undefined && patch.assetId !== d.assetId) {
    const target = d.assets.find((a) => a.id === patch.assetId)
    check(target, '当前项目中找不到指定素材', 'NO_ASSET')
    d.assetId = target.id
    d.source = target.file
    d.ocr = target.ocr
    d.cut = target.cut
    d.pendingImage = true
  }
  if (patch.creative !== undefined) {
    fields(patch.creative, ['category', 'layout', 'lighting', 'prompt'])
    const prev = stamp(d.creative)
    for (const [key, v] of Object.entries(patch.creative)) {
      if (v === null || v === '') delete d.creative[key]
      else
        d.creative[key] =
          key === 'layout'
            ? pick(v, ['auto', 'left', 'right', 'center'])
            : text(v, key === 'prompt' ? 600 : 100, 1).trim()
    }
    if (prev !== stamp(d.creative)) d.pendingImage = true
  }
  if (patch.outputImages !== undefined) {
    check(Array.isArray(patch.outputImages) && patch.outputImages.length <= 100, '附加作品图最多 100 张')
    d.outputImages = [
      ...new Set(
        patch.outputImages.map((id) => {
          check(typeof id === 'string', '作品图编号无效')
          return imageOf(d, id).id
        })
      ),
    ]
  }
  if (patch.posterEngine !== undefined) d.posterEngine = pick(patch.posterEngine, ['local', 'ark'])
  if (patch.storyEngine !== undefined) d.storyEngine = pick(patch.storyEngine, ['local', 'agnes'])
  if (patch.voiceName !== undefined) {
    const name = text(patch.voiceName, 64, 1).trim()
    check(/^[\p{L}][\p{L} .()0-9_-]*$/u.test(name), '配音名称无效')
    d.voiceName = name
  }
  if (
    (patch.imageEngine !== undefined && patch.imageEngine !== d.imageEngine) ||
    (patch.sceneSeed !== undefined && patch.sceneSeed !== d.sceneSeed)
  )
    d.pendingImage = true
  if (patch.sceneSeed !== undefined) {
    check(
      patch.sceneSeed === null ||
        (Number.isInteger(patch.sceneSeed) && patch.sceneSeed >= 0 && patch.sceneSeed <= 0xffffffff),
      '场景变化设置无效'
    )
    d.sceneSeed = patch.sceneSeed ?? randomInt(2 ** 32)
  }
  if (patch.videoEngine !== undefined) d.videoEngine = pick(patch.videoEngine, ['local', 'motion', 'agnes'])
  if (patch.voice !== undefined) d.voice = pick(patch.voice, ['say', 'none'])
  if (patch.imageEngine !== undefined)
    d.imageEngine = pick(patch.imageEngine, ['local', 'grsai', 'seedream', 'diffusion'])
  if (d.unreleased)
    check(
      ['local', 'diffusion'].includes(d.imageEngine) &&
        ['motion', 'local'].includes(d.videoEngine) &&
        d.posterEngine === 'local' &&
        d.storyEngine === 'local',
      '未上市新品仅支持本机模式'
    )
  if (d.assist?.image) check(!d.imageEngine || d.imageEngine === 'local', '请先关闭空景生图')
  if (d.assist?.video) check(!d.videoEngine || d.videoEngine === 'local', '请先关闭空景视频')
  if (patch.platform !== undefined) d.platform = pick(patch.platform, Object.keys(platforms))
  if (patch.ocr !== undefined) {
    d.ocr = text(patch.ocr, 8000)
    const asset = d.assets.find((a) => a.id === d.assetId)
    asset.ocr = d.ocr
    if (d.ocr.trim()) delete asset.ocrNotice
  }
  if (patch.draft !== undefined) {
    d.draft = text(patch.draft, 5000)
    d.copyOrigin = { engine: 'manual' }
    d.copyBase = copyBase(d)
  }
  if (patch.customWords !== undefined) {
    check(Array.isArray(patch.customWords) && patch.customWords.length <= 150, '最多使用 150 个自定义词')
    d.customWords = [...new Set(patch.customWords.map((w) => text(w, 64, 1).trim()))]
  }
  if (patch.selected !== undefined) {
    const img = imageOf(d, patch.selected)
    d.selected = img.id
    const origin = d.assets.find((a) => a.id === (img.assetId ?? 'main'))
    if (origin) {
      d.assetId = origin.id
      d.source = origin.file
      d.ocr = origin.ocr
      d.cut = origin.cut
    }
    if (img.creative) d.creative = { ...img.creative }
    if (img.sceneInfo) d.sceneSeed = img.sceneInfo.seed
    d.pendingImage = false
    d.style = { ...img.style }
  }
  if (patch.style !== undefined) {
    fields(patch.style, ['scene', 'ratio', 'title', 'subtitle'])
    const s = { ...d.style, ...patch.style }
    d.style = {
      scene: pick(s.scene, Object.keys(scenes)),
      ratio: pick(s.ratio, ['1:1', '3:4', '9:16', '16:9']),
      title: text(s.title, 20),
      subtitle: text(s.subtitle, 48),
    }
  }
  if (patch.ratio !== undefined) d.ratio = pick(patch.ratio, ['9:16', '1:1', '16:9'])
  if (patch.shots !== undefined) {
    d.board = null
    check(Array.isArray(patch.shots) && patch.shots.length <= 9, '最多 9 个镜头')
    d.shots = patch.shots.map((s) => {
      fields(s, ['imageId', 'seconds', 'caption', 'seed', 'narration', 'camera'])
      check(Number.isInteger(s.seconds) && s.seconds >= 2 && s.seconds <= 8, '每镜需 2 到 8 秒')
      check(typeof s.imageId === 'string', '镜头必须引用项目图片')
      const shot = { imageId: imageOf(d, s.imageId).id, seconds: s.seconds, caption: text(s.caption, 48) }
      if (s.seed !== undefined) {
        check(Number.isInteger(s.seed) && s.seed >= 0 && s.seed <= 0xffffffff, '镜头效果设置无效')
        shot.seed = s.seed
      }
      if (s.narration !== undefined) shot.narration = text(s.narration, 48)
      // Old projects without a camera use the seed to choose their zoom.
      // An explicit push overrides even an odd seed, so retain it in that case.
      if (s.camera !== undefined && (s.camera !== 'push' || s.seed !== undefined))
        shot.camera = pick(s.camera, ['push', 'pull', 'pan'])
      return shot
    })
  }
}
export const copyBase = (d) => stamp([d.product, d.platform])
export const copyChanged = (d) => Boolean(d.draft && d.copyBase !== copyBase(d))
export const dirtyStyle = (d) =>
  !!d.selected && (Boolean(d.pendingImage) || stamp(d.style) !== stamp(imageOf(d).style))
// Bind a review to the actual rendered video and its shot offsets.
function shotStarts(d, video) {
  let elapsed = 0
  return d.shots.map((shot, index) => {
    const start = video?.timeline?.[index]?.start ?? elapsed
    elapsed += shot.seconds
    return start
  })
}
export function keyFor(kind, d) {
  switch (kind) {
    case 'compose':
      return stamp([
        d.product,
        d.platform,
        d.draft,
        posterEngine(d),
        d.unreleased,
        d.assist?.compose,
        d.customWords,
      ])
    case 'storyboard':
      return stamp([
        d.draft,
        d.ratio,
        d.shots,
        d.selected,
        d.storyEngine,
        d.outputImages,
        d.unreleased,
        d.artifacts.filter((x) => x.kind === 'image').map((x) => x.id),
      ])
    case 'ocr':
      return stamp(['studio-ocr-v1', d.source, d.ocr])
    case 'analyze':
      return stamp(['studio-poster', d.source, d.ocr, posterEngine(d)])
    case 'cutout':
      return stamp(['studio-cutout-v1', d.source, d.cut])
    case 'image':
      return stamp([
        d.cut || d.source,
        d.style,
        imageEngine(d),
        d.sceneSeed,
        ...(d.assist?.image ? ['ark-background'] : []),
        d.product,
        d.platform,
        d.creative,
      ])
    case 'video':
      return stamp([
        'studio-video-v2',
        ...(d.assist?.video ? ['ark-video'] : []),
        d.ratio,
        d.shots,
        d.voice || process.env.STUDIO_DRAMA_VOICE || 'none',
        d.voiceName || process.env.STUDIO_DRAMA_VOICE_NAME || (d.voice === 'say' ? defaultVoice() : 'Tingting'),
        d.videoEngine || process.env.STUDIO_DRAMA_VIDEO || 'local',
      ])
    case 'check':
      const video = current(d, 'video')
      return stamp([
        'studio-ocr-v1',
        d.product,
        d.platform,
        d.customWords,
        d.draft,
        d.selected,
        d.shots,
        d.ratio,
        'media-quality-v5',
        dictionaryVersion(d.platform),
        d.assist?.check ? 'semantic-v3' : semanticVersion,
        cosmeticsVersion,
        ...(!d.product.category || d.product.category === '非化妆品' ? [generalVersion] : []),
        ...(ruleVersion(d.platform) ? [ruleVersion(d.platform)] : []),
        d.outputImages,
        d.reviewedSnapshots,
        video?.hasAudio || video?.file ? video.id : null,
        shotStarts(d, video),
      ])
    case 'export':
      // Only decisions for the active report affect its package. Preserve unrelated history.
      const decisions =
        voiceReview(d)
          ?.items.filter((i) => i.confirmed)
          .map((i) => [i.id, i.decision]) ?? []
      return stamp([
        keyFor('check', d),
        current(d, 'check')?.id,
        current(d, 'video')?.id,
        copyChanged(d),
        ...decisions,
        wordReview(d)?.decisions,
      ])
    default:
      check(false, '不支持的任务类型')
  }
}
export const current = (d, kind) => {
  const key = keyFor(kind, d)
  return d.artifacts.find((a) => a.kind === kind && a.key === key) || null
}
export function wordReview(d) {
  const item = dirtyStyle(d) ? null : current(d, 'check')
  if (!item?.report?.hits) return null
  const decisions = item.report.hits.map((h, index) => d.wordDecisions?.[stamp([item.id, index, h])] ?? null)
  return { reportId: item.id, decisions, pending: decisions.filter((x) => !x).length }
}
export function reviewHit(d, { reportId, index, reason, confirmed }) {
  const review = wordReview(d)
  check(review && reportId === review.reportId && Number.isInteger(index), '请重新打开当前报告', 'STALE')
  const hit = current(d, 'check').report.hits[index]
  check(hit && typeof confirmed === 'boolean', '请指定要处理的命中项')
  const id = stamp([reportId, index, hit])
  d.wordDecisions ??= {}
  if (!confirmed) {
    delete d.wordDecisions[id]
    return
  }
  check(
    typeof reason === 'string' && reason.trim().length > 0 && reason.length <= 500,
    '请填写核实依据或误报原因（500字以内）'
  )
  d.wordDecisions[id] ??= {
    reportId,
    index,
    key: hit.key,
    label: hit.label,
    word: hit.word,
    start: hit.start,
    end: hit.end,
    level: hit.level,
    reason: reason.trim(),
    confirmedAt: new Date().toISOString(),
  }
}
export function validateTask(kind, d) {
  pick(kind, Object.keys(tasks))
  if (kind === 'export' && !dirtyStyle(d)) {
    const hard = issuesFor(d).filter((i) => i.severity === 'error' || i.code === 'ISOLATED_FOREGROUND')
    check(
      !hard.length,
      hard
        .slice(0, 4)
        .map((i) => i.label + ' ' + i.message)
        .join('。'),
      'QUALITY_BLOCKED'
    )
  }
  if (kind === 'video') check(d.shots.length, '请先把商品图加入分镜')
  if (kind === 'check' || kind === 'export') {
    check(
      d.selected || d.outputImages?.length || d.draft.trim() || d.shots.length,
      '请先准备图片、文案或分镜'
    )
    check(!dirtyStyle(d), '图片设置尚未制作，请先制作商品图或恢复已选图的设置', 'UNRENDERED')
    if (kind === 'export') {
      const review = wordReview(d)
      check(review, '请先对当前版本进行合规辅助检查', 'CHECK_REQUIRED')
      const report = current(d, 'check').report
      check(reviewComplete(d, report), '未完成审核，请重新检查', 'INCOMPLETE')
      check(
        !review.pending,
        '还有 ' + review.pending + ' 处用词待修改或逐条确认，请查看合规辅助检查',
        'REVIEW_REQUIRED'
      )
      check(
        !report.missing?.length,
        '信息不足，请补充商品资料或明确选择非化妆品：' + report.missing?.join('、'),
        'PROFILE_REQUIRED'
      )
    }
  }
}
export function reviewSources(d) {
  const sources = [{ key: 'draft', label: '发布文案', text: d.draft }]
  const video = current(d, 'video')
  const starts = shotStarts(d, video)
  d.shots.forEach((shot, i) => {
    sources.push({
      key: 'shot.' + i,
      label: '镜头 ' + (i + 1) + ' · ' + starts[i] + ' 秒',
      text: shot.caption,
    })
    if (shot.narration && shot.narration !== shot.caption)
      sources.push({ key: 'narration.' + i, label: '镜头 ' + (i + 1) + ' 配音稿', text: shot.narration })
  })
  for (const id of referenced(d)) {
    const img = imageOf(d, id),
      label = id === d.selected ? '主图' : img.label
    for (const [field, name] of [
      ['title', '标题'],
      ['subtitle', '副标题'],
    ]) {
      if (img.style[field])
        sources.push({ key: id + '.' + field, label: label + name, text: img.style[field] })
    }
  }
  return sources
}
export const referenced = (d) => [
  ...new Set([d.selected, ...d.shots.map((s) => s.imageId), ...(d.outputImages ?? [])].filter(Boolean)),
]
export function fixHit(d, index) {
  const report = current(d, 'check')?.report
  check(report && Number.isInteger(index), '请先重新检查', 'STALE')
  const hit = report.hits[index]
  check(hit?.suggestion, '请手动核实并修改')
  const shot = /^shot\.(\d+)$/.exec(hit.key)
  check(shot || hit.key === 'draft', '画面中的文字需要在商品图页修改并重新制作')
  const value = shot ? d.shots[+shot[1]].caption : d.draft
  check(value.slice(hit.start, hit.end) === hit.word, '文字已有变化，请重新检查', 'STALE')
  const fixed = value.slice(0, hit.start) + hit.suggestion + value.slice(hit.end)
  if (shot) d.shots[+shot[1]].caption = text(fixed, 48)
  else d.draft = text(fixed, 5000)
}
export function issuesFor(d) {
  const report = dirtyStyle(d) ? null : current(d, 'check')?.report
  if (report?.quality) return voiceIssues(d, report.quality.issues)
  const issues = consistency(d)
  // A new draft invalidates the written review, but a known defect belongs
  // to the same immutable file until a newer inspection replaces it.
  const ids = new Set(referenced(d))
  const video = current(d, 'video')?.id
  if (video) ids.add(video)
  for (const item of d.artifacts) {
    if (!ids.size) break
    if (item.kind !== 'check') continue
    const quality = item.report?.quality
    if (!quality?.metrics) continue
    const inspected = [...quality.metrics.images.map((i) => i.id), quality.metrics.video?.id].filter((id) =>
      ids.has(id)
    )
    for (const id of inspected) {
      ids.delete(id)
      const key = id === video ? 'video' : id
      for (const error of quality.issues) {
        if (
          error.key === key &&
          error.severity === 'error' &&
          /^(IMAGE_|VIDEO_|AUDIO_|PRODUCT_CROP|TEXT_CROP|BLACK_FRAME)/.test(error.code)
        )
          issues.push(error)
      }
    }
  }
  return issues
}
export function delivery(d) {
  const warnings = (d.assets || []).map((a) => a.ocrNotice).filter(Boolean)
  const report = dirtyStyle(d) ? null : current(d, 'check')?.report
  if (!report) warnings.push('导出前请检查当前版本')
  else {
    warnings.push(disclaimer)
    if (!reviewComplete(d, report)) warnings.push('未完成审核，请重新检查')
    if (report.missing?.length) warnings.push('信息不足，请核对' + report.missing.join('、'))
    const pending = wordReview(d)?.pending
    if (pending) warnings.push('有 ' + pending + ' 处用词需核实')
    else if (report.hits.length) warnings.push('已人工确认 ' + report.hits.length + ' 处用词，详见确认记录')
    if (!report.supported) warnings.push('缺少该平台专属词库')
    const hint = voiceWarning(d)
    if (hint) warnings.push(hint)
    if ([...report.ocr, ...(report.samples ?? [])].some((o) => o.status !== 'read'))
      warnings.push('部分画面未读出文字，请核对原图')
  }
  if (copyChanged(d)) warnings.push('资料或平台已改，文案需复核')
  if (d.shots.length && !current(d, 'video')) warnings.push('当前分镜尚未合成，仅含分镜和用图')
  if (!d.draft.trim()) warnings.push('未填写发布文案')
  for (const issue of issuesFor(d)) warnings.push(issue.label + ' ' + issue.message)
  return [...new Set(warnings)]
}
