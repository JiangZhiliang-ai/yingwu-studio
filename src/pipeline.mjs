import { sampleFiles } from './samples.mjs'
import { reviewOnDevice } from './semantic-review.mjs'
import { labelImage, labelVideo } from '../media/disclosure.mjs'
import { sampleVideo } from './frame-review.mjs'
import { voiceReview, voiceIssues, voiceWarning } from './voice-review.mjs'
import { cachedFiles, contentId } from './render-cache.mjs'
import { inspectQuality } from './quality.mjs'
import { dirname } from 'node:path'
import { existsSync } from 'node:fs'
import { recognize, cutout } from '../engines/vision/index.mjs'
import { analyzeProduct, produce, film, makeCopy, board } from './engines.mjs'
import { scanAudio } from '../engines/audio/index.mjs'
import { copyFile, writeFile, readFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { inspect } from '../content/index.mjs'
import {
  validateTask,
  wordReview,
  check,
  current,
  delivery,
  imageOf,
  platforms,
  referenced,
  reviewSources,
  scenes,
} from './domain.mjs'

async function review(d, base, signal, progress, stage, reportId) {
  const sources = reviewSources(d)
  const cache = { hits: 0, misses: 0 }
  const checkedFiles = {}
  const hashFile = async (file, key) => {
    const hash = await contentId(file, signal)
    checkedFiles[key ?? file.slice(base.length + 1)] = hash
    return hash
  }
  const readText = async (file, key) => {
    const result = await cachedFiles(
      { base, key: ['ppocr-v5-1', await hashFile(file, key)], files: [], signal },
      () => recognize(file, signal)
    )
    cache[result.hit ? 'hits' : 'misses']++
    return result.value
  }
  const ocr = [],
    ids = referenced(d)
  for (const id of ids) {
    signal.throwIfAborted()
    const img = imageOf(d, id)
    const label = (id === d.selected ? '主图' : img.label) + ' · 画面识别'
    let text = '',
      status = 'failed'
    try {
      text = await readText(join(base, img.file))
      status = text ? 'read' : 'empty'
      if (text) sources.push({ key: id + '.ocr', label, text })
    } catch (error) {
      signal.throwIfAborted()
      throw new Error(label + '未完成，不能使用未检查结果。' + error.message)
    }
    ocr.push({ id, label, status, text })
    progress((0.5 * ocr.length) / ids.length)
  }
  signal.throwIfAborted()
  const video = current(d, 'video')
  // OCR is sampled separately from the full-frame decode and black-frame scan.
  const additional = []
  const selected = d.selected ? imageOf(d) : null
  if (selected?.gridName)
    additional.push({
      key: 'grid.ocr',
      label: '九宫格',
      file: join(dirname(selected.file), selected.gridName),
    })
  if (video?.directory) {
    for (const [i, pair] of video.frames.entries()) {
      for (const [key, title] of [
        ['first', '首帧'],
        ['last', '尾帧'],
      ])
        additional.push({
          key: 'frame.' + i + '.' + key,
          label: '镜头 ' + (i + 1) + ' ' + title,
          file: join(dirname(video.file), video.directory, pair[key]),
        })
    }
  }
  const videoHash = video ? await hashFile(join(base, video.file)) : null
  let samplingWarning
  if (video?.timeline?.length) {
    try {
      additional.push(...(await sampleVideo({ base, video, hash: videoHash, stage, signal })))
    } catch (error) {
      signal.throwIfAborted()
      samplingWarning = '镜头中段加采未完成，请人工核对画面或重试检查。'
    }
  }
  const samples = []
  for (const { key, label, file, ...evidence } of additional) {
    signal.throwIfAborted()
    if (!file) await labelImage(join(stage, evidence.evidenceFile), { visible: !video?.labelId })
    const text = file
      ? await readText(join(base, file))
      : await readText(join(stage, evidence.evidenceFile), join(reportId, evidence.evidenceFile))
    samples.push({ key, label, ...evidence, status: text ? 'read' : 'empty', text })
    if (text) sources.push({ key, label, text })
    progress(0.5 + (0.16 * samples.length) / additional.length)
  }
  let voice = { status: 'silent' }
  if (video?.hasAudio) {
    const audio = await cachedFiles(
      {
        base,
        key: ['whisper-small-1', checkedFiles[video.file], d.platform, d.customWords],
        files: [],
        signal,
      },
      () => scanAudio(join(base, video.file), d, signal)
    )
    cache[audio.hit ? 'hits' : 'misses']++
    const data = audio.value
    const normalize = (s) =>
      s
        .normalize('NFKC')
        .toLowerCase()
        .replace(/[\p{P}\s]/gu, '')
    const expected = d.shots.map((s) => s.narration ?? s.caption).join('')
    const spoken = data.segments.map((s) => s.simplified).join('')
    voice = {
      ...data,
      status: data.segments.length ? 'read' : 'empty',
      matchesScript: normalize(expected) === normalize(spoken),
    }

    data.segments.forEach((segment, i) =>
      sources.push({
        key: 'voice.' + i,
        label: '口播 ' + segment.start.toFixed(2) + ' 秒',
        text: segment.simplified,
      })
    )
  }
  signal.throwIfAborted()
  const quality = await inspectQuality({
    doc: d,
    base,
    signal,
    sources,
    voice,
    video,
    progress: (n) => progress(0.68 + 0.3 * n),
  })
  if (samplingWarning)
    quality.issues.push({
      severity: 'warning',
      key: 'video',
      label: '成片',
      code: 'VIDEO_SAMPLING',
      message: samplingWarning,
    })
  const result = await inspect({
    sources,
    product: d.product,
    platform: d.platform,
    customWords: d.customWords,
  })
  return {
    ...result,
    quality,
    samples,
    cache,
    checkedFiles,
    voice,
    ocrEngine: ids.length ? 'studio-ocr' : null,
    detector: 'studio-words',
    ocr,
    sources,
    checkedAt: new Date().toISOString(),
    limits:
      (voice.status === 'silent' ? '' : '含口播转写，语音识别需复核。') +
      '检查发布文案、主图、分镜用图及字幕。' +
      (video
        ? '检查全片能否播放，文字抽检首尾帧' +
          (samples.some((s) => s.evidenceFile) ? '、中段及检测到的部分变化帧' : '') +
          '。'
        : '') +
      (samplingWarning || '') +
      '短暂文字仍可能漏检，识别结果和宣传依据需人工核对。',
  }
}

async function pack(d, folder, base, signal, rev, projectId) {
  validateTask('export', d)
  const files = []
  const put = async (name, source, legacy) => {
    signal.throwIfAborted()
    await copyFile(join(base, source), join(folder, name))
    const hash = report?.report?.checkedFiles?.[source]
    if (hash)
      check(
        (await contentId(join(folder, name), signal)) === hash,
        name + ' 在检查后已改变，请重新检查',
        'STALE'
      )
    if (legacy && !legacy.labelId) {
      if (name.endsWith('.mp4')) await labelVideo(join(folder, name), legacy.width, legacy.height, signal)
      else await labelImage(join(folder, name), { sample: !!legacy.sample })
    }
    files.push(name)
  }
  const print = async (name, data) => {
    await writeFile(
      join(folder, name),
      typeof data === 'string' ? data : JSON.stringify(data, null, 2),
      'utf8'
    )
    files.push(name)
  }
  const report = current(d, 'check'),
    video = current(d, 'video')
  const byId = new Map()
  for (const [j, id] of referenced(d).entries()) {
    const name =
      id === d.selected
        ? '商品主图.png'
        : (d.shots.some((s) => s.imageId === id) ? '分镜用图-' : '商品图-') + (j + 1) + '.png'
    byId.set(id, name)
    await put(name, imageOf(d, id).file, imageOf(d, id))
  }
  if (d.selected) {
    const item = imageOf(d)
    if (item.gridName) {
      await put(item.gridName, join(dirname(item.file), item.gridName), item)
      await put('摄影方案.json', join(dirname(item.file), '摄影方案.json'))
      if (item.sceneInfo) await print('背景生成参数.json', item.sceneInfo)
    }
  }
  if (d.draft.trim()) await print('发布文案.txt', d.draft)
  if (d.shots.length)
    await print('分镜.json', {
      ratio: d.ratio,
      shots: d.shots.map((s) => ({ ...s, image: byId.get(s.imageId) })),
    })
  if (video) {
    await put(video.hasAudio ? '配音短片.mp4' : '静音短片.mp4', video.file, video)
    if (video.directory) {
      const path = join(dirname(video.file), video.directory)
      const timeline = JSON.parse(await readFile(join(base, path, 'timeline.json'), 'utf8'))
      timeline.frames = video.frames.map((pair, i) => ({
        ...pair,
        first: '镜头' + (i + 1) + '-首帧.jpg',
        last: '镜头' + (i + 1) + '-尾帧.jpg',
      }))
      await print('成片时间线.json', timeline)
      for (const [i, pair] of video.frames.entries()) {
        await put('镜头' + (i + 1) + '-首帧.jpg', join(path, pair.first), video)
        await put('镜头' + (i + 1) + '-尾帧.jpg', join(path, pair.last), video)
      }
    }
  }
  const vr = voiceReview(d)
  const unresolved = report?.report.quality ? voiceIssues(d, report.report.quality.issues) : []
  if (report) {
    const saved = JSON.parse(await readFile(join(base, report.file), 'utf8'))
    check(JSON.stringify(saved) === JSON.stringify(report.report), '检查报告已改变，请重新检查', 'STALE')
    await print('检查报告.json', report.report)
    if (report.report.hits.length) await print('用词确认记录.json', wordReview(d))
    if (vr) await print('配音校对.json', vr)
    const hint = voiceWarning(d)
    const r = report.report
    for (const sample of r.samples ?? []) {
      if (sample.evidenceFile) {
        check(/^镜头\d+-抽检帧\d+\.jpg$/.test(sample.evidenceFile), '抽检记录无效，请重新检查')
        await put(sample.evidenceFile, join(dirname(report.file), sample.evidenceFile))
      }
    }
    if (r.quality) {
      await print(
        '质量检查.txt',
        [
          r.quality.limits,
          '',
          ...(unresolved.length
            ? unresolved.map(
                (i) => (i.severity === 'error' ? '冲突' : '复核') + '　' + i.label + '　' + i.message
              )
            : [vr?.items.length ? '配音已人工核对，无其他待处理项。' : '本次检查未发现资料冲突或媒体异常']),
        ].join('\n')
      )
    }
    await print(
      '用词检查.txt',
      [
        '合规辅助检查 · ' + r.result,
        ...(r.semantic
          ? [
              (r.semantic.status === 'local' ? '本机语义复核 · ' : '语义复核 · ') +
                r.semantic.model +
                '　新增 ' +
                r.semantic.added +
                ' 处',
            ]
          : []),
        r.disclaimer,
        r.scope,
        ...(r.generalVersion ? ['通用商品规则 ' + r.generalVersion] : []),
        ...(r.cosmeticsVersion ? ['化妆品规则 ' + r.cosmeticsVersion + '　生效日 ' + r.effectiveDate] : []),
        ...(r.ruleVersion ? ['场景规则版本 ' + r.ruleVersion + '，需结合商品资质和活动页面复核。'] : []),
        r.limits,
        ...(hint ? [hint] : []),
        ...(vr?.items.length
          ? [
              '口播已核对 ' +
                (vr.items.length - vr.pending) +
                ' / ' +
                vr.items.length +
                ' 项，详见配音校对.json。',
            ]
          : []),
        ...(r.voice?.segments || []).map(
          (seg) => '口播 ' + seg.start + ' 至 ' + seg.end + ' 秒　' + seg.simplified
        ),
        ...[...r.ocr, ...(r.samples ?? [])].map(
          (o) => o.label + '  ' + { read: '已识别', empty: '未读到文字', failed: '识别失败' }[o.status]
        ),
        '',
        r.hits.length ? '以下命中项已人工确认，详见用词确认记录.json' : '未命中本次词库',
        ...r.hits.map(
          (h) =>
            h.label +
            '  「' +
            h.word +
            '」  ' +
            h.category +
            '　' +
            h.level +
            '　' +
            h.reason +
            '　依据 ' +
            h.basis +
            (h.advice ? '  ' + h.ruleId + '  ' + h.advice : '') +
            (h.suggestion ? '  建议「' + h.suggestion + '」' : '')
        ),
      ].join('\n')
    )
  }
  const manifest = {
    schema: 1,
    projectId,
    revision: rev,
    product: d.product,
    platform: platforms[d.platform],
    created: new Date().toISOString(),
    images: referenced(d).map((id) => ({ id, filename: byId.get(id), style: imageOf(d, id).style })),
    reviewId: report.id,
    generalVersion: report.report.generalVersion,
    cosmeticsVersion: report.report.cosmeticsVersion,
    dictionaryVersion: report.report.dictionaryVersion,
    reviewResult: report.report.result,
    semantic: report.report.semantic,
    packaging: video?.cache?.shots?.map((s) => s.packaging || s.fallback || null),
    confirmedWords: wordReview(d).decisions.length,
    disclaimer: report.report.disclaimer,
    ...(report?.report.ruleVersion ? { ruleVersion: report.report.ruleVersion } : {}),
    sources: referenced(d).map((id) => {
      const img = imageOf(d, id)
      return {
        imageId: id,
        assetId: img.assetId ?? 'main',
        input: img.productSnapshot ?? null,
        confirmedFor: d.reviewedSnapshots?.[id] ?? null,
        layout: img.renderPlan?.layout,
        engine: img.engine,
        ...(img.sample ? { material: '示例素材' } : {}),
      }
    }),
    ...(vr ? { voiceReview: vr } : {}),
    quality: report?.report.quality ? { checked: true, issues: unresolved } : { checked: false },
    engines: {
      image: d.selected ? (imageOf(d).engine ?? 'sample') : null,
      video: video?.engine || null,
      mode: video?.mode || null,
      voice: video?.voice || null,
      wordCheck: report?.report.detector || null,
      ocr: report?.report.ocrEngine || null,
    },
    videoId: video?.id ?? null,
    warnings: delivery(d),
    files: [...files, '产出清单.json'],
  }
  await print('产出清单.json', manifest)
  return { files, warnings: manifest.warnings }
}

// Every adapter is given one immutable submission and a disposable staging folder.
export async function execute({ job, doc: d, base, stage, signal, progress, cloud }) {
  await mkdir(stage, { recursive: false })
  const original = join(base, d.source)
  const write = (name) => join(stage, name)
  signal.throwIfAborted()
  if (d.assist?.[job.kind]) check(cloud && !d.unreleased, '未启用团队模型，或新品仅限本机处理')
  switch (job.kind) {
    case 'compose':
      return d.assist?.compose ? cloud.compose(d, signal) : makeCopy(d, signal)
    case 'storyboard':
      return board(
        job.refresh.coverOnly ? { ...d, outputImages: [d.selected] } : d,
        job.refresh.count,
        signal
      )
    case 'ocr': {
      const text = await recognize(original, signal)
      if (!text?.trim())
        return { text: '', engine: 'studio-ocr', warning: '未读到包装文字，已保留原资料，可手动补充后继续' }
      check([...text].length <= 8000, '识别文字过多，请裁剪照片后再试')
      return { text, engine: 'studio-ocr' }
    }
    case 'cutout': {
      await cutout(original, write('透明主体.png'), signal)
      return { filename: '透明主体.png', engine: 'studio-cutout', model: 'u2netp' }
    }
    case 'analyze': {
      const result = await analyzeProduct(original, d.ocr, signal, d)
      await writeFile(write('商品分析候选.json'), JSON.stringify(result, null, 2))
      return { filename: '商品分析候选.json', engine: 'studio-poster', result }
    }
    case 'image':
      return produce({ cloud, doc: d, base, stage, signal, progress, refresh: job.refresh })
    case 'video': {
      const shots = d.shots.map((s) => {
        const asset = imageOf(d, s.imageId)
        check(existsSync(join(base, asset.file)), '镜头商品图已移走，请先恢复或更换图片', 'MISSING')
        const image =
          sampleFiles(asset)?.image ||
          join(base, asset.videoSource ? join(dirname(asset.file), asset.videoSource) : asset.file)
        const motion =
          asset.foreground && asset.background
            ? {
                source: join(dirname(image), asset.background),
                foreground: join(dirname(image), asset.foreground),
                productBox: asset.productBox,
                scene: asset.style.scene,
                seed: asset.sceneInfo.seed,
              }
            : null
        return { ...s, image, motion }
      })
      return film({ cloud, doc: d, base, stage, shots, signal, progress, refresh: job.refresh })
    }
    case 'check': {
      const report = await review(d, base, signal, (n) => progress(n * 0.85), stage, job.id)
      progress(0.85)
      if (d.assist?.check) await cloud.review(report, d, signal)
      else if (!cloud) await reviewOnDevice(report, d, signal)
      else report.reviewMode = 'team-rules'
      signal.throwIfAborted()
      report.checkedAt = new Date().toISOString()
      progress(0.99)
      await writeFile(write('检查报告.json'), JSON.stringify(report, null, 2), 'utf8')
      return { filename: '检查报告.json', report, cache: report.cache }
    }
    case 'export':
      return await pack(d, stage, base, signal, job.rev, job.pid)
    default:
      throw new Error('未注册该任务')
  }
}
