import test from 'node:test'
import assert from 'node:assert/strict'
import { current, delivery, issuesFor, keyFor, makeDoc, validateTask } from '../src/domain.mjs'
import { alignVoice, inspectVoice } from '../src/voice-align.mjs'
import { reviewVoice, voiceReview, voiceWarning } from '../src/voice-review.mjs'

function fixture() {
  const d = makeDoc('', true)
  d.product.brand = '鲜橙'
  d.shots = [
    { caption: '喝一口', narration: '鲜橙气泡水，', seconds: 3 },
    { caption: '清爽一夏。便携罐装。', seconds: 4 },
  ]
  const video = {
    kind: 'video',
    key: keyFor('video', d),
    id: 'video-a',
    file: 'voice.mp4',
    hasAudio: true,
    timeline: [
      { start: 0, seconds: 4 },
      { start: 4, seconds: 4 },
    ],
  }
  d.artifacts.push(video)
  const voice = {
    status: 'read',
    matchesScript: false,
    segments: [
      {
        start: 0,
        end: 6.92,
        text: '鲜成气泡水。清爽一下,便携罐装。',
        simplified: '鲜成气泡水。清爽一下,便携罐装。',
      },
    ],
  }
  const aligned = alignVoice(d, video, voice)
  const report = {
    checkedFiles: { [video.file]: 'audio-content-id' },
    quality: { metrics: { voice: aligned.metrics, images: [] }, issues: aligned.issues },
    hits: [],
    ocr: [],
    voice,
    supported: true,
  }
  const review = { kind: 'check', id: 'check-a', key: keyFor('check', d), report }
  d.artifacts.push(review)
  return { d, video, review, report, voice }
}

function payload(d, index = 0) {
  const vr = voiceReview(d)
  const item = vr.items[index]
  return {
    itemId: item.id,
    reportId: vr.reportId,
    videoId: vr.videoId,
    playedSeconds: item.end - item.start,
    confirmed: true,
  }
}

test('合并转写按实际分镜拆分，保留同音、商品名、品牌提示及原始片段', async () => {
  const { d, video, voice } = fixture()
  const original = structuredClone(voice)
  const { issues, metrics } = await inspectVoice(d, video, voice)
  assert.deepEqual(
    issues.map((i) => [i.start, i.end, i.candidates[0].actual, i.candidates[0].expected]),
    [
      [0, 4, '鲜成', '鲜橙'],
      [4, 8, '一下', '一夏'],
    ]
  )
  assert.deepEqual(
    issues[0].references.map((r) => r.label),
    ['商品名', '品牌']
  )
  assert.equal(metrics.edits, 2)
  assert.deepEqual(voice, original)
})

test('数字、规格和金额单列，保留小数点，语音相同仍待核对', () => {
  const d = makeDoc('', true)
  d.product.price = '19.9元'
  const run = (script, heard) =>
    alignVoice({ ...d, shots: [{ seconds: 4, caption: script }] }, {}, { segments: [{ text: heard }] }).issues
  for (const [script, heard, expected] of [
    [
      '19元，300ml',
      '18元，330ml',
      [
        ['price', '19元', '18元'],
        ['spec', '300ml', '330ml'],
      ],
    ],
    ['19.9元', '199元', [['price', '19.9元', '199元']]],
    ['十九块九', '十九块八', [['price', '十九块九', '十九块八']]],
    ['三百三十毫升', '330毫升', [['spec', '三百三十毫升', '330毫升']]],
    ['库存１２', '库存12', [['number', '12', '12']]],
    ['库存三', '库存五', [['number', '三', '五']]],
    ['八折', '九折', [['number', '八', '九']]],
    ['百分之八', '百分之九', [['spec', '百分之八', '百分之九']]],
  ]) {
    const list = run(script, heard)
    assert.deepEqual(
      list.map((i) => [i.kind, i.expected, i.actual]),
      expected
    )
    assert(list.every((i) => i.code === 'VOICE_NUMBER' && i.severity === 'warning'))
  }
  const mixed = run('鲜橙 330ml，19.9元', '鲜成500ml，29.99元')
  assert.equal(mixed[0].candidates[0].expected, '鲜橙')
  assert.deepEqual(
    mixed.map((i) => i.kind),
    ['text', 'price', 'spec']
  )
  assert.equal(mixed[1].references[0].value, '19.9元')
  assert.equal(mixed[2].references[0].value, '330 mL')
})

