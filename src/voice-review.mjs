import { check, current, dirtyStyle, stamp } from './domain.mjs'
import { alignVoice } from './voice-align.mjs'

// The report is immutable. Decisions belong to document versions, not to the ASR output.
export function voiceReview(d) {
  if (dirtyStyle(d)) return null
  const video = current(d, 'video')
  const review = current(d, 'check')
  const r = review?.report
  if (!video?.hasAudio || !r?.voice || r.voice.status === 'silent') return null
  const segments = r.voice.segments ?? []
  const issues =
    r.quality?.metrics?.voice?.version === 2 || !Array.isArray(r.voice.segments)
      ? (r.quality?.issues ?? [])
      : alignVoice(d, video, r.voice).issues
  const digest = r.checkedFiles?.[video.file] ?? null
  const binding = stamp([review.id, video.id, digest, segments, d.shots, d.product])
  const items = issues
    .filter((i) => /^VOICE_(MISMATCH|NUMBER)$/.test(i.code))
    .filter((i) => /^voice\.shot\.\d+$/.test(i.key))
    .map((i) => {
      const shot = Number(i.key.split('.')[2])
      const start = video.timeline?.[shot]?.start ?? i.start
      const end =
        video.timeline?.[shot + 1]?.start ??
        start + (video.timeline?.[shot]?.seconds ?? d.shots[shot]?.seconds)
      const id = stamp([binding, shot, start, end, i.code, i.kind, i.ordinal, i.expected, i.actual])
      const decision = d.voiceReviews?.[id] ?? null
      return { ...i, shot, start, end, id, confirmed: !!decision, decision }
    })
  return {
    videoId: video.id,
    reportId: review.id,
    checkedAt: r.checkedAt,
    digest,
    status: r.voice.status,
    segments,
    items,
    pending: items.filter((i) => !i.confirmed).length,
  }
}

export function reviewVoice(d, p) {
  const result = voiceReview(d)
  const item = result?.items.find((i) => i.id === p.itemId)
  check(
    item && p.reportId === result.reportId && p.videoId === result.videoId,
    '成片或报告已变化，请重新核对口播。',
    'STALE'
  )
  check(typeof p.confirmed === 'boolean', '请指定确认或撤回')
  if (!p.confirmed) {
    check(item.confirmed, '当前口播差异尚未确认')
    delete d.voiceReviews[item.id]
    return
  }
  const seconds = item.end - item.start
  check(
    Number.isFinite(seconds) &&
      seconds > 0 &&
      Number.isFinite(p.playedSeconds) &&
      p.playedSeconds > 0 &&
      Math.abs(seconds - p.playedSeconds) <= 0.12,
    '请完整试听本镜后再确认。'
  )
  d.voiceReviews ??= {}
  d.voiceReviews[item.id] ??= {
    reportId: result.reportId,
    videoId: result.videoId,
    shot: item.shot,
    kind: item.kind ?? item.code,
    playedSeconds: p.playedSeconds,
    confirmedAt: new Date().toISOString(),
  }
}

export function voiceIssues(d, issues = []) {
  const review = voiceReview(d)
  if (!review?.items.length) return issues
  return [
    ...issues.filter((i) => !(/^VOICE_(MISMATCH|NUMBER)$/.test(i.code) && /^voice\.shot\.\d+$/.test(i.key))),
    ...review.items.filter((i) => !i.confirmed),
  ]
}

export function voiceWarning(d) {
  if (dirtyStyle(d)) return ''
  const voice = current(d, 'check')?.report?.voice
  const result = voiceReview(d)
  if (result?.items.length) return result.pending ? '口播有 ' + result.pending + ' 项待试听核对' : ''
  if (voice?.status === 'empty') return '音轨没有识别到文字，请核对口播'
  return voice?.matchesScript === false ? '口播转写与配音稿有差异，请对照成片核实' : ''
}
