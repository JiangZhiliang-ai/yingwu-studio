// Comfortable commercial narration. One extra second leaves room before the cut.
const charsPerSecond = 4.5
const [shortest, longest] = [4, 12]

export function speechSeconds(text) {
  const spoken = text?.match(/[\p{L}\p{N}]/gu)?.length ?? 0
  return spoken ? spoken / charsPerSecond + 1 : 0
}

// Suggested whole seconds for a shot. Speech may extend the request, never cut it.
export function shotSeconds(requested, text) {
  const seconds = Math.max(Math.round(Number(requested) || 0), Math.ceil(speechSeconds(text)))
  return Math.min(longest, Math.max(shortest, seconds))
}

export function pacingIssues({ seconds, caption }) {
  const speech = speechSeconds(caption)
  if (!speech || seconds - speech <= 4) return []
  const text = `画面 ${seconds} 秒，字幕约 ${Math.ceil(speech)} 秒可读完，停留偏长，可缩短镜头或补充内容`
  return [{ level: 'warn', text }]
}
