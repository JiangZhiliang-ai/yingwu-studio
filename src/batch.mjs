import { dictionaryVersion } from '../content/dictionary.mjs'
import { semanticVersion } from './domain.mjs'
import { generalVersion } from '../content/general.mjs'
import { cosmeticsVersion } from '../content/cosmetics.mjs'
import { ruleVersion } from '../content/commerce.mjs'
// Batch work is private, serial and local-only. SQLite holds a process lease
// released by the OS on crash. Checkpoints and summaries are atomic files.
import { DatabaseSync } from 'node:sqlite'
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import {
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises'
import { join } from 'node:path'
import { prepareOrder, executeOrder, copyOrder } from './batch-order.mjs'

const hash = (value) => createHash('sha256').update(value).digest('hex')
const json = async (file) => JSON.parse(await readFile(file, 'utf8'))
async function atomic(file, body) {
  const tmp = file + '.' + randomUUID()
  await writeFile(tmp, JSON.stringify(body, null, 2), { mode: 0o600, flag: 'wx' })
  await rename(tmp, file)
}
async function metadata(path) {
  try {
    return await lstat(path)
  } catch (e) {
    if (e.code !== 'ENOENT') throw e
  }
}
async function digest(file) {
  const h = createHash('sha256')
  for await (const bytes of createReadStream(file)) h.update(bytes)
  return h.digest('hex')
}
async function tree(folder) {
  const files = []
  for (const name of (await readdir(folder)).sort()) {
    if (name === '.DS_Store') continue
    const path = join(folder, name),
      info = await lstat(path)
    if (!info.isFile() && !info.isDirectory()) throw new Error('输出目录内存在非普通文件')
    files.push([name, info.isFile() ? await digest(path) : await tree(path)])
  }
  return hash(JSON.stringify(files))
}
const pad = (i) => String(i + 1).padStart(3, '0')
const label = (s) =>
  Array.from(
    String(s)
      .normalize('NFC')
      .replace(/[^\p{L}\p{N}_-]/gu, '_')
  )
    .slice(0, 28)
    .join('')

function variants(orders, stableIds) {
  if (!Array.isArray(orders) || !orders.length) throw new Error('orders 需要至少一件商品')
  return orders.flatMap((item, i) => {
    const { variants, ...base } = item ?? {}
    const choices =
      Array.isArray(variants) && variants.length ? variants : variants === undefined ? [{}] : [null]
    return choices.map((version, j) => {
      const id = base.id ?? base.product?.name ?? pad(i)
      const variant = version?.id ?? version?.platform ?? base.platform ?? 'douyin'
      // Excel rows have validated, unique IDs. Sorting or inserting rows must
      // not change a previous job's key. JSON retains its original numbering.
      const name = stableIds
        ? 'Excel-' + label(id) + '-' + hash(String(id)).slice(0, 8) + '-' + label(variant)
        : pad(i) + '-' + label(id) + '-' + pad(j) + '-' + label(variant)
      const invalid =
        !version ||
        typeof version !== 'object' ||
        Array.isArray(version) ||
        ['file', 'assets', 'product', 'variants'].some((k) => Object.hasOwn(version, k))
      const order = { ...base, ...version }
      return {
        name,
        order,
        invalid,
        entry: {
          id,
          variant,
          product: base.product?.name,
          platform: order.platform ?? 'douyin',
          status: 'pending',
        },
      }
    })
  })
}

function totals(entries) {
  const t = {
    total: entries.length,
    done: 0,
    failed: 0,
    cancelled: 0,
    skipped: 0,
    waiting: 0,
    elapsedMs: 0,
    calls: 0,
    callsThisRun: 0,
    knownCny: 0,
    unknownCosts: 0,
    cacheHits: 0,
  }
  for (const entry of entries) {
    if (entry.status === 'done') t.done++
    else if (entry.status === 'failed') t.failed++
    else if (entry.status === 'cancelled') t.cancelled++
    else t.waiting++
    if (entry.reused) t.skipped++
    t.elapsedMs += entry.elapsedMs ?? 0
    for (const k of ['calls', 'knownCny', 'unknownCosts', 'cacheHits']) t[k] += entry.usage?.[k] ?? 0
    t.callsThisRun += entry.reused ? 0 : Math.max(0, (entry.usage?.calls ?? 0) - (entry.previousCalls ?? 0))
  }
  t.knownCny = Number(t.knownCny.toFixed(8))
  t.costCny = t.unknownCosts ? null : t.knownCny
  return t
}

async function privateDir(path) {
  if (!(await metadata(path))) await mkdir(path, { mode: 0o700 })
  if (!(await lstat(path)).isDirectory()) throw new Error('工作区目录无效')
}

async function variant({ row, Studio, dir, out, work, signal, progress, expectedAssets, redoId, onRedo }) {
  if (row.invalid) throw new Error('variants 应为独立方案列表，请在商品层填写素材与商品资料')
  const order = prepareOrder(row.order, dir, 100)
  const { entry } = row
  const scratch = await mkdtemp(join(work, 'stage-'))
  let app
  try {
    const hashes = []
    // Hash the exact bytes the importer sees, including all secondary views.
    // Changing the JSON or replacing a file creates a separate release.
    for (const [i, asset] of order.assets.entries()) {
      signal.throwIfAborted()
      const info = await stat(asset.file)
      if (!info.isFile() || info.size > 50 * 1024 * 1024) throw new Error('请选择 50 MB 以内的图片')
      const local = join(scratch, 'asset-' + i)
      await copyFile(asset.file, local)
      const actual = await digest(local)
      if (expectedAssets && expectedAssets.get(asset.file) !== actual)
        throw new Error('素材 ' + (i + 1) + ' 已在预览后修改，请重新选择订单')
      hashes.push(actual)
      asset.file = local
    }
    const rules = ruleVersion(row.order.platform)
    const words = dictionaryVersion(entry.platform)
    if (!words) throw Error('词库读取失败，请修复词库后再试')
    const key = hash(
      JSON.stringify([
        3,
        words,
        cosmeticsVersion,
        semanticVersion,
        ...(!row.order.product?.category || row.order.product.category === '非化妆品'
          ? [generalVersion]
          : []),
        row.name,
        row.order,
        hashes,
        ...(rules ? [rules] : []),
      ])
    )
    const group = join(work, key)
    await privateDir(group)
    const active = join(group, 'active.json')
    const pointer = await metadata(active)
    if (pointer && !pointer.isFile()) throw Error('批次版本记录无效')
    let generation = pointer ? (await json(active)).generation : 0
    if (!Number.isSafeInteger(generation) || generation < 0) throw Error('批次版本记录无效')
    const releaseName = () => row.name + '-' + key.slice(0, 12) + (generation ? '-重做' + generation : '')
    const workspace = () => (generation ? join(group, 'redo-' + generation) : group)
    const conflictId = () => key + '-' + generation
    if (redoId) {
      if (redoId !== conflictId()) throw Error('订单、素材或交付版本已变化，请重新续跑核对')
      // Only the row identified by the last failed run may start a fresh
      // generation. Do not rename, remove or overwrite a user's delivery.
      const old = join(out, releaseName())
      const published = await metadata(old)
      const previous = join(workspace(), 'state.json')
      if (!published || !(await metadata(previous))?.isFile()) throw Error('交付记录已变化，请重新续跑核对')
      const state = await json(previous)
      if (state.key !== key || (published.isDirectory() && (await tree(old)) === state.digest))
        throw Error('交付记录已变化，请重新续跑核对')
      signal.throwIfAborted()
      do {
        generation++
      } while ((await metadata(workspace())) || (await metadata(join(out, releaseName()))))
      await mkdir(workspace(), { mode: 0o700 })
      await atomic(active, { generation })
      await onRedo()
    }
    const root = workspace()
    await privateDir(root)
    const path = join(root, 'state.json')
    const prior = await metadata(path)
    if (prior && !prior.isFile()) throw new Error('进度文件无效')
    const state = prior ? await json(path) : { key, completed: 0 }
    if (state.key !== key) throw new Error('输入与进度文件不匹配')
    const save = () => atomic(path, state)
    const release = releaseName()
    const target = join(out, release)
    entry.inputId = key
    const published = await metadata(target)
    if (published) {
      if (!published.isDirectory() || !state.digest || (await tree(target)) !== state.digest) {
        if (state.digest) entry.redoId = conflictId()
        throw new Error('交付目录与记录不一致，已保留原件，可单独重做该行')
      }
      Object.assign(entry, {
        status: 'done',
        reused: true,
        folder: release,
        usage: state.usage,
        warnings: state.warnings,
      })
      return
    }
    if (state.completed > 0) entry.resumedSteps = state.completed
    await privateDir(join(root, 'studio'))
    app = new Studio(join(root, 'studio'))
    try {
      if (state.projectId)
        entry.previousCalls = (await app.dispatch('usage', { id: state.projectId })).summary.calls
      const view = await executeOrder({
        app,
        order,
        state,
        save,
        signal,
        progress: (step) => {
          entry.step = step
          progress(row.name + '  ' + step)
        },
      })
      const ready = join(scratch, 'ready')
      await mkdir(ready)
      const usage = await app.dispatch('usage', { id: view.id })
      await copyOrder(view, state, ready, usage)
      state.warnings = view.warnings
      const readyDigest = await tree(ready)
      // A missing release can be recreated only from an intact workspace.
      // Never replace the previous fingerprint with edited or partial copies.
      if (state.digest && state.digest !== readyDigest)
        throw new Error('中间作品已改变，无法恢复原交付，请使用新目录')
      state.digest = readyDigest
      state.usage = usage.summary
      await save()
      signal.throwIfAborted()
      if (await metadata(target)) throw new Error('交付目录已经存在')
      await rename(ready, target)
      Object.assign(entry, { status: 'done', folder: release, usage: state.usage, warnings: state.warnings })
    } catch (e) {
      if (state.projectId) {
        entry.usage = await app
          .dispatch('usage', { id: state.projectId })
          .then((u) => u.summary)
          .catch(() => null)
      }
      throw e
    }
  } finally {
    await app?.close()
    await rm(scratch, { recursive: true, force: true })
  }
}

export async function runBatch({
  Studio,
  orders,
  dir,
  out,
  resume = false,
  redoId,
  signal,
  progress = () => {},
  expectedAssets,
  stableIds = false,
}) {
  const rows = variants(orders, stableIds),
    entries = rows.map((r) => r.entry)
  const work = join(out, '.batch')
  const marker = join(work, 'type')
  const signature = 'output-studio-batch-v1'
  if (redoId !== undefined && (!resume || !/^[a-f0-9]{64}-\d+$/.test(redoId)))
    throw Error('请先续跑核对，再选择要重做的行')
  if (resume) {
    if (
      !(await metadata(out))?.isDirectory() ||
      !(await metadata(work))?.isDirectory() ||
      !(await metadata(marker))?.isFile() ||
      (await readFile(marker, 'utf8')) !== signature
    )
      throw new Error('仅可续跑本程序已创建的批次目录')
  } else {
    await mkdir(out, { mode: 0o700 })
    await mkdir(work, { mode: 0o700 })
    await writeFile(marker, signature, { flag: 'wx' })
  }
  const leasePath = join(work, 'session.lock')
  const lockFile = await metadata(leasePath)
  if (lockFile && !lockFile.isFile()) throw new Error('批次锁文件无效')
  const lock = new DatabaseSync(leasePath)
  const report = () => ({ version: 1, updatedAt: new Date().toISOString(), totals: totals(entries), entries })
  const update = () => atomic(join(out, '批量汇总.json'), report())
  try {
    try {
      lock.exec('BEGIN EXCLUSIVE')
    } catch {
      throw new Error('已有进程在处理本批次')
    }
    let started = false
    let targets = rows
    if (redoId) {
      const file = join(out, '批量汇总.json')
      if (!(await metadata(file))?.isFile()) throw Error('找不到原批次记录')
      const previous = (await json(file)).entries
      const index = previous.findIndex((e) => e.redoId === redoId && e.status === 'failed')
      if (index < 0 || previous.length !== rows.length) throw Error('请重新续跑核对需要重做的行')
      targets = [rows[index]]
      previous.forEach((e, i) => {
        if (i !== index) entries[i] = { ...e, previousCalls: e.usage?.calls ?? 0, elapsedMs: 0 }
      })
    }
    for (const row of targets) {
      if (signal.aborted) break
      const start = Date.now(),
        entry = row.entry
      entry.status = 'running'
      if (!redoId) await update()
      try {
        await variant({
          row,
          Studio,
          dir,
          out,
          work,
          signal,
          progress,
          expectedAssets,
          redoId,
          onRedo: () => {
            started = true
            return update()
          },
        })
      } catch (error) {
        if (redoId && !started) throw error
        entry.status = signal.aborted ? 'cancelled' : 'failed'
        entry.error = signal.aborted ? '已取消，可续跑' : error.message.slice(0, 500)
      } finally {
        entry.elapsedMs = Date.now() - start
        if (!redoId || started) await update()
      }
    }
    return report()
  } finally {
    lock.close()
  }
}

export async function runSingle({ Studio, order, dir, out, signal, progress }) {
  const input = prepareOrder(order, dir)
  await mkdir(out, { mode: 0o700 })
  const home = join(out, '.work'),
    state = { completed: 0 }
  let app
  try {
    app = new Studio(home)
    const view = await executeOrder({ app, order: input, state, signal, progress, save: async () => {} })
    const usage = await app.dispatch('usage', { id: view.id })
    await copyOrder(view, state, out, usage)
    return { output: out, warnings: view.warnings, usage: usage.summary }
  } finally {
    await app?.close()
    await rm(home, { force: true, recursive: true })
  }
}
