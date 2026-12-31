import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtemp, mkdir, rm, readFile, writeFile, readdir } from 'node:fs/promises'
import sharp from 'sharp'
import { board } from '../src/engines.mjs'
import { Studio } from '../src/studio.mjs'
import { runBatch, runSingle } from '../src/batch.mjs'
import { prepareOrder } from '../src/batch-order.mjs'

const image = (color) =>
  sharp({ create: { width: 64, height: 96, channels: 3, background: color } })
    .png()
    .toBuffer()
const order = () => ({
  file: 'front.png',
  product: { name: '甲商品', spec: '330 mL' },
  draft: '甲商品',
  images: [{ scene: 'white' }],
  imageEngine: 'local',
  video: false,
})
const load = async (...path) => JSON.parse(await readFile(join(...path), 'utf8'))

// Exercise the real SQLite store, queue, revision rules and isolated image import.
// Stub only expensive engine work, inject a deterministic failure when requested.
async function sandbox(t) {
  const dir = await mkdtemp(join(tmpdir(), '批次回归-'))
  t.after(() => rm(dir, { force: true, recursive: true }))
  await writeFile(join(dir, 'front.png'), await image('green'))
  await writeFile(join(dir, 'back.png'), await image('red'))
  const control = { actions: [] }
  const task = async (ctx) => {
    const { doc, job, stage } = ctx
    await mkdir(stage)
    control.actions.push([doc.product.name, job.kind])
    await control.intercept?.(ctx)
    const filename = job.kind + '.txt'
    // Storyboarding now runs in the queue. Keep testing the real local arranger.
    if (job.kind === 'storyboard') return board(doc, job.refresh.count, ctx.signal)
    if (job.kind === 'ocr') return { text: doc.product.name }
    if (job.kind === 'export') {
      await writeFile(
        join(stage, 'delivery.json'),
        JSON.stringify({
          platform: doc.platform,
          shots: doc.shots,
          assets: doc.assets.map((a) => a.id),
          images: doc.outputImages.map((id) => doc.artifacts.find((a) => a.id === id)?.assetId),
          selected: doc.selected,
        })
      )
      return { files: ['delivery.json'], warnings: [] }
    }
    await writeFile(join(stage, filename), job.kind)
    if (job.kind === 'check')
      return {
        filename,
        report: {
          semantic: control.semantic || { status: 'local', added: 0 },
          hits: [],
          ocr: [],
          supported: true,
        },
      }
    if (job.kind === 'image') return { filename, style: doc.style, label: doc.style.scene }
    if (job.kind === 'analyze') return { filename, result: { name: doc.product.name } }
    return { filename }
  }
  class LocalStudio extends Studio {
    constructor(home) {
      super(home, task)
    }
  }
  const out = join(dir, '独立批次')
  const options = { dir, out, Studio: LocalStudio, signal: new AbortController().signal, orders: [order()] }
  return { dir, out, options, control, run: (args) => runBatch({ ...options, ...args }) }
}

test('多角度、多平台、镜头与交付图引用一致，旧任务格式保留原结构', async (t) => {
  const { out, run, options } = await sandbox(t)
  const item = order()
  delete item.file
  item.assets = [{ file: 'front.png' }, { file: 'back.png' }]
  item.images = [{ asset: 2 }, { asset: 1 }]
  item.cover = 1
  item.variants = [
    {
      id: '正片',
      platform: 'douyin',
      video: true,
      shots: [{ image: 2, caption: '甲商品', narration: '介绍甲商品', seed: 7 }],
    },
    { id: '图文', platform: 'jd', video: false, analyze: false, draft: '甲商品，330 mL。' },
  ]
  const result = await run({ orders: [item] })
  assert.equal(result.totals.done, 2, JSON.stringify(result.entries))
  const [first, second] = result.entries
  const movie = await load(out, first.folder, '作品包', 'delivery.json')
  const page = await load(out, second.folder, '作品包', 'delivery.json')
  assert.deepEqual(movie.images, [...movie.assets].reverse())
  assert.notEqual(movie.selected, movie.shots[0].imageId)
  assert.equal(movie.shots[0].seed, 7)
  assert.equal(movie.shots[0].narration, '介绍甲商品')
  assert.equal(page.platform, 'jd')
  assert.deepEqual(page.shots, [])
  assert.ok((await readdir(join(out, first.folder))).includes('透明商品-2.png'))
  assert.ok(first.usage.calls > 0 && result.totals.costCny === 0)
  const single = join(options.dir, '普通任务')
  await runSingle({ ...options, out: single, order: order() })
  const usage = await load(single, '任务统计.json')
  assert.equal(usage.summary.calls, usage.records.length)
  assert.ok(usage.summary.calls > 0)
  assert.deepEqual(
    (await readdir(single)).sort(),
    ['作品包', '任务统计.json', '商品分析候选.json', '透明商品.png'].sort()
  )
  await assert.rejects(runSingle({ ...options, out: single, order: order() }), /EEXIST/)
})

