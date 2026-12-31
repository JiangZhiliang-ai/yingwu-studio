import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'

// Keep the decimal point and currency/percentage signs when aligning text. The
// original ASR segments, including their timestamps, are never rewritten.
const normalized = (value) =>
  String(value ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s+/gu, '')
    .replace(/\p{P}/gu, (c, i, s) => {
      if (c === '.' && /\d/.test(s[i - 1]) && /\d/.test(s[i + 1])) return c
      if (/\d/.test(s[i - 1]) && /\d/.test(s[i + 1]))
        return c === ',' && /^\d{3}(?!\d)/.test(s.slice(i + 1)) ? '' : c
      return /[%+-]/.test(c) ? c : ''
    })

// A single Whisper segment can span several shots. Globally align characters before
// attributing a discrepancy to the corresponding shot in the rendered timeline.
function align(script, segments, metrics) {
  const expected = script.flat()
  const actual = Array.from(normalized(segments.map((s) => s.simplified || s.text).join('')))
  Object.assign(metrics, {
    expected: expected.length,
    transcribed: actual.length,
    segments: segments.length,
    matched: expected.join('') === actual.join(''),
  })
  if (metrics.matched) return script.map((part) => part.join(''))
  if (!actual.length) return script.map(() => '')
  if (!expected.length || actual.length * expected.length > 1_000_000) return null
  const owners = script.flatMap((part, i) => part.map(() => i))
  const distance = Array.from({ length: expected.length + 1 }, () => new Uint32Array(actual.length + 1))
  for (let j = 0; j <= actual.length; j++) distance[0][j] = j
  for (let i = 1; i <= expected.length; i++) {
    distance[i][0] = i
    for (let j = 1; j <= actual.length; j++)
      distance[i][j] = Math.min(
        distance[i - 1][j - 1] + Number(expected[i - 1] !== actual[j - 1]),
        distance[i - 1][j] + 1,
        distance[i][j - 1] + 1
      )
  }
  let i = expected.length,
    j = actual.length
  metrics.edits = distance[i][j]
  const heard = script.map(() => [])
  while (i || j) {
    if (i && j && distance[i][j] === distance[i - 1][j - 1] + Number(expected[i - 1] !== actual[j - 1]))
      heard[owners[--i]].push(actual[--j])
    else if (j && distance[i][j] === distance[i][j - 1] + 1)
      heard[owners[Math.max(0, i - 1)]].push(actual[--j])
    else i--
  }
  return heard.map((part) => part.reverse().join(''))
}

const labels = { price: '金额', spec: '规格', number: '数字' }
// Include spoken quantities. A single 一 in 一夏 or 一下 is not a quantity.
const amount =
  /(?<ratio>百分之)?(?<currency>¥)?(?<digits>[-+]?(?:\d+(?:\.\d+)?|[零〇一二两三四五六七八九十百千万亿]+(?:点[零〇一二三四五六七八九]+)?))(?:(?<price>元(?!素|气)(?:[\d零一二三四五六七八九](?:角|毛)(?:[\d零一二三四五六七八九]分)?)?|块钱?(?:[\d零一二两三四五六七八九]{1,2}(?:角|毛)?(?:[\d零一二三四五六七八九]分)?)?|角|毛|分人民币)|(?<spec>毫升|毫克|公斤|千克|厘米|毫米|毫安时|升|克|斤|米(?!饭|粉)|ml|mg|kg|cm|mm|mah|gb|tb|g|m|l|瓶|袋|罐|盒|片|支|包|件|套|%))?/gu
function quantities(text) {
  const values = { price: [], spec: [], number: [] }
  const rest = text.replace(amount, (raw, ...args) => {
    const { ratio, currency, digits, price, spec } = args.at(-1)
    const position = args.at(-3)
    const quantityContext =
      text.length === 1 ||
      /(?:型号|库存|编号|数量|款式|第|买|送|降|减)$/.test(text.slice(0, position)) ||
      /^(?:折|天|年|个月|小时|分钟|秒|倍|次|份|条|箱|组|桶|台|个|人|枚|张|双|支|杯|粒)/.test(
        text.slice(position + 1)
      )
    if (!ratio && !currency && !price && !spec && /^[一二两三四五六七八九]$/.test(digits) && !quantityContext)
      return raw
    values[price || currency ? 'price' : spec || ratio ? 'spec' : 'number'].push(raw)
    return ''
  })
  return { values, rest }
}

// Local, tone-aware fallback for common confusions on machines without ICU's uconv.
const common = Object.fromEntries(
  Object.entries({
    chéng: '橙成城程承诚澄盛',
    xià: '夏下',
    xiān: '鲜先仙纤',
    qì: '气汽器',
    wèi: '味未位胃',
    guàn: '罐灌贯惯',
    yí: '怡宜移遗',
    yuán: '源原元圆园缘',
    qīng: '清轻青倾',
    xīn: '新心欣芯馨',
    chún: '纯醇唇',
    lín: '林琳临霖',
    lì: '力利丽粒立莉例',
    táng: '糖唐堂',
    yōu: '优悠忧幽',
    jiā: '家佳嘉加夹',
    zhī: '汁芝之知枝',
    bǎo: '宝保饱堡',
    měi: '美每',
    yì: '意益易亿艺亦逸',
  }).flatMap(([pinyin, characters]) => [...characters].map((ch) => [ch, pinyin]))
)

