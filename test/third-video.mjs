// Regenerate a square master and a voiced portrait clip in an isolated library.
import { mkdtemp, rm, copyFile, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { Studio } from '../src/studio.mjs'
import { executable } from '../media/ffmpeg.mjs'
assert.equal(process.env.STUDIO_OFFLINE, '1')
const dir = await mkdtemp(join(tmpdir(), '映物-配音-'))
const s = new Studio(dir)
const proof = join(import.meta.dirname, '../验证/第三批')
await mkdir(proof, { recursive: true })
try {
  let v = await s.create({ file: join(proof, '../第一批/实拍/hFc2dPjoyM4.jpg'), name: '包装展示' })
  const change = async (patch) => {
    v = await s.execute('change', { id: v.id, rev: v.rev, patch })
  }
  const run = async (kind) => {
    await s.execute('run', { id: v.id, rev: v.rev, kind })
    await s.queue.idle()
    v = s.view(v.id)
    assert.equal(v.jobs[0].status, 'done', v.jobs[0].message)
  }
  await change({ style: { scene: 'beach', ratio: '1:1' }, voice: 'say', ratio: '9:16' })
  await run('image')
  const narration = '先看一下这款商品的外包装，再看看瓶身上的文字。使用之前，请仔细阅读标签上的说明。'
  await change({
    shots: [{ imageId: v.selected.id, seconds: 2, narration, caption: '使用前请阅读标签说明' }],
  })
  await run('video')
  const [line] = v.video.timeline
  assert.ok(line.audioSeconds > 6 && line.seconds >= line.audioSeconds && line.requestedSeconds === 2)
  assert.equal(v.video.reframed[0], true)
  const mp4 = join(proof, '长配音竖屏.mp4')
  await copyFile(v.video.path, mp4)
  await copyFile(v.selected.path, join(proof, '配音原主图.png'))
  const args = [
    '-hide_banner',
    '-i',
    mp4,
    '-vf',
    'freezedetect=n=-60dB:d=1',
    '-af',
    'volumedetect',
    '-f',
    'null',
    '-',
  ]
  const { spawnSync } = await import('node:child_process')
  const test = spawnSync(executable(), args, { encoding: 'utf8' })
  assert.equal(test.status, 0)
  assert.doesNotMatch(test.stderr, /freeze_start/)
  assert.match(test.stderr, /max_volume: -?[\d.]+ dB/)
  await writeFile(join(proof, '长配音检测.log'), test.stderr)
  console.log(
    JSON.stringify(
      {
        source: [v.selected.width, v.selected.height],
        output: [v.video.width, v.video.height],
        line,
        freezeAtLeastOneSecond: 0,
        peak: test.stderr.match(/max_volume: (.*) dB/)[1],
      },
      null,
      2
    )
  )
} finally {
  await s.close()
  await rm(dir, { recursive: true, force: true })
}
