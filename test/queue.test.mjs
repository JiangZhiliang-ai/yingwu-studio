import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { Studio } from '../src/studio.mjs'

import { keyFor } from '../src/domain.mjs'
// Queue fault injection starts from a checked snapshot, before the fault gate.
async function checked(studio) {
  const { id } = await studio.execute('boot')
  const row = studio.store.read(id)
  row.doc.draft = ''
  row.doc.artifacts.unshift({
    kind: 'check',
    id: 'fixture',
    file: 'check.json',
    key: keyFor('check', row.doc),
    report: { semantic: { status: 'local', added: 0 }, hits: [], ocr: [], supported: true },
  })
  studio.store.save(row, '准备已检查版本')
  return studio.view(id)
}
const args = ({ id, rev }) => ({ id, rev })
function isolate(t) {
  const path = mkdtempSync(join(tmpdir(), '产出汇总-queue-'))
  t.after(() => rmSync(path, { force: true, recursive: true }))
  return path
}
test('窗口互斥，待执行和运行中均可取消，重试不会依赖旧临时文件', async (t) => {
  const root = isolate(t)
  let aborted = false,
    tries = 0
  const worker = async ({ signal, stage }) => {
    mkdirSync(stage)
    tries++
    if (tries > 1) return { text: '测试标签' }
    writeFileSync(join(stage, 'pending.txt'), 'partial')
    await once(signal, 'abort')
    aborted = true
    return { text: '不能写回' }
  }
  const s = new Studio(root, worker)
  try {
    const v = await s.dispatch('boot')
    assert.throws(() => new Studio(root), { code: 'BUSY' })
    const running = await s.dispatch('run', { ...args(v), kind: 'ocr' })
    const queued = await s.dispatch('run', { ...args(v), kind: 'check' })
    assert.equal(queued.jobs[0].status, 'queued')
    await s.dispatch('cancel', { id: v.id, jobId: queued.jobId })
    await s.dispatch('cancel', { id: v.id, jobId: running.jobId })
    await s.queue.idle()
    const end = s.view(v.id)
    assert.ok(aborted)
    assert.equal(end.rev, v.rev)
    assert.equal(end.doc.ocr, '')
    assert.equal(end.jobs.filter((j) => j.status === 'cancelled').length, 2)
    assert.equal(readdirSync(s.store.dir(v.id)).filter((x) => x.startsWith('.work-')).length, 0)
    await s.dispatch('retry', { ...args(end), jobId: running.jobId })
    await s.queue.idle()
    assert.equal(s.view(v.id).doc.ocr, '测试标签')
  } finally {
    await s.close()
  }
})
test('渲染耗时期间修改构图，不能擅自选中旧图，其他项目不能引用这张图', async (t) => {
  const root = isolate(t)
  const gate = Promise.withResolvers()
  const s = new Studio(root, async ({ doc, stage }) => {
    await gate.promise
    mkdirSync(stage)
    writeFileSync(join(stage, 'a.png'), 'mock')
    return { filename: 'a.png', style: doc.style }
  })
  try {
    const v = await s.dispatch('boot')
    const image = await s.dispatch('run', { ...args(v), kind: 'image' })
    const edit = await s.dispatch('change', { ...args(v), patch: { style: { title: '新版画面' } } })
    gate.resolve()
    await s.queue.idle()
    const next = s.view(v.id)
    assert.equal(next.doc.selected, v.doc.selected)
    assert.equal(next.images[0].id, image.jobId)
    assert.equal(next.doc.style.title, edit.doc.style.title)
    const b = await s.dispatch('create', { sample: true })
    await assert.rejects(s.dispatch('change', { ...args(b), patch: { selected: image.jobId } }), {
      code: 'NO_IMAGE',
    })
    assert.equal(s.view(b.id).rev, b.rev)
  } finally {
    gate.resolve()
    await s.close()
  }
})
test('工作进程突停，重开自动清理待写目录并标记中断，可手动重试', async (t) => {
  const root = isolate(t)
  const child = spawn(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `
    import {Studio} from './src/studio.mjs'
    import {mkdirSync} from 'node:fs'
    const studio=new Studio(process.env.STUDIO_HOME,async({stage})=>{
      mkdirSync(stage)
      await new Promise(()=>{})
    })
    const {id,rev}=await studio.dispatch('boot')
    await studio.dispatch('run',{id,rev,kind:'ocr'})
    await studio.dispatch('run',{id,rev,kind:'image'})
    process.exit(17)
  `,
    ],
    { cwd: join(import.meta.dirname, '..'), env: { ...process.env, STUDIO_HOME: root } }
  )
  const [code] = await once(child, 'close')
  assert.equal(code, 17)
  const s = new Studio(root)
  try {
    const recovered = await s.dispatch('boot')
    assert.equal(recovered.jobs.length, 2)
    for (const j of recovered.jobs) {
      assert.equal(j.status, 'interrupted')
      assert.ok(!existsSync(join(s.store.dir(recovered.id), '.work-' + j.id)))
    }
    await s.dispatch('retry', {
      ...args(recovered),
      jobId: recovered.jobs.find((j) => j.kind === 'image').id,
    })
    await s.queue.idle()
    assert.equal(s.view(recovered.id).jobs[0].status, 'done')
  } finally {
    await s.close()
  }
})