test('单项失败不中断下一件，续跑从失败步骤继续，已交付商品不重复生产', async (t) => {
  const { out, run, control } = await sandbox(t)
  const orders = [order(), { ...order(), product: { name: '乙商品' }, draft: '乙商品' }]
  control.intercept = ({ doc, job }) => {
    if (doc.product.name === '甲商品' && job.kind === 'image') throw new Error('制图测试失败')
  }
  const initial = await run({ orders })
  assert.deepEqual(
    initial.entries.map((r) => r.status),
    ['failed', 'done'],
    JSON.stringify(initial.entries)
  )
  assert.match(initial.entries[0].error, /制图测试失败/)
  const calls = control.actions.length
  control.intercept = null
  const retry = await run({ resume: true, orders })
  assert.equal(retry.totals.done, 2, JSON.stringify(retry.entries))
  assert.equal(retry.totals.skipped, 1)
  assert.ok(retry.entries[0].resumedSteps > 0)
  assert.deepEqual(control.actions.slice(calls), [
    ['甲商品', 'image'],
    ['甲商品', 'check'],
    ['甲商品', 'export'],
  ])
  assert.equal(retry.totals.callsThisRun, 3)
  const summary = await load(out, '批量汇总.json')
  assert.deepEqual(summary.entries, retry.entries)
})

test('换图和改资料生成新目录，保留旧成果，检测已编辑文件且拒绝覆盖', async (t) => {
  const { out, dir, run } = await sandbox(t)
  const r1 = await run()
  assert.equal(r1.totals.done, 1, JSON.stringify(r1.entries))
  const r2 = await run({ resume: true })
  assert.equal(r2.totals.skipped, 1)
  assert.equal(r2.totals.callsThisRun, 0)
  await writeFile(join(dir, 'front.png'), await image('blue'))
  const r3 = await run({ resume: true })
  const orders = [{ ...order(), product: { name: '甲商品', spec: '500 mL' } }]
  const r4 = await run({ resume: true, orders })
  assert.equal(new Set([r1, r3, r4].map((r) => r.entries[0].folder)).size, 3)
  const target = join(out, r4.entries[0].folder, '作品包', 'delivery.json')
  await writeFile(target, '用户保留')
  const r5 = await run({ resume: true, orders })
  assert.equal(r5.totals.failed, 1)
  assert.match(r5.entries[0].error, /交付目录/)
  assert.equal(await readFile(target, 'utf8'), '用户保留')
  await assert.rejects(run({ resume: true, out: dir }), /续跑/)
})

test('运行中停止会取消在途任务且不启动后续商品，批次互斥，续跑不中断结果', async (t) => {
  const { run, control } = await sandbox(t)
  const orders = [order(), order()]
  const stop = new AbortController()
  const entered = Promise.withResolvers()
  control.intercept = async ({ job, signal }) => {
    if (job.kind === 'image') {
      entered.resolve()
      await new Promise((_, fail) =>
        signal.addEventListener('abort', () => fail(signal.reason), { once: true })
      )
    }
  }
  const work = run({ orders, signal: stop.signal })
  await Promise.race([work.then((result) => assert.fail(JSON.stringify(result))), entered.promise])
  try {
    await assert.rejects(run({ orders, resume: true }), /已有进程/)
  } finally {
    stop.abort()
  }
  const first = await work
  assert.deepEqual(
    first.entries.map((r) => r.status),
    ['cancelled', 'pending']
  )
  control.intercept = null
  const next = await run({ orders, resume: true })
  assert.equal(next.totals.done, 2, JSON.stringify(next.entries))
})

test('批次拒绝越界引用、非本机模型和不匹配的分镜设置', () => {
  for (const patch of [
    { images: [{ asset: 2 }] },
    { video: true, shots: [{ image: 0 }] },
    { voice: 'say', video: false, shots: [{ image: 1 }] },
  ]) {
    assert.throws(() => prepareOrder({ ...order(), ...patch }, '.'))
  }
  for (const patch of [
    { imageEngine: 'grsai' },
    { posterEngine: 'ark' },
    { videoEngine: 'agnes' },
    { storyEngine: 'agnes' },
  ]) {
    assert.throws(() => prepareOrder({ ...order(), ...patch }, '.'), /仅允许本机引擎/)
  }
})
test('单批方案产出 10 图，自动分镜保持 9 镜，统计独立留存', async (t) => {
  const { out, run } = await sandbox(t)
  const item = {
    ...order(),
    images: Array.from({ length: 10 }, () => ({ scene: 'white' })),
    video: true,
    cover: 1,
  }
  const { entries } = await run({ orders: [item] })
  const [entry] = entries
  assert.equal(entry.status, 'done', JSON.stringify(entry))
  const result = await load(out, entry.folder, '作品包', 'delivery.json')
  assert.equal(result.images.length, 10)
  assert.equal(result.shots.length, 9)
  assert.deepEqual((await load(out, entry.folder, '任务统计.json')).summary, entry.usage)
})

