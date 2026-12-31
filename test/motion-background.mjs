// Standalone hardware check. The regular test suite does not load a GPU model.
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import sharp from 'sharp'
import { executable } from '../media/ffmpeg.mjs'

process.env.STUDIO_OFFLINE = '1'
const home = await mkdtemp(join(tmpdir(), '映物-动态背景-'))
process.env.STUDIO_HOME = home
const { Studio } = await import('../src/studio.mjs')
const studio = new Studio(home)
const cases = []
console.log('临时验证库', home)
try {
  let v = await studio.dispatch('boot')
  const change = async (patch) => {
    v = await studio.dispatch('change', { id: v.id, rev: v.rev, patch })
  }
  async function run(kind, label, refresh) {
    const start = Date.now()
    const job = await studio.dispatch('run', { kind, refresh, id: v.id, rev: v.rev })
    await studio.queue.idle()
    v = await studio.dispatch('get', { id: v.id })
    const entry = v.jobs.find((j) => j.id === job.jobId)
    assert.equal(entry?.status, 'done', entry?.message)
    const seconds = (Date.now() - start) / 1000
    if (kind !== 'video') return
    const video = v.video
    execFileSync(executable('ffmpeg'), ['-xerror', '-v', 'error', '-i', video.path, '-f', 'null', '-'])
    const item = { label, seconds, duration: video.seconds, cache: video.cache, file: video.path }
    cases.push(item)
    await writeFile(join(home, 'results.json'), JSON.stringify(cases, null, 2))
    console.log(JSON.stringify(item))
  }
  await change({ videoEngine: 'local', voice: 'none' })
  await run('video', '快速样片')
  const old = v.video,
    prior = v.rev
  const shots = v.doc.shots.map((s, i) => (i === 1 ? { ...s, narration: '海岛晴空' } : s))
  await change({ shots, videoEngine: 'motion', voice: 'say' })
  assert.equal(v.video, null)
  assert.equal(v.motionPlan.prepare, 3)
  await run('video', '三镜首次补齐', { prepareMotion: v.motionPlan.token })
  assert.equal(v.video.cache.layers.prepared, 3)
  assert.equal(v.motionPlan.missing, 0)
  assert.equal(v.video.timeline[1].narration, '海岛晴空')
  assert.equal(v.video.hasAudio, true)
  assert.deepEqual(v.doc.shots, shots)
  assert.ok(v.video.timeline.every((s) => s.motion?.mode === 'image-to-video' && s.motion.count === 12))
  for (const pair of v.video.frames) {
    const read = async (k) =>
      sharp(join(v.video.path, '..', v.video.directory, pair[k]))
        .resize(96, 144)
        .removeAlpha()
        .raw()
        .toBuffer()
    const a = await read('first'),
      b = await read('last')
    const avg = a.reduce((n, x, i) => n + Math.abs(x - b[i]), 0) / a.length
    assert.ok(avg > 0.2, '首尾帧应有可见差异')
  }
  await run('video', '三镜重复生成')
  assert.equal(v.video.cache.hits, 3)
  assert.equal(v.video.cache.layers.reused, 3)
  const copy = structuredClone(v.doc.shots)
  copy[1].caption = '海岛晴空'
  await change({ shots: copy })
  await run('video', '只改第二镜字幕')
  assert.equal(v.video.cache.hits, 2)
  assert.equal(v.video.cache.shots[1].motion, true)
  assert.equal(v.video.cache.shots[1].narration, true)
  await change({
    imageEngine: 'local',
    style: { scene: 'white', title: '鲜橙入夏', subtitle: 'MORI 330 mL', ratio: '16:9' },
  })
  await run('image')
  const one = { imageId: v.selected.id, seconds: 2, caption: '鲜橙入夏' }
  await change({ shots: [one, { ...one, caption: '海风吹过' }], voice: 'none', ratio: '16:9' })
  assert.equal(v.motionPlan.prepare, 1)
  await run('video', '白底横幅双引用', { prepareMotion: v.motionPlan.token })
  assert.equal(v.video.cache.layers.duplicates, 1)
  assert.equal(v.video.cache.shots[1].motion, true)
  assert.equal(v.video.motionLayers[0].method, 'soft-light')
  await run('video', '白底横幅复跑')
  assert.equal(v.video.cache.hits, 2)
  v = await studio.dispatch('restore', { id: v.id, rev: v.rev, targetRev: prior })
  assert.equal(v.video.id, old.id)
  assert.ok((await readFile(old.path)).length > 0)
  console.log('通过，已恢复快速样片')
} finally {
  await studio.close()
}