test('两次同分镜渲染分别检查，第二次调用不能误用第一条成片的检查记录', async (t) => {
  const gate = Promise.withResolvers()
  const reviewed = []
  const studio = new Studio(isolate(t), async ({ job, doc, stage }) => {
    await gate.promise
    mkdirSync(stage)
    writeFileSync(join(stage, 'out'), job.id)
    if (job.kind === 'check') {
      const videoId = doc.artifacts.find((a) => a.kind === 'video').id
      reviewed.push(videoId)
      return { filename: 'out', report: { hits: [], ocr: [], supported: true, videoId } }
    }
    return { filename: 'out', hasAudio: false }
  })
  try {
    const { id, rev } = await studio.execute('boot')
    const run = async (kind, refresh) => (await studio.execute('run', { id, rev, kind, refresh })).jobId
    const a = await run('video'),
      firstCheck = await run('check')
    const b = await run('video', { shots: [1] }),
      secondCheck = await run('check')
    assert.notEqual(firstCheck, secondCheck)
    assert.equal(await run('check'), secondCheck)
    gate.resolve()
    await studio.queue.idle()
    assert.deepEqual(reviewed, [a, b])
    assert.equal(studio.view(id).report.videoId, b)
  } finally {
    gate.resolve()
    await studio.close()
  }
})

test('数据库拒绝保存时不公布作品包、不推进版本或保留中间目录', async (t) => {
  const studio = new Studio(isolate(t), async ({ stage }) => {
    mkdirSync(stage)
    writeFileSync(join(stage, 'text.txt'), '样品')
    return { files: ['text.txt'] }
  })
  try {
    const { id, rev } = await checked(studio)
    studio.store.db.exec(
      "CREATE TRIGGER reject_history BEFORE INSERT ON history BEGIN SELECT RAISE(ABORT,'模拟写入失败'); END"
    )
    const { jobId } = await studio.execute('run', { id, rev, kind: 'export' })
    await studio.queue.idle()
    assert.equal(studio.store.job(jobId).status, 'failed')
    assert.equal(studio.view(id).rev, rev)
    assert.equal(studio.view(id).pack, null)
    assert.ok(
      readdirSync(studio.store.dir(id)).every((s) => !s.startsWith('作品包-') && !s.startsWith('.work-'))
    )
    studio.store.db.exec('DROP TRIGGER reject_history')
    await studio.execute('retry', { id, rev, jobId })
    await studio.queue.idle()
    assert.ok(existsSync(studio.view(id).pack.path))
  } finally {
    await studio.close()
  }
})

test('高版本库打开失败后立即释放项目锁', async (t) => {
  const { DatabaseSync } = await import('node:sqlite')
  const path = isolate(t)
  const db = new DatabaseSync(join(path, 'studio.sqlite'))
  db.exec('PRAGMA user_version=999')
  db.close()
  for (let i = 0; i < 2; i++) assert.throws(() => new Studio(path), /需要更新应用/)
})

