import { splitCaptions } from '../../content/index.mjs'
import { check } from '../../media/common.mjs'
import { pacingIssues, shotSeconds } from './pacing.mjs'

// Compare labels by letters and digits, ignoring width, case, spacing and punctuation.
const plain = (value) =>
  String(value ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '')

// Models may wrap the object in a sentence or a code fence.
function readPlan(reply) {
  try {
    return JSON.parse(reply.slice(reply.indexOf('{'), reply.lastIndexOf('}') + 1))
  } catch {
    throw new Error('分镜模型没有返回可用的结果，请重试')
  }
}

function keywordsOf(label) {
  const text = plain(label)
  const values = [text]
  for (const token of text.match(/[\p{Script=Han}]{2,}/gu) ?? []) {
    const chars = Array.from(token)
    for (let j = 0; j < chars.length - 1; j++) values.push(chars[j] + chars[j + 1])
  }
  return [...new Set(values)]
}

function chooseScene(caption, assets, usage, index) {
  const text = plain(caption)
  const hits = assets.map((image, i) => {
    const score = Math.max(...image.keywords.map((w) => (text.includes(w) ? w.length : 0)))
    return {
      i,
      score,
      used: usage[i],
      distance: (i - (index % assets.length) + assets.length) % assets.length,
    }
  })
  hits.sort((a, b) => b.score - a.score || a.used - b.used || a.distance - b.distance)
  usage[hits[0].i]++
  return assets[hits[0].i].key
}

// Captions remain verbatim. Only scene selection and pacing are delegated.
export async function arrange({ text, images, count, mode = 'local', signal }) {
  signal?.throwIfAborted()
  check(typeof text === 'string' && text.trim(), '请先填写发布文案')
  check(Array.isArray(images) && images.length, '请至少选择一张已制作的商品图')
  check(mode === 'local' || mode === 'agnes', '分镜模式仅支持 local 或 agnes')
  const n = count ?? Math.max(1, Math.min(3, images.length), Math.ceil([...text].length / 48))
  check(Number.isInteger(n) && n >= 1 && n <= 9, '请选择 1 至 9 个镜头')
  check([...text].length <= n * 48, '文字超过当前镜头容量，请增加镜头或缩短文案')
  const captions = splitCaptions(text, n)
  check(
    captions.every((c) => Array.from(c).length <= 48),
    '有字幕超过 48 个字，请缩短文案或增加镜头'
  )
  const seen = new Set()
  const assets = images.map((image, index) => {
    check(typeof image?.id === 'string' && image.id.trim() && !seen.has(image.id), '图片编号缺失或重复')
    seen.add(image.id)
    const label = String(image.label || '商品图').slice(0, 100)
    return { id: image.id, key: '图' + (index + 1), label, keywords: keywordsOf(label) }
  })
  const names = new Map(assets.map((item) => [item.key, item]))
  let proposed
  if (mode === 'agnes') {
    const { textPlan } = await import('./agnes.mjs')
    const response = await textPlan({
      captions,
      assets: assets.map(({ key, label }) => ({ key, label })),
      signal,
    })
    proposed = readPlan(response)
  } else {
    const usage = assets.map(() => 0)
    proposed = {
      storyboards: captions.map((caption, i) => ({
        scene: chooseScene(caption, assets, usage, i),
        duration: 4,
      })),
    }
  }
  signal?.throwIfAborted()
  check(Array.isArray(proposed?.storyboards) && proposed.storyboards.length === n, '分镜数量与要求不符')
  const warnings = []
  const preflight = []
  const shots = proposed.storyboards.map((sb, i) => {
    const image = names.get(plain(sb?.scene))
    check(image, '分镜引用了未知图片')
    const caption = captions[i]
    const estimated = shotSeconds(sb.duration, caption)
    if (estimated > 8) warnings.push('镜头 ' + (i + 1) + ' 旁白预计较长，配音时可能延长画面')
    const seconds = Math.min(8, estimated)
    for (const issue of pacingIssues({ seconds, caption })) {
      preflight.push({ number: i + 1, ...issue })
      warnings.push('镜头 ' + (i + 1) + ' ' + issue.text)
    }
    return { imageId: image.id, caption, seconds }
  })
  return { mode, shots, warnings, preflight }
}
