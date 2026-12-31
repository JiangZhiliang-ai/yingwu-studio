// Real local engines, no provider credentials, no network, no live projects.
import assert from 'node:assert/strict'
import { join, dirname } from 'node:path'
import { writeFile, mkdir, mkdtemp, readFile, rm, cp } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import sharp from 'sharp'
import { executable } from '../media/ffmpeg.mjs'
const root = join(import.meta.dirname, '..')
await mkdir(join(root, '验证'), { recursive: true })
const production = process.argv.includes('--production')
const motion = process.argv.includes('--motion') || production
const out = await mkdtemp(join(root, '验证', '七项实测-'))
console.log('directory', out)
const home = join(out, '工作副本')
process.env.STUDIO_HOME = home
for (const key of Object.keys(process.env)) {
  if (/^STUDIO_(DRAMA|POSTER|IMAGE|GRID)/.test(key) || /API_KEY$/.test(key)) delete process.env[key]
}
const { Studio } = await import('../src/studio.mjs')
const s = new Studio(home)
const report = { engines: await s.dispatch('engines'), events: [] }
let v
const update = async (method, args = {}) => {
  const start = Date.now()
  v = await s.dispatch(method, { id: v?.id, rev: v?.rev, ...args })
  if (method === 'run' || v.jobId) {
    const id = v.jobId
    await s.queue.idle()
    v = await s.dispatch('get', { id: v.id })
    const job = v.jobs.find((x) => x.id === id)
    assert.equal(job.status, 'done', args.kind + ' ' + job.message)
  }
  const event = [args.kind ?? args.action ?? method, v.rev, Date.now() - start]
  report.events.push(event)
  console.log(...event)
  await writeFile(join(out, '验收数据.json'), JSON.stringify(report, null, 2))
}
const run = (kind) => update('run', { kind })
const action = (action, extra = {}) => update('action', { action, ...extra })
const change = (patch) => update('change', { patch })
let passed = false
try {
  const file = join(out, '导入照片.png')
  await sharp(join(root, 'assets/mori.png')).flatten({ background: 'white' }).png().toFile(file)
  await update('create', { file, name: 'MORI 鲜橙气泡水' })
  assert.equal(v.images.length, 0)
  await run('ocr')
  assert.match(v.doc.ocr, /330/)
  report.ocr = v.doc.ocr
  await run('cutout')
  await cp(v.cut.path, join(out, '透明商品.png'))
  const alpha = await sharp(v.cut.path).extractChannel('alpha').raw().toBuffer()
  assert.ok(alpha.some((x) => x === 0) && alpha.some((x) => x === 255))
  await run('analyze')
  assert.equal(v.analysis.requiresConfirmation, true)
  assert.equal(v.doc.product.facts, '')
  await cp(v.artifacts[0].path, join(out, '商品分析候选.json'))
  if (production) {
    await action('confirmAnalysis', { analysisId: v.analysisId, fields: ['category'] })
    assert.equal(v.doc.creative.category, v.analysis.category)
    assert.equal(v.doc.product.facts, '')
  }
  await change({
    imageEngine: 'diffusion',
    product: { category: '非化妆品', spec: '330 mL', facts: '鲜橙风味、细密气泡、便携罐装' },
  })
  await action('compose')
  assert.equal(v.doc.copyOrigin.engine, 'studio-poster')
  assert.doesNotMatch(v.doc.draft, /低糖|天然|健康|无糖/)
  report.draft = v.doc.draft
  for (const [scene, title] of [
    ['orange', '鲜橙气泡水'],
    ['garden', '鲜橙风味'],
    ['beach', '鲜橙入夏'],
  ]) {
    const layout = { orange: 'left', garden: 'center', beach: 'right' }[scene]
    if (production)
      await change({
        creative: { layout, lighting: scene === 'garden' ? '暖光' : '柔光' },
      })
    await change({ style: { scene, ratio: '3:4', title, subtitle: 'MORI   /   330 mL' } })
    await run('image')
    assert.equal(v.selected.engine, 'diffusion')
    assert.equal(v.selected.width, 1080)
    if (production) {
      const img = v.selected
      const { left, width } = img.productBox
      const center = (left + width / 2) / img.width
      assert.equal(img.renderPlan.layout, layout)
      assert.ok(
        layout === 'center'
          ? Math.abs(center - 0.5) < 0.01
          : layout === 'left'
            ? center < 0.45
            : center > 0.55
      )
      assert.ok(img.sceneInfo.prompt.includes(img.renderPlan.scenePrompt))
      report.layouts ??= []
      report.layouts.push({ layout, center, prompt: img.sceneInfo.prompt })
    }
    await cp(join(dirname(v.selected.path), v.selected.background), join(out, '背景-' + scene + '.png'))
    await cp(v.selected.path, join(out, '商品图-' + scene + '.png'))
  }
  await change({
    draft: '鲜橙气泡水，细密气泡。果园里的橙香。海岛晴空，开罐遇见夏天。',
    voice: 'say',
    videoEngine: motion ? 'motion' : 'local',
  })
  await action('storyboard', { count: 3 })
  assert.equal(v.doc.shots.length, 3)
  assert.equal(v.doc.board.engine, 'studio-video')
  try {
    await run('video')
  } catch (error) {
    // Exercise correction of a single unusable generated background. Keep the
    // file checks and model safety gate enabled for every new candidate.
    const match = /镜头 (\d+) · 动态场景生成失败.*动态背景出现空白帧/.exec(error.message)
    if (!motion || !match) throw error
    const index = Number(match[1]) - 1
    report.revisedShot = index + 1
    await action('editShot', { index, patch: { seed: 155 + index } })
    await run('video')
  }
  assert.ok(v.video.hasAudio)
  report.seconds = v.video.seconds
  if (motion) {
    assert.equal(v.video.mode, 'motion')
    assert.equal(v.video.timeline.length, 3)
    for (const s of v.video.timeline) {
      assert.equal(s.motion.mode, 'image-to-video')
      assert.equal(s.motion.count, 12)
      assert.ok(s.motion.referenceOpacity > 0 && s.motion.referenceOpacity < 1)
      assert.equal(s.motion.interpolatedFrames, 96)
    }
  }
  await run('check')
  assert.ok(v.report.voice?.segments.length > 0)
  report.audio = v.report.voice.segments
  assert.equal(v.report.ocr.length, 3)
  const interior = v.report.samples.filter((x) => x.evidenceFile)
  assert.equal(v.report.samples.length, 7 + interior.length)
  assert.equal(interior.filter((x) => x.reason === '中段').length, 3)
  assert.equal(Object.keys(v.report.checkedFiles).length, 11 + interior.length)
  assert.equal(v.report.quality.metrics.video.id, v.video.id)
  assert.equal(v.report.detector, 'studio-words')
  await run('export')
  const pack = join(out, '作品包')
  await cp(v.pack.path, pack, { recursive: true })
  const manifest = JSON.parse(await readFile(join(pack, '产出清单.json')))
  for (const f of manifest.files) assert.ok((await readFile(join(pack, f))).length > 0)
  const timeline = JSON.parse(await readFile(join(pack, '成片时间线.json')))
  for (const pair of timeline.frames) {
    for (const frame of [pair.first, pair.last])
      assert.ok((await sharp(join(pack, frame)).metadata()).width > 0)
  }
  if (!v.report.voice.matchesScript) assert.ok(manifest.warnings.some((w) => w.includes('口播')))
  const movie = join(pack, '配音短片.mp4')
  execFileSync(executable(), ['-loglevel', 'error', '-xerror', '-i', movie, '-f', 'null', '-'])
  const streams = JSON.parse(
    execFileSync(executable('ffprobe'), [
      '-v',
      'error',
      '-count_frames',
      '-show_entries',
      'stream=codec_name,width,height,duration,nb_read_frames',
      '-of',
      'json',
      movie,
    ])
  ).streams
  assert.ok(streams.some((s) => s.codec_name === 'aac'))
  assert.ok(
    streams.some(
      (s) =>
        s.codec_name === 'h264' && s.width === 720 && s.height === 1280 && Number(s.nb_read_frames) === 288
    )
  )
  if (production) {
    const original = v.rev
    const packId = v.pack.id
    const caption = v.doc.shots[1].caption
    assert.equal(v.report.quality.metrics.video.frames, 288)
    report.first = v.video.cache
    await action('editShot', { index: 1, patch: { caption: '果园里，橙香四溢', narration: caption } })
    await run('video')
    report.subtitleEdit = v.video.cache
    assert.equal(v.video.cache.hits, 2)
    assert.equal(v.video.cache.shots[1].motion, true)
    assert.equal(v.video.cache.shots[1].narration, true)
    await action('editShot', { index: 1, patch: { narration: '清新的橙香。' } })
    await run('video')
    report.voiceEdit = v.video.cache
    assert.equal(v.video.cache.hits, 2)
    assert.equal(v.video.cache.shots[1].visual, true)
    assert.equal(v.video.cache.shots[1].narration, false)
    await change({ style: { title: '夏天的气泡' } })
    await run('image')
    report.titleEdit = v.selected.cache
    assert.ok(v.selected.cache.background && v.selected.cache.grid)
    await change({ product: { spec: '500 mL' }, draft: '鲜橙气泡水 500 mL' })
    report.conflicts = v.issues
    await assert.rejects(s.dispatch('run', { id: v.id, rev: v.rev, kind: 'export' }), {
      code: 'QUALITY_BLOCKED',
    })
    await update('restore', { targetRev: original })
    assert.equal(v.pack.id, packId)
    assert.equal(v.doc.product.spec, '330 mL')
    assert.equal(v.doc.shots[1].caption, caption)
    const usage = await s.dispatch('usage', { id: v.id })
    assert.equal(usage.summary.cloudCalls, 0)
    await writeFile(join(out, '任务统计.json'), JSON.stringify(usage, null, 2))
    await writeFile(
      join(out, '历史版本.json'),
      JSON.stringify(await s.dispatch('versions', { id: v.id }), null, 2)
    )
  }
  report.streams = streams
  report.files = manifest.files
  await writeFile(join(out, '验收数据.json'), JSON.stringify(report, null, 2))
  passed = true
  console.log('verified', JSON.stringify({ streams, files: manifest.files.length }))
} finally {
  await s.close()
  if (passed || !production) await rm(home, { recursive: true, force: true })
}