test('待导出期间相同文件已被检查出严重问题，不能跳过检查直接发布', async (t) => {
  const gate = Promise.withResolvers()
  const actions = []
  const studio = new Studio(isolate(t), async ({ doc, job, stage }) => {
    actions.push(job.kind)
    await gate.promise
    mkdirSync(stage)
    writeFileSync(join(stage, 'report.json'), '{}')
    return {
      filename: 'report.json',
      report: {
        hits: [],
        ocr: [],
        supported: true,
        quality: {
          issues: [
            {
              severity: 'error',
              key: doc.selected,
              label: '主图',
              code: 'IMAGE_SIZE',
              message: '主图带错尺寸',
            },
          ],
          metrics: { images: [{ id: doc.selected }] },
        },
      },
    }
  })
  try {
    const { id, rev } = await checked(studio)
    await studio.execute('run', { id, rev, kind: 'check' })
    const { jobId } = await studio.execute('run', { id, rev, kind: 'export' })
    gate.resolve()
    await studio.queue.idle()
    assert.deepEqual(actions, ['check'])
    assert.equal(studio.store.job(jobId).status, 'failed')
    assert.match(studio.store.job(jobId).message, /主图带错尺寸/)
    assert.equal(studio.view(id).pack, null)
  } finally {
    gate.resolve()
    await studio.close()
  }
})

test('取消 40 个短任务后仍能找到运行任务，取消期间可提交新请求', async (t) => {
  const gate = Promise.withResolvers()
  const studio = new Studio(isolate(t), async ({ stage }) => {
    await gate.promise
    mkdirSync(stage)
    return { text: '完成' }
  })
  try {
    const { id, rev } = await studio.execute('boot')
    const run = (kind) => studio.execute('run', { id, rev, kind })
    const active = await run('ocr')
    for (let i = 0; i < 40; i++) {
      const { jobId } = await run('check')
      await studio.execute('cancel', { id, jobId })
    }
    const recent = studio.view(id).jobs
    assert.equal(recent.length, 40)
    assert.ok(recent.some((j) => j.id === active.jobId && j.status === 'running'))
    await studio.execute('cancel', { id, jobId: active.jobId })
    const next = await run('ocr')
    assert.notEqual(active.jobId, next.jobId)
    gate.resolve()
    await studio.queue.idle()
    assert.equal(studio.store.job(active.jobId).status, 'cancelled')
    assert.equal(studio.store.job(next.jobId).status, 'done')
  } finally {
    gate.resolve()
    await studio.close()
  }
})

test('数据库提交前进程突停，重开将未登记作品包隔离并保留文件', async (t) => {
  const root = isolate(t)
  const child = spawn(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `
   import {Studio} from './src/studio.mjs'
   import {mkdirSync,writeFileSync,readdirSync} from 'node:fs'
   import {join} from 'node:path'
   const studio=new Studio(process.env.STUDIO_HOME,async({stage})=>{
     mkdirSync(stage)
     writeFileSync(join(stage,'out'),'partial')
     return {files:['out']}
   })
   import {keyFor} from './src/domain.mjs'
   ${checked.toString()}
   const {id,rev}=await checked(studio)
   const tx=studio.store.tx.bind(studio.store)
   studio.store.tx=body=>tx(()=>{
     const result=body()
     if(readdirSync(studio.store.dir(id)).some(s=>s.startsWith('作品包-'))) process.exit(27)
     return result
   })
   await studio.execute('run',{kind:'export',id,rev})
   await studio.queue.idle()
 `,
    ],
    { cwd: join(import.meta.dirname, '..'), env: { ...process.env, STUDIO_HOME: root } }
  )
  const [code] = await once(child, 'close')
  assert.equal(code, 27)
  const studio = new Studio(root)
  try {
    const { id, pack, jobs } = await studio.execute('boot')
    const base = studio.store.dir(id)
    assert.equal(jobs[0].status, 'interrupted')
    assert.equal(pack, null)
    assert.ok(readdirSync(base).every((s) => !s.startsWith('作品包-')))
    assert.ok(existsSync(join(base, '.interrupted-' + jobs[0].id, 'out')))
  } finally {
    await studio.close()
  }
})

test('准备工作区失败明确记为失败，队列排空后可按原始输入重试', async (t) => {
  const studio = new Studio(isolate(t), async ({ stage }) => {
    mkdirSync(stage)
    return { text: '重试成功' }
  })
  try {
    const { id } = await studio.execute('boot')
    const row = studio.store.read(id)
    const dir = studio.store.dir.bind(studio.store)
    studio.store.dir = () => {
      throw new Error('作品路径不可用')
    }
    const job = studio.queue.submit(row, 'ocr')
    studio.store.dir = dir
    await studio.queue.idle()
    assert.equal(studio.store.job(job).status, 'failed')
    assert.match(studio.store.job(job).message, /作品路径不可用/)
    studio.queue.retry(row, job)
    await studio.queue.idle()
    assert.equal(studio.view(id).doc.ocr, '重试成功')
  } finally {
    await studio.close()
  }
})
