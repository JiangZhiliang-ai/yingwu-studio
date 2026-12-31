import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import sharp from 'sharp'
import { executable } from '../media/ffmpeg.mjs'
import { inspect } from '../content/index.mjs'
import { ruleVersion } from '../content/commerce.mjs'
import { reviewHit, keyFor, makeDoc, current, fixHit, stamp, copyBase } from '../src/domain.mjs'
import { execute } from '../src/pipeline.mjs'

const scan = (platform, text, customWords = []) =>
  inspect({ platform, sources: [{ key: 'draft', label: '发布文案', text }], customWords })
test('淘宝和京东的场景各自生效，返回原文与版本，保留自定义词和需人工核实的条件', async () => {
  const text =
    '🍊８８ＶＩＰ专享，跨店满减，天猫直营，收藏加购送券，退货包运费。京东自营，2 1 1限时达，30天价保，PLUS会员价，京东售后。五星好评返现，加微信，到手价29元，官方旗舰店，柠檬。'
  for (const platform of ['taobao', 'jd']) {
    const r = await scan(platform, text, ['柠檬'])
    const prefix = platform === 'jd' ? 'JD' : 'TB'
    assert.equal(r.ruleVersion, ruleVersion(platform))
    const items = r.hits.filter((h) => h.ruleId)
    assert.deepEqual(
      new Set(items.map((h) => h.ruleId)),
      new Set(['01', '02', '03', '04', '11', '12', '13', '14', '15'].map((n) => prefix + '-' + n))
    )
    for (const h of items) {
      assert.equal(h.word, text.slice(h.start, h.end))
      assert.ok(h.advice)
      assert.equal(h.suggestion, null)
    }
    assert.equal(r.hits.at(-1).category, '自定义')
  }
  const a = await scan('jd', '非京东自营。不支持211限时达。请勿私下转账。普通气泡水。')
  assert.deepEqual(a.hits, [])
  const b = await scan('taobao', '不参与跨店满减，禁止好评返现。')
  assert.deepEqual(b.hits, [])
  const c = await scan('jd', '京东自营旗舰店', ['京东自营'])
  assert.equal(c.hits.length, 1)
  assert.ok(c.hits[0].related.some((x) => x.source === '自定义'))
  assert.equal(c.hits[0].word, '京东自营旗舰店')
  const d = makeDoc('样例', false)
  d.platform = 'jd'
  d.draft = '京东自营旗舰店'
  d.artifacts.push({ kind: 'check', key: keyFor('check', d), report: c })
  assert.throws(() => fixHit(d, 0), /手动核实/)
})
test('旧版京东通用词报告和作品包保留在历史，新报告按平台隔离', () => {
  const d = makeDoc('测试', false)
  d.platform = 'jd'
  d.draft = '京东自营'
  const key = stamp([
    'studio-ocr-v1',
    d.product,
    d.platform,
    d.customWords,
    d.draft,
    d.selected,
    d.shots,
    d.ratio,
    'media-quality-v3',
    d.outputImages,
    d.reviewedSnapshots,
    null,
    [],
  ])
  d.artifacts.push({ kind: 'check', key, id: 'legacy' })
  assert.equal(current(d, 'check'), null)
  d.artifacts.push({ kind: 'check', key: keyFor('check', d), id: 'new' })
  assert.equal(current(d, 'check').id, 'new')
  d.platform = 'taobao'
  assert.equal(current(d, 'check'), null)
  assert.equal(d.artifacts[0].id, 'legacy')
})
test('一闪而过的价格在逐帧变化处加采并定位，交付保留图片、规则和核对依据，篡改后拒绝导出', async (t) => {
  const base = await mkdtemp(join(tmpdir(), 'studio-story-'))
  t.after(() => rm(base, { recursive: true, force: true }))
  const item = makeDoc('橙汁', false)
  item.product.category = '非化妆品'
  item.product.price = '19 元'
  item.draft = '橙汁 京东自营'
  item.platform = 'jd'
  item.copyBase = copyBase(item)
  const frame = (label) =>
    sharp({ create: { width: 720, height: 460, channels: 3, background: '#efddc6' } })
      .composite([{ input: { text: { text: label, font: 'PingFang SC Bold 65', rgba: true } } }])
      .png()
  await frame('橙汁').toFile(join(base, 'normal.png'))
  await frame('到手价 29 元').toFile(join(base, 'offer.png'))
  execFileSync(
    executable(),
    [
      '-loglevel',
      'error',
      '-nostdin',
      '-loop',
      '1',
      '-framerate',
      '24',
      '-i',
      'normal.png',
      '-i',
      'offer.png',
      '-filter_complex',
      "overlay=enable='between(n,11,15)'",
      '-frames:v',
      '72',
      '-pix_fmt',
      'yuv420p',
      '-c:v',
      'libx264',
      'movie.mp4',
    ],
    { cwd: base }
  )
  item.artifacts.push({
    id: 'pic',
    kind: 'image',
    file: 'normal.png',
    label: '主图',
    style: item.style,
    productSnapshot: item.product,
  })
  item.selected = 'pic'
  item.shots = [{ imageId: 'pic', seconds: 3, caption: '橙汁' }]
  item.artifacts.push({
    id: 'cut',
    kind: 'video',
    file: 'movie.mp4',
    key: keyFor('video', item),
    width: 720,
    height: 460,
    seconds: 3,
    fps: 24,
    hasAudio: false,
    timeline: [{ start: 0, seconds: 3 }],
  })
  const run = (id, kind) =>
    execute({
      doc: item,
      job: { id, kind, pid: 'demo', rev: 1 },
      base,
      stage: join(base, id),
      signal: new AbortController().signal,
      progress() {},
    })
  const { report } = await run('audit', 'check')
  const match = report.samples.find((s) => s.text.includes('29'))
  assert.ok(match, JSON.stringify(report.samples))
  assert.equal(match.reason, '变化帧')
  assert.ok(match.second >= 11 / 24 - 0.001 && match.second < 16 / 24)
  assert.ok(report.hits.some((h) => h.key === match.key && h.ruleId === 'JD-03'))
  assert.ok(
    report.quality.issues.some(
      (i) => i.key === match.key && i.code === 'PRICE_MISMATCH' && i.severity === 'warning'
    )
  )
  item.artifacts.push({
    kind: 'check',
    id: 'audit',
    file: 'audit/检查报告.json',
    key: keyFor('check', item),
    report,
  })
  await assert.rejects(run('without-review', 'export'), { code: 'REVIEW_REQUIRED' })
  for (const [index] of report.hits.entries())
    reviewHit(item, { reportId: 'audit', index, reason: '核对测试画面', confirmed: true })
  const result = await run('pack', 'export')
  assert.ok(result.files.includes(match.evidenceFile))
  const txt = await readFile(join(base, 'pack', '用词检查.txt'), 'utf8')
  assert.ok(txt.includes('JD-03') && txt.includes(ruleVersion('jd')))
  await writeFile(join(base, 'audit', match.evidenceFile), 'changed')
  await assert.rejects(run('changed', 'export'), { code: 'STALE' })
})