test('图片已提交但还未来得及记录进度，恢复后沿用同一图片且不重复调用', async (t) => {
  const { run, options, control } = await sandbox(t)
  class Interrupted extends options.Studio {
    async dispatch(method, params) {
      const value = await super.dispatch(method, params)
      if (method === 'get' && value.jobs[0]?.kind === 'image' && value.jobs[0]?.status === 'done') {
        throw new Error('模拟任务提交后丢失进度回执')
      }
      return value
    }
  }
  const failed = await run({ Studio: Interrupted })
  assert.equal(failed.totals.failed, 1)
  assert.match(failed.entries[0].error, /丢失进度回执/)
  const resumed = await run({ resume: true })
  assert.equal(resumed.totals.done, 1, JSON.stringify(resumed.entries))
  assert.equal(resumed.totals.callsThisRun, 2)
  assert.equal(control.actions.filter(([, op]) => op === 'image').length, 1)
})

test('交付目录丢失时仅可恢复原件，受损的中间副本不更新原指纹', async (t) => {
  const { out, run } = await sandbox(t)
  const {
    entries: [first],
  } = await run()
  assert.equal(first.status, 'done')
  const release = join(out, first.folder)
  await rm(release, { recursive: true })
  const restored = await run({ resume: true })
  assert.equal(restored.entries[0].status, 'done')
  assert.equal(restored.totals.callsThisRun, 0)
  await rm(release, { recursive: true })
  const root = join(out, '.batch', first.inputId)
  const state = await load(root, 'state.json')
  const files = join(root, 'studio', 'projects', state.projectId)
  const saved = (await readdir(files)).find((dir) => dir.startsWith('作品包-'))
  await writeFile(join(files, saved, 'delivery.json'), 'edited')
  const result = await run({ resume: true })
  assert.equal(result.entries[0].status, 'failed')
  assert.match(result.entries[0].error, /中间作品已改变/)
  assert.equal((await load(root, 'state.json')).digest, state.digest)
  assert.ok(!(await readdir(out)).includes(first.folder))
})

test('交付被修改后只重做冲突行，保留手改文件，拒绝过期重做并可继续复用', async (t) => {
  const { out, run, control } = await sandbox(t)
  const orders = [order(), { ...order(), product: { name: '乙商品' }, draft: '乙商品' }]
  const first = await run({ orders })
  const manual = join(out, first.entries[0].folder, '手工保存.txt')
  await writeFile(manual, '保留修改')
  const retry = await run({ orders, resume: true })
  const redoId = retry.entries[0].redoId
  assert.ok(redoId)
  const args = { orders, resume: true, redoId }
  await assert.rejects(run({ ...args, orders: [{ ...order(), draft: '已改' }, orders[1]] }), /已变化/)
  control.actions.length = 0
  const fixed = await run(args)
  assert.match(fixed.entries[0].folder, /重做1$/)
  assert.equal(fixed.entries[1].folder, first.entries[1].folder)
  assert.equal(await readFile(manual, 'utf8'), '保留修改')
  assert.ok(control.actions.length && control.actions.every(([p]) => p === '甲商品'))
  await assert.rejects(run(args), /重新续跑/)
  const last = await run({ orders, resume: true })
  assert.equal(last.totals.callsThisRun, 0)
  assert.equal(last.totals.skipped, 2)
})

test('本机复核失败保留已提交版本，续跑重审后导出，不重复制图', async (t) => {
  const { run, control } = await sandbox(t)
  control.semantic = { status: 'failed', message: '本机语义复核未完成，请重新检查' }
  const first = await run()
  assert.equal(first.entries[0].status, 'failed')
  assert.match(first.entries[0].error, /语义复核未完成/)
  assert.equal(control.actions.at(-1)[1], 'check')
  const count = control.actions.length
  control.semantic = null
  const second = await run({ resume: true })
  assert.equal(second.totals.done, 1, JSON.stringify(second.entries))
  assert.deepEqual(
    control.actions.slice(count).map((x) => x[1]),
    ['check', 'export']
  )
})
