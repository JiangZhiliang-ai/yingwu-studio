import { DatabaseSync, backup } from 'node:sqlite'
import { mkdir, cp, rename, rm, readdir } from 'node:fs/promises'
import { constants, existsSync } from 'node:fs'
import { join, dirname, basename } from 'node:path'
import { homedir } from 'node:os'
import { randomUUID } from 'node:crypto'
export const support = join(homedir(), 'Library/Application Support/映物')
export const personal = join(support, '个人资料')
export const day = (d = new Date()) =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(d)
const exists = (p) => existsSync(join(p, 'studio.sqlite'))
async function copyDb(file, dest) {
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    await backup(db, dest)
  } finally {
    db.close()
  }
  const check = new DatabaseSync(dest)
  try {
    if (basename(dest) === 'team.sqlite') {
      check.exec(
        "UPDATE settings SET secret=NULL,policy=json_set(policy,'$.enabled',json('false')); VACUUM; PRAGMA wal_checkpoint(TRUNCATE)"
      )
    }
    if (check.prepare('PRAGMA quick_check').get().quick_check !== 'ok') throw Error('资料库备份不完整')
  } finally {
    check.close()
  }
}
async function snapshot(src, dst) {
  await mkdir(dst, { recursive: true, mode: 0o700 })
  const entries = await readdir(src, { withFileTypes: true })
  // Snapshot the database before the immutable media it references.
  for (const e of entries)
    if (e.isFile() && e.name.endsWith('.sqlite')) await copyDb(join(src, e.name), join(dst, e.name))
  for (const e of entries) {
    if (
      e.name.startsWith('.') ||
      /\.sqlite(?:-.*)?$|\.lock(?:-.*)?$/.test(e.name) ||
      e.isSymbolicLink() ||
      e.name === 'uploads'
    )
      continue
    const from = join(src, e.name),
      to = join(dst, e.name)
    if (e.name === 'members' || exists(from)) await snapshot(from, to)
    else
      await cp(from, to, {
        recursive: true,
        mode: constants.COPYFILE_FICLONE,
        filter: (p) => !/^\.(work-|studio-view-|cache|render-|interrupted-)/.test(basename(p)),
      })
  }
}
export async function migrate(src, dest) {
  const ready = join(dest, '.ready-to-import')
  if (exists(dest)) return false
  if (!exists(src) && !exists(ready)) return false
  await mkdir(dest, { recursive: true, mode: 0o700 })
  const temp = join(dest, '.import-' + randomUUID())
  const lease = new DatabaseSync(join(dest, 'session.lock'))
  let old
  try {
    try {
      lease.exec('BEGIN EXCLUSIVE')
    } catch {
      throw Error('工作台正在使用资料库，请稍后再试')
    }
    if (exists(dest)) return false
    if (!exists(ready)) {
      old = new DatabaseSync(join(src, 'session.lock'))
      try {
        old.exec('BEGIN EXCLUSIVE')
      } catch {
        throw Error('请先关闭旧版工作台后再迁移资料')
      }
      await snapshot(src, temp)
      await rename(temp, ready)
    }
    // Move only verified snapshots. After an interruption resume from remaining
    // entries, committing studio.sqlite last as the ready marker.
    const entries = await readdir(ready)
    for (const name of entries)
      if (existsSync(join(dest, name))) throw Error('目标资料目录已有同名文件，已停止迁移')
    for (const name of entries.filter((n) => n !== 'studio.sqlite').concat('studio.sqlite'))
      await rename(join(ready, name), join(dest, name))
    await rm(ready, { recursive: true, force: true })
    return true
  } finally {
    old?.close()
    lease.close()
    await rm(temp, { recursive: true, force: true })
  }
}
export async function daily(home, root = join(dirname(home), '每日备份', basename(home)), when = day()) {
  const dst = join(root, when)
  if (existsSync(dst)) return dst
  const tmp = join(root, '.备份-' + randomUUID())
  await mkdir(root, { recursive: true, mode: 0o700 })
  try {
    await snapshot(home, tmp)
    await rename(tmp, dst)
    const dates = (await readdir(root)).filter((n) => /^\d{4}-\d\d-\d\d$/.test(n)).sort()
    for (const n of dates.slice(0, -14)) await rm(join(root, n), { recursive: true })
    return dst
  } finally {
    await rm(tmp, { recursive: true, force: true })
  }
}
export function schedule(home, root, report = console.error) {
  let active
  const tick = () =>
    (active ??= daily(home, root)
      .catch((e) => report('每日备份失败 ' + e.message))
      .finally(() => {
        active = null
      }))
  const timer = setInterval(tick, 15 * 60 * 1000)
  timer.unref()
  tick()
  return async () => {
    clearInterval(timer)
    await active
  }
}