function candidates(expected, actual, pinyin) {
  const a = Array.from(expected),
    b = Array.from(actual)
  if (a.length !== b.length) return []
  return a.flatMap((ch, i) => {
    if (ch === b[i] || !pinyin[ch] || pinyin[ch] !== pinyin[b[i]]) return []
    const begin = i && a[i - 1] === b[i - 1] ? i - 1 : i
    const end = i === begin && a[i + 1] === b[i + 1] ? i + 2 : i + 1
    return [
      { expected: a.slice(begin, end).join(''), actual: b.slice(begin, end).join(''), pinyin: pinyin[ch] },
    ]
  })
}

export function alignVoice(doc, video, voice, pinyin = common) {
  const { shots, product = {} } = doc
  const segments = voice.segments || []
  const script = shots.map((s) => Array.from(normalized(s.narration ?? s.caption)))
  const metrics = { version: 2 }
  const heard = align(script, segments, metrics)
  const issues = []
  let cursor = 0
  shots.forEach((s, i) => {
    const start = video.timeline?.[i]?.start ?? cursor
    const end = video.timeline?.[i + 1]?.start ?? start + (video.timeline?.[i]?.seconds ?? s.seconds)
    cursor = end
    const expected = s.narration ?? s.caption ?? ''
    const text = script[i].join('')
    const actual =
      heard?.[i] ??
      normalized(
        segments
          .filter((seg) => (seg.start ?? 0) >= start && (seg.start ?? 0) < end)
          .map((seg) => seg.simplified || seg.text)
          .join('')
      )
    const base = {
      severity: 'warning',
      key: 'voice.shot.' + i,
      label: '镜头 ' + (i + 1) + ' 口播',
      start,
      end,
    }
    const a = quantities(text),
      b = quantities(actual)
    if (a.rest !== b.rest || (!heard && actual)) {
      const refs = [
        ['name', '商品名'],
        ['brand', '品牌'],
      ].flatMap(([key, label]) => {
        const value = product[key]
        if (!value) return []
        const names = value.split(/[\s·，、,]+/u).map(normalized)
        return names.some(
          (word) =>
            word &&
            (text.includes(word) || actual.includes(word) || (text.length >= 2 && word.includes(text)))
        )
          ? [{ label, value }]
          : []
      })
      issues.push({
        ...base,
        code: 'VOICE_MISMATCH',
        kind: 'text',
        expected,
        actual,
        candidates: candidates(a.rest, b.rest, pinyin),
        references: refs,
        message: actual ? '转写与配音稿不同，请试听核对' : '本镜未读出文字，请试听核对',
      })
    }
    for (const [kind, label] of Object.entries(labels)) {
      const count = Math.max(a.values[kind].length, b.values[kind].length)
      for (let n = 0; n < count; n++) {
        const ref = product[kind]
        issues.push({
          ...base,
          code: 'VOICE_NUMBER',
          kind,
          ordinal: n,
          expected: a.values[kind][n] || '',
          actual: b.values[kind][n] || '',
          references: ref ? [{ label: '商品' + label, value: ref }] : [],
          message: label + '须单独试听确认，请核对原声和资料',
        })
      }
    }
  })
  if (!heard && !issues.length && !metrics.matched)
    issues.push({
      code: 'VOICE_MISMATCH',
      key: 'voice',
      label: '口播',
      severity: 'warning',
      message: '转写无法定位到具体镜头，请回听全片',
    })
  return { metrics, issues }
}

// Run locally, once per inspection, with only distinct Han characters on stdin.
// No shell interpolation, no network, and no process spawn when reading reports.
export async function inspectVoice(doc, video, voice, signal) {
  const aligned = alignVoice(doc, video, voice)
  const pairs = aligned.issues.filter((i) => i.code === 'VOICE_MISMATCH' && i.expected && i.actual)
  if (!pairs.length) return aligned
  const executable = [
    '/opt/homebrew/opt/icu4c/bin/uconv',
    '/usr/local/opt/icu4c/bin/uconv',
    '/usr/bin/uconv',
  ].find(existsSync)
  if (!executable) return aligned
  const chars = [
    ...new Set(pairs.flatMap((i) => [...i.expected, ...i.actual]).filter((c) => /\p{Script=Han}/u.test(c))),
  ]
  if (!chars.length) return aligned
  const sounds = await new Promise((resolve) => {
    const child = execFile(
      executable,
      ['-x', 'Han-Latin'],
      { signal, timeout: 4000, maxBuffer: 65536 },
      (error, stdout) => {
        resolve(error ? [] : stdout.trim().split('\n'))
      }
    )
    child.stdin.on('error', () => {})
    child.stdin.end(chars.join('\n'))
  })
  signal?.throwIfAborted()
  if (sounds.length === chars.length) {
    const pinyin = Object.fromEntries(chars.map((ch, i) => [ch, sounds[i]]))
    for (const item of pairs)
      item.candidates = candidates(
        quantities(normalized(item.expected)).rest,
        quantities(item.actual).rest,
        pinyin
      )
  }
  return aligned
}
