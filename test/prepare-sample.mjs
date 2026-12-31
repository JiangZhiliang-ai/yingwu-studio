// Create a playable example from the application's own sample shots.
import assert from 'node:assert/strict'
import { resolve, join } from 'node:path'
import { existsSync } from 'node:fs'
const home = resolve(process.argv[2])
process.env.STUDIO_OFFLINE = '1'
process.env.STUDIO_HOME = home
const { Studio } = await import('../src/studio.mjs')
assert(!existsSync(join(home, 'studio.sqlite')), '请选择未使用的体验库')
const studio = new Studio(home)
try {
  let v = await studio.dispatch('boot')
  for (const kind of ['video', 'check']) {
    const { jobId } = await studio.dispatch('run', { id: v.id, rev: v.rev, kind })
    await studio.queue.idle()
    v = await studio.dispatch('get', { id: v.id })
    const j = v.jobs.find((j) => j.id === jobId)
    assert.equal(j.status, 'done', j.message)
  }
  assert.equal(v.video.seconds, 9)
  assert(v.report.hits.some((hit) => hit.word === '最佳'))
  console.log(
    JSON.stringify({ project: v.id, video: v.video.path, items: v.report.hits.length, quality: v.issues })
  )
} finally {
  await studio.close()
}
