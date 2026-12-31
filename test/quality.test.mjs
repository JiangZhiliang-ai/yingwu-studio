import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import sharp from 'sharp'
import { makeDoc } from '../src/domain.mjs'
import { consistency, inspectQuality } from '../src/quality.mjs'
import { executable } from '../media/ffmpeg.mjs'

async function prepare(t) {
  const dir = await mkdtemp(join(tmpdir(), '产出质量检查-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}
const errors = (issues) => issues.filter((i) => i.severity === 'error')
const docWithProduct = () => ({
  ...makeDoc('气泡水', false),
  product: { name: '气泡水', brand: 'MORI', spec: '500 mL', price: '19.90元', facts: '罐装' },
})
test('旧规格、价格和品牌可追溯到每个引用，人工复核不会忽略旧文字', () => {
  const doc = docWithProduct()
  doc.selected = 'current'
  doc.outputImages = ['extra']
  doc.artifacts = ['current', 'extra', 'history'].map((id) => ({
    kind: 'image',
    id,
    style: { subtitle: '330mL' },
    productSnapshot: {
      name: '果汁',
      spec: '330mL',
      brand: '旧品牌',
      price: '¥16.8',
      facts: '盒装',
    },
  }))
  doc.shots = [{ imageId: 'current', seconds: 4, caption: '330毫升', narration: '价格16.8元' }]
  doc.draft = '价格19.90元，0.5L。'
  const issues = consistency(doc)
  assert.deepEqual(
    issues
      .filter((i) => i.code === 'STALE_PRODUCT' && i.key === 'current')
      .map((i) => i.field)
      .sort(),
    ['brand', 'facts', 'name', 'price', 'spec']
  )
  assert.deepEqual(issues.find((i) => i.code === 'STALE_PRODUCT' && i.key === 'current').relatedShots, [1])
  assert.ok(!issues.some((i) => i.key.startsWith('history')))
  assert.ok(!issues.some((i) => i.key === 'draft'))
  for (const key of ['extra.subtitle', 'current.subtitle', 'shot.0', 'narration.0'])
    assert.ok(
      errors(issues).some((i) => i.key === key),
      key
    )
  doc.reviewedSnapshots = { current: { ...doc.product } }
  const reviewed = consistency(doc)
  assert.ok(!reviewed.some((i) => i.key === 'current'))
  assert.ok(errors(reviewed).some((i) => i.key === 'current.subtitle'))
  doc.product.spec = '600 mL'
  assert.ok(consistency(doc).some((i) => i.key === 'current' && i.field === 'spec'))
})

test('规格和价格归一，促销、组合装、口播及识别疑点只提示复核', () => {
  const doc = docWithProduct()
  for (const [spec, draft] of [
    ['500毫升', '净含量０．５ L，￥19.9'],
    ['1 kg', '1000克，售价19.90元'],
    ['1.5公斤', '3斤'],
    ['500毫克', '0.5g'],
    ['1.5米', '150cm'],
    ['500毫升×6罐', '总量3L'],
    ['500mlx6', '3升'],
    ['0.5TB', '存储容量500GB'],
    ['500毫升', '优惠5元'],
    ['500毫升', '每100mL含糖3克'],
    ['250mL', '组合装250mL + 500mL'],
  ]) {
    doc.product.spec = spec
    doc.draft = draft
    assert.equal(errors(consistency(doc)).length, 0, draft)
  }
  doc.product.spec = '0.5L'
  doc.draft = '330毫升，售价￥15'
  const issues = consistency(doc, [
    { key: 'x.ocr', label: '主图', text: '330毫升' },
    { key: 'voice.0', label: '口播', text: '16元' },
  ])
  assert.deepEqual(
    errors(issues)
      .map((i) => i.code)
      .sort(),
    ['PRICE_MISMATCH', 'SPEC_MISMATCH']
  )
  assert.equal(issues.find((i) => i.key === 'x.ocr').severity, 'warning')
  assert.equal(issues.find((i) => i.key === 'voice.0').severity, 'warning')
})

test('虚构宣传、错字及渠道提示独立于商品资料改写', () => {
  const doc = docWithProduct()
  doc.draft = '品名：橙汁，品牌：ABC，零添加，净含亮 500毫升，扫码查看'
  const original = structuredClone(doc)
  const issues = consistency(doc)
  for (const code of ['UNVERIFIED_CLAIM', 'POSSIBLE_TYPO', 'CHANNEL_LINK', 'IDENTITY_MISMATCH'])
    assert.ok(issues.some((i) => i.code === code))
  assert.deepEqual(doc, original)
  doc.platform = 'jd'
  doc.draft = '直播间购买'
  assert.ok(consistency(doc).some((i) => i.code === 'CHANNEL_MISMATCH'))
})

test('读取真实商品矩形，测出拉伸、包装覆盖及空图', async (t) => {
  const base = await prepare(t)
  const doc = docWithProduct()
  const subject = await sharp({ create: { width: 80, height: 180, channels: 3, background: 'red' } })
    .png()
    .toBuffer()
  await writeFile(join(base, 'source.png'), subject)
  const bg = () => sharp({ create: { width: 640, height: 640, channels: 3, background: 'white' } })
  await bg()
    .composite([{ input: subject, left: 300, top: 200 }])
    .png()
    .toFile(join(base, 'a.png'))
  const img = {
    id: 'a',
    productSnapshot: doc.product,
    file: 'a.png',
    kind: 'image',
    source: 'source.png',
    style: {},
    productBox: { left: 300, top: 200, width: 80, height: 180 },
  }
  doc.artifacts = [img]
  doc.selected = img.id
  const normal = await inspectQuality({ doc, base })
  assert.equal(normal.metrics.images[0].product.stretch, 1)
  assert.equal(normal.metrics.images[0].product.difference, 0)
  assert.equal(normal.issues.length, 0)
  img.textBoxes = [{ left: 300, top: 260, width: 390, height: 28 }]
  const overlap = await inspectQuality({ doc, base })
  assert.ok(overlap.issues.some((i) => i.code === 'TEXT_CROP'))
  assert.ok(overlap.issues.some((i) => i.code === 'TEXT_OVER_PRODUCT'))
  delete img.textBoxes
  img.productBox.width = 150
  const diff = await inspectQuality({ doc, base })
  assert.ok(diff.issues.some((i) => i.code === 'PRODUCT_PIXELS'))
  assert.ok(diff.issues.some((i) => i.code === 'PRODUCT_STRETCH'))
  img.productBox.width = 650
  assert.ok(errors((await inspectQuality({ doc, base })).issues).some((i) => i.code === 'PRODUCT_CROP'))
  await sharp({ create: { width: 96, height: 96, channels: 4, background: '#00000000' } })
    .png()
    .toFile(join(base, 'a.png'))
  assert.ok(errors((await inspectQuality({ doc, base })).issues).some((i) => i.code === 'IMAGE_TRANSPARENT'))
})

function fixture(dir, color = 'black', audio = 'anullsrc=d=2') {
  execFileSync(executable(), [
    '-hide_banner',
    '-loglevel',
    'error',
    '-f',
    'lavfi',
    '-i',
    'color=c=' + color + ':s=176x144:d=2:r=24',
    '-f',
    'lavfi',
    '-i',
    audio,
    '-c:v',
    'libx264',
    '-threads',
    '1',
    '-c:a',
    'aac',
    join(dir, 'test.mp4'),
  ])
  return {
    file: 'test.mp4',
    hasAudio: true,
    seconds: 2,
    width: 176,
    height: 144,
    fps: 24,
    timeline: [{ start: 0, seconds: 2 }],
  }
}
test('全帧解码与音轨检测可识别静音、黑帧、冻结、时长异常及坏文件', async (t) => {
  const base = await prepare(t)
  const video = fixture(base)
  video.seconds = 4
  const doc = docWithProduct()
  doc.shots = [{ seconds: 2, caption: '扫码查看' }]
  const { metrics, issues } = await inspectQuality({ doc, base, video })
  assert.equal(metrics.video.frames, 48)
  assert.equal(metrics.video.audio, true)
  for (const code of ['AUDIO_EMPTY', 'BLACK_FRAME', 'FROZEN_FRAME', 'VIDEO_DURATION', 'VOICE_GAP'])
    assert.ok(
      issues.some((i) => i.code === code),
      code
    )
  await writeFile(join(base, video.file), 'broken')
  assert.equal((await inspectQuality({ doc, base, video })).issues[0].code, 'VIDEO_DECODE')
  await assert.rejects(inspectQuality({ doc, base, video, signal: AbortSignal.abort() }), {
    name: 'AbortError',
  })
})
test('配音稿与字幕可不同，转写跨镜合并后能定位同音字差异', async (t) => {
  const base = await prepare(t)
  const video = fixture(base, 'blue', 'sine=f=220:d=2')
  const doc = docWithProduct()
  doc.shots = [
    { seconds: 1, caption: '风味', narration: '鲜橙风味' },
    { seconds: 1, caption: '细密气泡' },
  ]
  const voice = { segments: [{ simplified: '鲜橙风味，细密气泡。' }] }
  const correct = await inspectQuality({ doc, base, video, voice })
  assert.equal(correct.metrics.voice.matched, true)
  assert.equal(errors(correct.issues).length, 0)
  voice.segments[0].simplified = '鲜成风味，细密气泡。'
  const result = await inspectQuality({ doc, base, video, voice })
  assert.equal(result.metrics.voice.edits, 1)
  assert.equal(result.issues.filter((i) => i.code === 'VOICE_MISMATCH').length, 1)
  assert.equal(result.issues.find((i) => i.code === 'VOICE_MISMATCH').key, 'voice.shot.0')
})
test('旧商品名及海报一字之差均提示人工核实，跨行标题不产生误报', () => {
  const doc = docWithProduct()
  const img = {
    id: 'sample',
    kind: 'image',
    productSnapshot: { ...doc.product, name: '果汁饮料' },
    style: { title: '鲜橙气泡水' },
  }
  doc.selected = img.id
  doc.artifacts = [img]
  doc.draft = '这是果汁饮料。'
  const issues = consistency(doc, [{ key: 'sample.ocr', text: '鲜成气泡水', label: '识别' }])
  assert.equal(errors(issues).length, 0)
  assert.ok(issues.some((i) => i.code === 'OLD_IDENTITY'))
  assert.ok(issues.some((i) => i.code === 'OCR_TEXT_MISMATCH'))
  const ok = consistency(doc, [{ key: 'sample.ocr', text: '鲜橙\n气泡水', label: '识别' }])
  assert.ok(!ok.some((i) => i.code === 'OCR_TEXT_MISMATCH'))
  const traditional = consistency(doc, [{ key: 'sample.ocr', text: '鮮橙气泡水', label: '识别' }])
  assert.ok(!traditional.some((i) => i.code === 'OCR_TEXT_MISMATCH'))
  const typo = consistency(doc, [{ key: 'sample.ocr', text: '鮮成氣泡水', label: '识别' }])
  assert.ok(typo.some((i) => i.code === 'OCR_TEXT_MISMATCH'))
})

test('无币种数字留作型号或序号，售价接受带千分位的金额', () => {
  const doc = docWithProduct()
  doc.product.name = '123'
  doc.product.price = '1299.90'
  doc.draft = '￥1,299.90'
  assert.equal(errors(consistency(doc)).length, 0)
  doc.draft = '售价 1200'
  assert.deepEqual(
    errors(consistency(doc)).map((i) => i.code),
    ['PRICE_MISMATCH']
  )
})
test('抠图后分离的小块提供定位供导出拦截，保留配件主图与原图', async (t) => {
  const base = await prepare(t)
  const piece = await sharp({ create: { width: 64, height: 45, channels: 4, background: 'black' } })
    .png()
    .toBuffer()
  const product = await sharp({ create: { width: 430, height: 430, channels: 4, background: '#25323f' } })
    .png()
    .toBuffer()
  const payload = await sharp({ create: { width: 640, height: 640, channels: 4, background: '#0000' } })
    .composite([
      { input: piece, left: 576, top: 0 },
      { input: product, left: 0, top: 210 },
    ])
    .png()
    .toBuffer()
  await writeFile(join(base, 'original.png'), payload)
  await sharp(payload).flatten({ background: 'white' }).png().toFile(join(base, 'final.png'))
  const d = docWithProduct()
  d.selected = 'image'
  d.artifacts = [
    {
      kind: 'image',
      id: 'image',
      productSnapshot: d.product,
      style: {},
      file: 'final.png',
      source: 'original.png',
      productBox: { left: 0, top: 0, width: 640, height: 640 },
    },
  ]
  const report = await inspectQuality({ doc: d, base })
  const warning = report.issues.find((i) => i.code === 'ISOLATED_FOREGROUND')
  assert.equal(warning?.severity, 'warning')
  assert.match(warning.message, /右上方/)
  assert.equal(warning.regions.length, 1)
  assert.ok(warning.regions[0].left >= 565 && warning.regions[0].top < 8)
  assert.equal(errors(report.issues).length, 0)
  assert.deepEqual(
    await sharp(join(base, 'original.png')).raw().toBuffer(),
    await sharp(payload).raw().toBuffer()
  )
})
