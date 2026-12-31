import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, readFileSync, mkdirSync, readdirSync, lstatSync, copyFileSync, constants } from 'node:fs'
import { join, basename, extname } from 'node:path'
import { check } from './domain.mjs'
import { inspectOrders } from './excel-orders.mjs'

const demo = join(import.meta.dirname, '../docs/批量任务示例.json')
function summary(folder) {
  try {
    const file = join(folder, '批量汇总.json')
    const { totals, entries, updatedAt } = JSON.parse(readFileSync(file, 'utf8'))
    return {
      folder,
      totals,
      updatedAt,
      entries: entries.map(({ id, variant, product, status, error, step, reused, redoId }) => ({
        id,
        variant,
        product,
        status,
        error,
        step,
        reused,
        redoId,
      })),
    }
  } catch {
    return null
  }
}
// Reuse the exact offline CLI, including its process lease and content checks.
// The native OpenPanel grants one order path. The web page cannot set the output path.
export class DesktopBatch {
  constructor(home) {
    this.base = join(home, '批量作品')
    this.recent = new Map()
    this.templates = join(home, '订单模板')
  }
  template() {
    // The picker can reveal only paths inside the active library. Keep
    // spreadsheet and sample photos together without replacing edited files.
    const files = ['docs/批量生产模板.xlsx', 'assets/mori.png', 'assets/beach.png']
    const source = (f) => join(import.meta.dirname, '..', f)
    mkdirSync(this.templates, { recursive: true, mode: 0o700 })
    check(lstatSync(this.templates).isDirectory(), '模板目录不可用')
    for (let i = 1; i <= 100; i++) {
      const path = join(this.templates, '批量生产' + (i > 1 ? '-' + i : ''))
      if (!existsSync(path)) {
        mkdirSync(path, { mode: 0o700 })
        for (const dir of ['docs', 'assets']) mkdirSync(join(path, dir), { mode: 0o700 })
        for (const f of files) copyFileSync(source(f), join(path, f), constants.COPYFILE_EXCL)
        return join(path, files[0])
      }
      if (
        ['', 'docs', 'assets'].every((d) =>
          lstatSync(join(path, d), { throwIfNoEntry: false })?.isDirectory()
        ) &&
        files.every((f) => {
          const info = lstatSync(join(path, f), { throwIfNoEntry: false })
          return (
            info?.isFile() &&
            info.size === lstatSync(source(f)).size &&
            readFileSync(join(path, f)).equals(readFileSync(source(f)))
          )
        })
      )
        return join(path, files[0])
    }
    throw Error('请先整理订单模板目录')
  }
  status() {
    const folders = existsSync(this.base)
      ? readdirSync(this.base, { withFileTypes: true })
          .filter((f) => f.isDirectory())
          .map((f) => join(this.base, f.name))
      : []
    const records = folders
      .map(summary)
      .filter(Boolean)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    return {
      busy: !!this.child,
      active: this.active ?? null,
      records: records.slice(0, 25).map((r) => ({ ...r, ready: this.recent.has(r.folder) })),
      base: folders.length ? this.base : null,
    }
  }
  async preview(file) {
    check(!this.child && !this.preparing, '正在处理订单，请稍候', 'BUSY')
    this.pending = null
    this.preparing = new AbortController()
    try {
      const { rows, errors, orderHash, assetHash } = await inspectOrders(
        file,
        undefined,
        this.preparing.signal
      )
      const token = errors ? null : randomUUID()
      if (token) this.pending = { file, orderHash, assetHash, token }
      return { name: basename(file), rows, errors, token }
    } finally {
      this.preparing = null
    }
  }
  async start(token) {
    check(!this.child && !this.preparing, '正在处理订单，请稍候', 'BUSY')
    const job = this.pending
    check(job && token === job.token, '请先重新选择并预览订单', 'STALE')
    this.pending = null
    this.preparing = new AbortController()
    try {
      const now = await inspectOrders(job.file, job.orderHash, this.preparing.signal)
      check(!now.errors && now.assetHash === job.assetHash, '素材已在预览后修改，请重新选择订单', 'STALE')
      return this.#launch(job.file, job)
    } finally {
      this.preparing = null
    }
  }
  async redo(folder, redoId) {
    check(!this.child && !this.preparing, '正在处理订单，请稍候', 'BUSY')
    const item = this.recent.get(folder)
    check(
      item && /^[a-f0-9]{64}-\d+$/.test(redoId) && summary(folder)?.entries.some((e) => e.redoId === redoId),
      '请先重新选择原订单续跑核对'
    )
    this.preparing = new AbortController()
    try {
      const { file, job } = item
      if (job) {
        const now = await inspectOrders(file, job.orderHash, this.preparing.signal)
        check(!now.errors && now.assetHash === job.assetHash, '订单或素材已变化，请重新选择订单')
      }
      return this.#launch(file, job, redoId)
    } finally {
      this.preparing = null
    }
  }
  #launch(file, job, redoId) {
    check(!this.child, '当前批次仍在处理，请等候或取消', 'BUSY')
    this.pending = null
    const env = { PATH: process.env.PATH, HOME: process.env.HOME, LANG: 'zh_CN.UTF-8', STUDIO_OFFLINE: '1' }
    if (job) {
      env.STUDIO_ORDER_HASH = job.orderHash
      env.STUDIO_ASSET_HASH = job.assetHash
    }
    mkdirSync(this.base, { recursive: true, mode: 0o700 })
    check(lstatSync(this.base).isDirectory(), '批量作品目录不可用')
    const name = basename(file, extname(file))
      .replace(/[^\p{L}\p{N}_-]/gu, '_')
      .slice(0, 38)
    const target = join(this.base, name + '-' + createHash('sha256').update(file).digest('hex').slice(0, 12))
    const resume = existsSync(target)
    if (resume) check(lstatSync(target).isDirectory(), '批次目录不可用')
    const args = [join(import.meta.dirname, 'produce.mjs'), file, target, ...(resume ? ['--resume'] : [])]
    if (redoId) args.push('--redo=' + redoId)
    this.recent.set(target, { file, job })
    const child = spawn(process.execPath, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      env,
    })
    this.child = child
    const info = (this.active = {
      folder: target,
      name: basename(file),
      step: resume ? '正在核对已有作品' : '正在读取订单',
      status: 'running',
    })
    child.stdout.setEncoding('utf8').on('data', (s) => {
      const line = s.trim().split('\n').at(-1)
      if (line && !line.startsWith('{')) info.step = line.slice(-140)
    })
    child.stderr.resume()
    child.on('error', () => {
      info.step = '无法启动本机生产服务'
    })
    this.finished = new Promise((resolve) =>
      child.once('close', (code) => {
        this.child = null
        info.status = info.status === 'stopping' ? 'cancelled' : code === 0 ? 'done' : 'failed'
        info.step = {
          cancelled: '已取消，重新选择相同订单可续跑',
          failed: '本次生产未完成，请核对订单和失败步骤',
          done: '本批次已完成',
        }[info.status]
        resolve()
      })
    )
    return this.status()
  }
  stop() {
    this.pending = null
    this.preparing?.abort()
    if (this.child) {
      this.active.status = 'stopping'
      this.child.kill('SIGTERM')
    }
    return this.status()
  }
  async close() {
    this.pending = null
    this.preparing?.abort()
    if (this.child) {
      this.stop()
      await this.finished
    }
  }
  handle(method, p = {}) {
    if (method === 'batchTemplate') return this.template()
    if (method === 'batchPreview') return this.preview(p.file)
    if (method === 'batchRedo') return this.redo(p.folder, p.redoId)
    if (method === 'batchStart') return this.start(p.token)
    if (method === 'batchDemo') {
      check(!this.preparing, '正在核对订单，请稍候', 'BUSY')
      return this.#launch(demo)
    }
    if (method === 'batchStatus') return this.status()
    if (method === 'batchCancel') return this.stop()
    throw Error('未知批量命令')
  }
}
