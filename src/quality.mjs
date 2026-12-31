import { current, referenced } from './domain.mjs'
import { consistency } from './quality-text.mjs'
import { inspectVoice } from './voice-align.mjs'
export { consistency }

export async function inspectQuality({
  doc,
  base,
  sources = [],
  voice = { status: 'silent' },
  signal,
  progress,
  video = current(doc, 'video'),
}) {
  signal?.throwIfAborted()
  const { inspectImage, inspectVideo } = await import('./quality-media.mjs')
  const issues = consistency(doc, sources)
  const metrics = { images: [], video: null, voice: null }
  const ids = referenced(doc)
  for (const [i, id] of ids.entries()) {
    signal?.throwIfAborted()
    const img = doc.artifacts.find((a) => a.kind === 'image' && a.id === id)
    const label = id === doc.selected ? '主图' : '用图 ' + (i + 1)
    const result = await inspectImage(base, img, label, issues, signal)
    metrics.images.push(result)
    progress?.((i + 1) / (ids.length + Number(!!video)))
  }
  if (video) {
    signal?.throwIfAborted()
    metrics.video = { id: video.id, ...(await inspectVideo(base, video, doc, issues, signal)) }
    if (video.hasAudio) {
      const result = await inspectVoice(doc, video, voice, signal)
      metrics.voice = result.metrics
      issues.push(...result.issues)
    }
  }
  signal?.throwIfAborted()
  progress?.(1)
  return {
    issues,
    metrics,
    limits:
      '核对已填资料、文字、引用成图及当前成片。识别差异、画面相似度与平台用语提示需复核，无法据此认定广告依据、包装真伪或平台审核结果。',
  }
}
