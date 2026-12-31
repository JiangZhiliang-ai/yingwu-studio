// End-to-end exercise on a public product photograph and fictional test data.
import { serve } from '../src/team.mjs'
import { client, run, ref } from './team-client.mjs'
import { mkdtemp, mkdir, rm, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { executable } from '../media/ffmpeg.mjs'

assert.equal(process.env.STUDIO_OFFLINE, '1')
const root = await mkdtemp(join(tmpdir(), 'yw-trial-'))
const proof = join(import.meta.dirname, process.env.STUDIO_PROOF || '../验证/第二批')
await mkdir(proof, { recursive: true })
let requests = 0
const service = await serve({
  root,
  demo: true,
  backups: false,
  request: () => {
    requests++
    throw Error('外部调用被禁止')
  },
})
const c = client(service.origin),
  review = client(service.origin)
try {
  const password = randomUUID()
  const owner = (await c.post('/setup', { name: '样片制作', password })).id
  await c.rpc('addUser', { name: '样片复核', role: 'reviewer', password })
  await review.post('/login', { name: '样片复核', password })
  const bytes = await readFile(join(proof, '../第一批/实拍/hFc2dPjoyM4.jpg'))
  const file = await c.post('/upload', bytes, {
    'X-Name': encodeURIComponent('测试滴管瓶.jpg'),
    'Content-Type': 'image/jpeg',
  })
  let v = await c.rpc('create', { file })
  const task = async (kind) => {
    v = await run(c, v, kind)
    console.log(kind, v.rev, v.jobs[0].message)
  }
  for (const k of ['ocr', 'cutout', 'analyze']) await task(k)
  const product = {
    name: '演练样品',
    category: '普通',
    facts: '滴管包装、瓶装',
    effects: ['保湿'],
    registration: '内部演练编号',
    evidence: '模拟信息，仅用于流程测试，未核实实际功效',
  }
  const patch = {
    product,
    assist: { compose: true, check: true, image: true, video: true },
    style: { ratio: '1:1', scene: 'garden' },
    ratio: process.env.STUDIO_VERTICAL === '1' ? '9:16' : '1:1',
    voice: 'say',
  }
  v = await c.rpc('change', { ...ref(v), patch })
  await task('compose')
  const candidate = v.doc.candidates[0]
  assert.equal(candidate.choices.length, 3)
  await writeFile(join(proof, '演练候选稿.json'), JSON.stringify(candidate, null, 2))
  v = await c.rpc('action', { ...ref(v), action: 'adopt', candidateId: candidate.id, index: 1 })
  await task('image')
  const shots = ['这是商品展示', '请看瓶身包装'].map((caption) => ({
    imageId: v.selected.id,
    caption,
    seconds: 3,
  }))
  v = await c.rpc('change', { ...ref(v), patch: { shots } })
  await task('video')
  console.log(v.video.mode, JSON.stringify(v.video.cache.shots))
  if (process.env.STUDIO_VERTICAL === '1') {
    assert.equal(v.video.height, 1280)
    assert.ok(v.video.reframed.every(Boolean))
  }
  for (const s of v.video.cache.shots) assert.equal(s.packaging?.final.frames, 72)
  await task('check')
  console.log(
    v.report.semantic,
    v.report.sources.map((x) => x.key),
    v.report.quality.issues.map((x) => x.code),
    v.report.hits.map((x) => x.word)
  )
  assert.equal(v.report.semantic.status, 'demo')
  assert.ok(v.report.sources.some((x) => x.key.startsWith('voice.')))
  assert.ok(v.report.sources.some((x) => x.key.startsWith('shot.')))
  v = await c.rpc('submitReview', ref(v))
  v = await review.rpc('get', { id: v.id, owner })
  if (v.report.hits.length)
    await assert.rejects(review.rpc('approve', { ...ref(v), owner, note: '命中未处理' }), /用词/)
  for (const [index] of v.report.hits.entries()) {
    v = await review.rpc('action', {
      ...ref(v),
      owner,
      action: 'reviewHit',
      reportId: v.reportId,
      index,
      reason: '仅用模拟信息核验审批流程，不作发布用途',
      confirmed: true,
    })
  }
  // Exercise the reviewer interaction on the isolated fixture only. A playback
  // duration comes from decoding each requested range, never from live decisions.
  if (v.voiceReview?.pending) {
    await assert.rejects(review.rpc('approve', { ...ref(v), owner, note: '口播未核对' }))
    const preview = join(root, '核实.mp4')
    await writeFile(preview, Buffer.from(await (await review.get(v.video.url)).arrayBuffer()))
    for (const item of v.voiceReview.items.filter((i) => !i.confirmed)) {
      const pcm = execFileSync(executable(), [
        '-v',
        'error',
        '-ss',
        String(item.start),
        '-i',
        preview,
        '-t',
        String(item.end - item.start),
        '-vn',
        '-ar',
        '16000',
        '-ac',
        '1',
        '-f',
        's16le',
        '-',
      ])
      console.log('演练核对转写差异', item.expected, item.actual, pcm.length / 32000)
      v = await review.rpc('action', {
        ...ref(v),
        owner,
        action: 'reviewVoice',
        itemId: item.id,
        confirmed: true,
        reportId: v.reportId,
        videoId: v.video.id,
        playedSeconds: pcm.length / 32000,
      })
    }
  }
  assert.equal(v.voiceReview?.pending || 0, 0)
  await review.rpc('approve', { ...ref(v), owner, note: '纯演练，仅用于核验功能，禁止发布' })
  v = await c.rpc('get', { id: v.id })
  await task('export')
  const zip = await c.get(v.pack.path)
  assert.equal(zip.status, 200)
  const path = join(proof, '团队演练作品包.zip')
  await writeFile(path, Buffer.from(await zip.arrayBuffer()))
  execFileSync('/usr/bin/unzip', ['-t', path])
  const dest = join(proof, '演练作品包')
  execFileSync('/usr/bin/ditto', ['-x', '-k', path, dest])
  const movie = join(dest, '配音短片.mp4')
  execFileSync(executable(), ['-v', 'error', '-xerror', '-i', movie, '-f', 'null', '-'])
  const info = execFileSync(
    executable('ffprobe'),
    [
      '-v',
      'error',
      '-count_frames',
      '-show_entries',
      'stream=codec_name,duration,nb_read_frames',
      '-of',
      'compact',
      movie,
    ],
    { encoding: 'utf8' }
  )
  assert.equal(requests, 0)
  assert.match(info, /nb_read_frames=144/)
  console.log(info, '模型网络请求', requests, '文件数', v.pack.files.length + 1)
} finally {
  await service.close()
  await rm(root, { recursive: true, force: true })
}