test('审核后移走证据帧或替换配音成片，不沿用旧试听结果', async (t) => {
  const { Studio } = await import('../src/studio.mjs')
  const { contentId } = await import('../src/render-cache.mjs')
  const home = await mkdtemp(join(tmpdir(), 'studio-evidence-'))
  const studio = new Studio(home)
  t.after(async () => {
    await studio.close()
    await rm(home, { recursive: true, force: true })
  })
  const v = await studio.dispatch('boot')
  const row = studio.store.read(v.id)
  const d = row.doc
  const base = studio.store.dir(v.id)
  const video = {
    id: 'video',
    kind: 'video',
    hasAudio: true,
    file: 'demo.mp4',
    key: keyFor('video', d),
    timeline: [{ start: 0, seconds: 3 }],
  }
  const path = join(base, video.file)
  await writeFile(path, 'first')
  d.artifacts.unshift(video)
  const file = '镜头1-抽检帧36.jpg'
  await writeFile(join(base, file), 'frame')
  const r = {
    voice: { status: 'read', segments: [{ text: '一口鲜成' }] },
    hits: [],
    ocr: [],
    supported: true,
    samples: [{ key: 'frame.0.mid36', evidenceFile: file, status: 'read' }],
    checkedFiles: { [video.file]: await contentId(path) },
    quality: {
      metrics: { voice: { version: 2 } },
      issues: [
        {
          code: 'VOICE_MISMATCH',
          key: 'voice.shot.0',
          expected: '一口鲜橙',
          actual: '一口鲜成',
          label: '镜头一',
        },
      ],
    },
  }
  d.artifacts.unshift({
    id: 'report',
    kind: 'check',
    key: keyFor('check', d),
    file: 'report.json',
    report: r,
  })
  studio.store.save(row)
  const a = studio.view(v.id)
  assert.deepEqual(a.missingEvidence, [])
  const p = {
    id: v.id,
    rev: a.rev,
    action: 'reviewVoice',
    confirmed: true,
    playedSeconds: 3,
    itemId: a.voiceReview.items[0].id,
    reportId: 'report',
    videoId: 'video',
  }
  await writeFile(path, 'replacement')
  await assert.rejects(studio.dispatch('action', p), { code: 'STALE' })
  assert.equal(studio.view(v.id).voiceReview.pending, 1)
  await writeFile(path, 'first')
  assert.equal((await studio.dispatch('action', p)).voiceReview.pending, 0)
  await rm(join(base, file))
  assert.deepEqual(studio.view(v.id).missingEvidence, ['frame.0.mid36'])
})
