import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const directory = fileURLToPath(new URL('./words/', import.meta.url))
let previous, entries
// Match guard_scan.py: shared dictionaries apply to every channel. Reload
// on replacement, edits and additions even while the workbench is running.
export function dictionaryVersion(platform, dir = directory) {
  try {
    const files = readdirSync(dir)
      .filter((f) => f.endsWith('.json'))
      .sort()
    const signature = JSON.stringify([
      dir,
      files.map((f) => {
        const s = statSync(join(dir, f), { bigint: true })
        return [f, String(s.ino), String(s.size), String(s.mtimeNs), String(s.ctimeNs)]
      }),
    ])
    if (previous !== signature) {
      for (const key of ['common', 'douyin', 'xiaohongshu']) if (!files.includes(key + '.json')) return null
      entries = files.map((f) => {
        const raw = readFileSync(join(dir, f))
        const { platforms = ['douyin', 'xiaohongshu'] } = JSON.parse(raw)
        return { f, platforms, hash: createHash('sha256').update(raw).digest('hex') }
      })
      previous = signature
    }
    const relevant = entries.filter(
      ({ platforms: p }) => p.includes(platform) || (p.includes('douyin') && p.includes('xiaohongshu'))
    )
    return createHash('sha256').update(JSON.stringify(relevant)).digest('hex')
  } catch {
    return null
  }
}
