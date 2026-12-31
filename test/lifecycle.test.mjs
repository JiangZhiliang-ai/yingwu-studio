import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { copyFile, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import sharp from 'sharp'
import { executable } from '../media/ffmpeg.mjs'
import { Studio } from '../src/studio.mjs'

const runFile = promisify(execFile)
const sample = join(import.meta.dirname, '..', 'assets', 'mori.png')
const json = async (path, name) => JSON.parse(await readFile(join(path, name), 'utf8'))
const revision = ({ id, rev }) => ({ id, rev })

// Each test owns a disposable SQLite database and project files. Exercise the
// same commands as the app. Only the queue's completion barrier is internal.
async function workspace(t) {
  const home = await mkdtemp(join(tmpdir(), '产出汇总 回归-'))
  let studio = new Studio(home)
  t.after(async () => {
    try {
      await studio.close()
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })
  const call = (method, params) => studio.dispatch(method, params)
  const change = (view, patch) => call('change', { ...revision(view), patch })
  const action = (view, name, params) => call('action', { ...revision(view), action: name, ...params })
  const start = (view, kind) => call('run', { ...revision(view), kind })
  async function finish({ id, jobId }, expected = 'done') {
    await studio.queue.idle()
    const status = await call('poll', { id })
    const job = status.jobs.find((j) => j.id === jobId)
    assert.ok(job, '状态列表缺少刚提交的任务')
    assert.equal(job.status, expected, job.kind + '  ' + job.message)
    if (expected === 'done') assert.equal(job.progress, 1)
    const result = await call('get', { id })
    assert.equal(status.rev, result.rev)
    return result
  }
  async function restart() {
    await studio.close()
    studio = new Studio(home)
    return call('boot')
  }
  return { home, call, change, action, start, finish, restart }
}

test('商品图到短片与作品包，重启后修改文案和镜头，旧报告和旧视频不会进入新版', async (t) => {
  const { call, change, action, start, finish, restart } = await workspace(t)
  let view = await call('boot')
  const original = view.selected
  const draft = '鲜橙入夏。🍊今天的最佳搭档。'
  view = await change(view, { draft, style: { scene: 'garden', ratio: '3:4' } })
  view = await action(view, 'title')
  assert.equal(view.doc.style.title, '鲜橙入夏')
  assert.ok(view.dirtyStyle)
  await assert.rejects(start(view, 'check'), { code: 'UNRENDERED' })
  await assert.rejects(start(view, 'export'), { code: 'UNRENDERED' })

  const [first, duplicate] = await Promise.all([start(view, 'image'), start(view, 'image')])
  assert.equal(first.jobId, duplicate.jobId)
  view = await finish(first)
  assert.equal(view.jobs.filter((job) => job.kind === 'image').length, 1)
  assert.equal(view.selected.id, first.jobId)
  assert.equal(view.dirtyStyle, false)
  assert.equal(view.selected.missing, false)

  // Keep one distinct secondary frame and reuse the selected image in the reel.
  view = await change(view, {
    shots: [original, view.selected].map((image) => ({ imageId: image.id, seconds: 2, caption: '' })),
  })
  view = await action(view, 'split')
  assert.equal(view.doc.shots.map((shot) => shot.caption).join(''), draft)
  const video = await start(view, 'video')
  const review = await start(view, 'check')
  view = await finish(video)
  view = await finish(review)
  assert.equal(view.video.id, video.jobId)
  const { report } = view
  const index = report.hits.findIndex((h) => h.key === 'draft' && h.word === '最佳')
  assert.ok(index >= 0 && report.hits[index].suggestion)
  assert.ok(report.hits.some((h) => h.key.startsWith('shot.') && h.word === '最佳'))
  assert.ok(
    report.sources.some((item) => item.key === view.selected.id + '.title' && item.text === '鲜橙入夏')
  )
  assert.equal(report.ocr.length, 2)
  assert.ok(report.ocr.some((item) => item.status === 'read' && item.text.trim()))

  await assert.rejects(start(view, 'export'), { code: 'REVIEW_REQUIRED' })
  for (const [i] of report.hits.entries()) {
    view = await action(view, 'reviewHit', {
      reportId: view.reportId,
      index: i,
      confirmed: true,
      reason: '仅作内部回归，核对原稿和字幕位置',
    })
    if (i === 0) await assert.rejects(start(view, 'export'), { code: 'REVIEW_REQUIRED' })
  }
  const submitted = await start(view, 'export')
  view = await finish(submitted)
  const folder = view.pack.path
  const manifest = await json(folder, '产出清单.json')
  assert.equal(manifest.projectId, view.id)
  assert.equal(manifest.revision, submitted.rev)
  assert.equal(manifest.videoId, video.jobId)
  assert.equal(manifest.reviewId, review.jobId)
  assert.deepEqual(
    manifest.images.map((img) => img.id),
    [first.jobId, original.id]
  )
  assert.deepEqual((await readdir(folder)).sort(), [...manifest.files].sort())
  assert.deepEqual(await json(folder, '检查报告.json'), report)
  assert.match(await readFile(join(folder, '用词检查.txt'), 'utf8'), /最佳/)
  assert.equal(await readFile(join(folder, '发布文案.txt'), 'utf8'), draft)
  const board = await json(folder, '分镜.json')
  assert.equal(board.ratio, view.doc.ratio)
  assert.deepEqual(
    board.shots,
    view.doc.shots.map((s) => ({
      ...s,
      image: manifest.images.find((i) => i.id === s.imageId).filename,
    }))
  )
  const main = sharp(join(folder, '商品主图.png'))
  const { info } = await main.raw().toBuffer({ resolveWithObject: true })
  assert.deepEqual([info.width, info.height], [1080, 1440])
  assert.ok((await readFile(join(folder, board.shots[0].image))).equals(await readFile(original.path)))
  const { stdout, stderr } = await runFile(executable('ffprobe'), [
    '-v',
    'error',
    '-count_frames',
    '-show_streams',
    '-of',
    'json',
    join(folder, '静音短片.mp4'),
  ])
  assert.equal(stderr, '')
  const { streams } = JSON.parse(stdout)
  assert.equal(streams.length, 1)
  const [stream] = streams
  assert.deepEqual(
    [stream.codec_name, stream.width, stream.height, Number(stream.nb_read_frames)],
    ['h264', 720, 1280, 96]
  )
  assert.equal(Number(stream.duration), 4)

  const recovered = await restart()
  assert.deepEqual(revision(recovered), revision(view))
  assert.deepEqual(recovered.doc, view.doc)
  assert.deepEqual(recovered.report, report)
  assert.equal(recovered.pack.path, folder)
  const unrendered = await change(recovered, { style: { title: '准备更换的标题' } })
  assert.equal(unrendered.report, null)
  assert.equal(unrendered.pack, null)
  await assert.rejects(action(unrendered, 'fix', { index }), { code: 'STALE' })
  const restored = await change(unrendered, { selected: recovered.selected.id })
  assert.equal(restored.pack.path, folder)
  view = await action(restored, 'fix', { index })
  assert.equal(view.doc.draft, draft.replace('最佳', report.hits[index].suggestion))
  assert.equal(view.video.id, video.jobId, '仅改发布文案，分镜未改')
  assert.equal(view.pack, null)
  assert.equal(view.report, null)
  await assert.rejects(action(view, 'fix', { index }), { code: 'STALE' })
  view = await change(view, { shots: view.doc.shots.map((s) => ({ ...s, caption: '已核对字幕' })) })
  assert.equal(view.video, null)
  assert.ok(view.artifacts.some((a) => a.id === video.jobId && !a.missing))
  await assert.rejects(start(view, 'export'), { code: 'CHECK_REQUIRED' })
  view = await finish(await start(view, 'check'))
  const nextReportId = view.reportId
  view = await finish(await start(view, 'export'))
  assert.notEqual(view.pack.path, folder)
  const newer = await json(view.pack.path, '产出清单.json')
  assert.equal(newer.reviewId, nextReportId)
  assert.notEqual(newer.reviewId, manifest.reviewId)
  assert.equal(newer.videoId, null)
  assert.ok(newer.warnings.length >= 2)
  assert.ok(!(await readdir(view.pack.path)).some((f) => /\.mp4$/u.test(f)))
  assert.ok(newer.files.includes('检查报告.json'))
  assert.equal(await readFile(join(view.pack.path, '发布文案.txt'), 'utf8'), view.doc.draft)
  assert.deepEqual(await json(folder, '产出清单.json'), manifest)
  assert.equal(await readFile(join(folder, '发布文案.txt'), 'utf8'), draft)
})

test('同名项目独立存储，拒绝跨项目引用和旧版本写入，识别完成保留手填内容', async (t) => {
  const { home, call, change, action, start, finish, restart } = await workspace(t)
  const a = await call('boot')
  assert.throws(() => new Studio(home), { code: 'BUSY' })
  const input = join(home, '商品 复本.png')
  await writeFile(input, 'invalid')
  await assert.rejects(call('create', { file: input }))
  assert.equal((await call('list')).length, 1)
  await copyFile(sample, input)
  let b = await call('create', { name: a.doc.product.name, file: input })
  await rm(input)
  assert.notEqual(a.id, b.id)
  assert.notEqual(a.source.path, b.source.path)
  // Imported PNGs are re-encoded, so compare pixels rather than compressed bytes.
  const pixels = await sharp(b.source.path).raw().toBuffer()
  assert.ok(pixels.equals(await sharp(sample).raw().toBuffer()))
  await assert.rejects(action(b, 'append', { imageId: a.selected.id }), { code: 'NO_IMAGE' })
  await assert.rejects(change(b, { draft: '应整体回滚', selected: a.selected.id }), { code: 'NO_IMAGE' })
  assert.deepEqual((await call('get', { id: b.id })).doc, b.doc)

  const pending = await start(b, 'ocr')
  const manual = '🍊手写内容，换平台也要保留。'
  const packaging = '手动核实 330 mL'
  await change(b, { ocr: packaging, draft: manual })
  b = await finish(pending)
  assert.equal(b.doc.ocr, packaging)
  assert.equal(b.doc.draft, manual)
  const old = b
  b = await action(b, 'addFacts')
  b = await change(b, { platform: 'jd' })
  assert.equal(b.doc.product.facts, packaging)
  assert.equal(b.doc.draft, manual)
  assert.ok(b.copyChanged)
  await assert.rejects(change(old, { draft: '过期写入' }), { code: 'CONFLICT' })
  await assert.rejects(start(old, 'check'), { code: 'CONFLICT' })
  b = await finish(await start(b, 'check'))
  assert.equal(b.report.supported, true)
  assert.match(b.report.ruleVersion, /^JD-/)
  assert.equal(b.report.hits.length, 0)
  assert.ok(b.warnings.length > 0)
  assert.deepEqual((await call('open', { id: a.id })).doc, a.doc)
  assert.equal((await restart()).id, a.id)
  const again = await call('open', { id: b.id })
  assert.deepEqual(again.doc, b.doc)
  assert.deepEqual(again.report, b.report)
  assert.equal(again.projects.length, 2)
})

test('导出中断于缺失图片，清理半成品，拒绝已变更输入的重试，恢复后可重试', async (t) => {
  const { call, change, start, finish, restart } = await workspace(t)
  let view = await call('boot')
  const base = dirname(view.source.path)
  const image = view.images.find((i) => i.id !== view.doc.selected).path
  view = await change(view, { draft: '气泡水' })
  view = await finish(await start(view, 'check'))
  await rename(image, image + '.hold')
  const request = await start(view, 'export')
  view = await finish(request, 'failed')
  assert.equal(view.pack, null)
  assert.ok(view.jobs.find((j) => j.id === request.jobId).message)
  assert.ok(!(await readdir(base)).some((name) => /^(\.work-|作品包)/u.test(name)))
  await rename(image + '.hold', image)
  const initial = view.doc.draft
  view = await change(view, { draft: '新版本' })
  const retry = (data) => call('retry', { ...revision(data), jobId: request.jobId })
  await assert.rejects(retry(view), { code: 'STALE' })
  view = await change(view, { draft: initial })
  view = await restart()
  const recovered = await retry(view)
  assert.notEqual(recovered.jobId, request.jobId)
  view = await finish(recovered)
  assert.equal(view.pack.id, recovered.jobId)
  assert.equal(view.jobs.find((j) => j.id === request.jobId).status, 'failed')
  assert.equal(await readFile(join(view.pack.path, '发布文案.txt'), 'utf8'), initial)
  assert.ok(!(await readdir(base)).some((name) => name.startsWith('.work-')))
})

test('后台检查和导出保留提交快照，任务结束不覆盖后续编辑，也不把旧结果当作当前结果', async (t) => {
  const { call, change, start, finish } = await workspace(t)
  const original = await call('create', { file: sample, name: '果味饮料' })
  let before = await change(original, { draft: '原文搭配', product: { category: '非化妆品' } })
  const checking = await start(before, 'check')
  await assert.rejects(start(before, 'export'), { code: 'CHECK_REQUIRED' })
  before = await finish(checking)
  const packing = await start(before, 'export')
  const edited = await change(before, { draft: '经编辑的搭配说明', platform: 'xiaohongshu' })
  const after = await finish(packing)
  assert.deepEqual(after.doc, edited.doc)
  assert.equal(after.pack, null)
  assert.equal(after.report, null)
  const history = (id) => after.artifacts.find((a) => a.id === id)
  const report = JSON.parse(await readFile(history(checking.jobId).path, 'utf8'))
  assert.equal(report.platform, before.doc.platform)
  assert.equal(report.sources.find((s) => s.key === 'draft').text, before.doc.draft)
  const folder = history(packing.jobId).path
  assert.equal(await readFile(join(folder, '发布文案.txt'), 'utf8'), before.doc.draft)
  const manifest = await json(folder, '产出清单.json')
  assert.equal(manifest.revision, before.rev)
  assert.equal(manifest.reviewId, checking.jobId)
  assert.ok(manifest.files.includes('检查报告.json'))
})
