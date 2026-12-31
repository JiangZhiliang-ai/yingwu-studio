// Private, disposable cache per project. Each record is a checksummed header
// and ordered binary payloads. It never supplies file names to the application.
import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, readdir, readFile, rename, stat, unlink, utimes, writeFile } from 'node:fs/promises'
import { join, dirname } from 'node:path'

const quota = 512 * 1024 * 1024
const maxRecord = 64 * 1024 * 1024
const digest = (data) => createHash('sha256').update(data).digest('hex')
export const contentId = async (file, signal) => digest(await readFile(file, { signal }))

async function trim(root) {
  const names = (await readdir(root)).filter((n) => /^[a-f0-9]{64}\.bin$/.test(n))
  // Never remove published artifacts, only records written here.
  let used = 0
  const files = await Promise.all(
    names.map(async (name) => {
      const path = join(root, name)
      const { size, mtimeMs } = await lstat(path)
      return { path, size, mtimeMs }
    })
  )
  for (const { size, path } of files.sort((a, b) => b.mtimeMs - a.mtimeMs)) {
    used += size
    if (used > quota) await unlink(path)
  }
}

async function restore(path, id, count, signal) {
  const file = await lstat(path)
  if (!file.isFile() || file.size > maxRecord) return
  const record = await readFile(path, { signal })
  if (digest(record.subarray(64)) !== record.toString('ascii', 0, 64)) return
  const newline = record.indexOf(10, 64)
  if (newline < 65 || newline > 16384) return
  const info = JSON.parse(record.toString('utf8', 64, newline))
  if (info.id !== id || info.lengths?.length !== count) return
  let pos = newline + 1
  const parts = []
  for (const length of info.lengths) {
    if (!Number.isSafeInteger(length) || length <= 0 || pos + length > record.length) return
    parts.push(record.subarray(pos, pos + length))
    pos += length
  }
  if (pos !== record.length) return
  return { parts, value: info.value }
}

async function save(path, id, files, value, signal) {
  const sizes = await Promise.all(files.map(async (f) => (await stat(f)).size))
  if (sizes.some((n) => !n) || sizes.reduce((a, b) => a + b, 0) > maxRecord - 16384) return
  const header = Buffer.from(JSON.stringify({ id, lengths: sizes, value }) + '\n')
  if (header.length > 16000) return
  const hash = createHash('sha256').update(header)
  const parts = [header]
  for (const file of files) {
    const data = await readFile(file, { signal })
    parts.push(data)
    hash.update(data)
  }
  const temp = path + '.' + randomUUID() + '.tmp'
  try {
    await writeFile(temp, [Buffer.from(hash.digest('hex')), ...parts], { flag: 'wx', mode: 0o600, signal })
    signal?.throwIfAborted()
    await rename(temp, path)
    await trim(dirname(path))
  } finally {
    await unlink(temp).catch(() => {})
  }
}

export async function cachedFiles({ base, key, files, signal, refresh = false }, generate) {
  signal?.throwIfAborted()
  if (!base) return { hit: false, value: await generate() }
  const id = digest(JSON.stringify(['render-v1', key]))
  const root = join(base, '.render-cache')
  const path = join(root, id + '.bin')
  const ready = await mkdir(root, { recursive: true, mode: 0o700 })
    .then(async () => (await lstat(root)).isDirectory())
    .catch(() => false)
  if (ready && !refresh) {
    const record = await restore(path, id, files.length, signal).catch(() => null)
    signal?.throwIfAborted()
    if (record) {
      for (const [i, f] of files.entries()) {
        // The caller owns these fresh paths in its unpublished staging area.
        await mkdir(dirname(f), { recursive: true })
        await writeFile(f, record.parts[i], { signal, flag: 'wx' })
      }
      const now = new Date()
      await utimes(path, now, now).catch(() => {})
      return { hit: true, value: record.value }
    }
  }
  signal?.throwIfAborted()
  const value = await generate()
  signal?.throwIfAborted()
  // A full disk or a failed cache update must not hide a good render.
  if (ready) await save(path, id, files, value, signal).catch(() => {})
  signal?.throwIfAborted()
  return { hit: false, value }
}