test('只允许对应报告和成片的完整试听确认，撤回逐项生效，原报告不变', () => {
  const { d, review, video, report } = fixture()
  const raw = structuredClone(report)
  const first = payload(d)
  const second = payload(d, 1)
  const initial = keyFor('export', d)
  for (const patch of [
    { itemId: 'other' },
    { reportId: 'stale' },
    { videoId: 'other' },
    { confirmed: 'true' },
    { playedSeconds: 2 },
    { playedSeconds: NaN },
    { playedSeconds: 10 },
  ])
    assert.throws(() => reviewVoice(d, { ...first, ...patch }))
  reviewVoice(d, first)
  assert.equal(voiceReview(d).pending, 1)
  assert.equal(issuesFor(d).length, 1)
  assert.equal(current(d, 'check'), review)
  assert.equal(current(d, 'video'), video)
  assert.notEqual(keyFor('export', d), initial)
  const partial = keyFor('export', d)
  reviewVoice(d, second)
  assert.equal(voiceReview(d).pending, 0)
  assert.equal(voiceWarning(d), '')
  assert(!delivery(d).some((s) => s.includes('口播')))
  assert.notEqual(keyFor('export', d), partial)
  reviewVoice(d, { ...second, confirmed: false })
  assert.equal(keyFor('export', d), partial)
  assert.equal(voiceReview(d).pending, 1)
  assert.equal(issuesFor(d)[0].id, second.itemId)
  assert.deepEqual(report, raw)
})

test('换片、重新检查、文字或文件摘要变更后，不能继承旧确认', () => {
  const { d, report, review, video } = fixture()
  const first = payload(d)
  reviewVoice(d, first)
  const saved = structuredClone(d)
  report.voice.segments[0].text += '变化'
  assert.equal(voiceReview(d).pending, 2)
  assert.throws(() => reviewVoice(d, first))
  report.voice.segments[0].text = report.voice.segments[0].simplified
  report.checkedFiles[video.file] = 'changed'
  assert.equal(voiceReview(d).pending, 2)
  report.checkedFiles[video.file] = 'audio-content-id'
  review.id = 'check-b'
  assert.equal(voiceReview(d).pending, 2)
  review.id = 'check-a'
  video.id = 'different'
  assert.equal(voiceReview(d), null)
  video.id = 'video-a'
  d.shots[0].narration = '已修改'
  assert.equal(voiceReview(d), null)
  assert.equal(voiceReview(saved).pending, 1)
})

test('数值逐项确认不影响已有商品和音轨问题，重复数字也有不同编号', () => {
  const { d, video, review, report, voice } = fixture()
  d.shots[0].narration = '鲜橙19元，19元，330ml'
  voice.segments[0].simplified = '鲜成19元，19元，330ml清爽一下便携罐装'
  video.key = keyFor('video', d)
  review.key = keyFor('check', d)
  const result = alignVoice(d, video, voice)
  const original = [
    { code: 'PRICE_MISMATCH', key: 'voice.0', severity: 'warning', label: '口播', message: '请核对价格' },
    { code: 'AUDIO_SILENT', key: 'video', severity: 'error', label: '成片', message: '音轨无声' },
  ]
  report.quality.issues = [...original, ...result.issues]
  const items = voiceReview(d).items
  assert.equal(items.filter((i) => i.kind === 'price').length, 2)
  assert.equal(new Set(items.map((i) => i.id)).size, items.length)
  reviewVoice(d, payload(d, 0))
  assert(issuesFor(d).some((i) => i.code === 'VOICE_NUMBER'))
  for (let i = 1; i < items.length; i++) reviewVoice(d, payload(d, i))
  assert.deepEqual(issuesFor(d), original)
  assert.throws(() => validateTask('export', d), { code: 'QUALITY_BLOCKED' })
})

test('兼容旧报告、空转写与无声短片', () => {
  const { d, report, voice } = fixture()
  delete report.quality.metrics.voice.version
  report.quality.issues = []
  assert.equal(voiceReview(d).items.length, 2)
  assert.equal(issuesFor(d).length, 2)
  voice.status = 'empty'
  voice.segments = []
  assert.equal(voiceReview(d).pending, 2)
  assert(voiceReview(d).items.every((i) => !i.actual))
  delete voice.segments
  assert.match(voiceWarning(d), /未|没有/)
  voice.status = 'silent'
  assert.equal(voiceReview(d), null)
  assert.equal(voiceReview(makeDoc('', true)), null)
})
