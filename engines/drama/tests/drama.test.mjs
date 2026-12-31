import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, writeFile, readdir, mkdtemp, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import sharp from 'sharp'
import { executable } from '../../../media/ffmpeg.mjs'
import { plan, renderVideo, status, storyboard } from '../index.mjs'
import { ShotEncoder } from '../ffmpeg.mjs'

const exec = promisify(execFile)
const root = resolve(import.meta.dirname, '..')
const src = join(root, '../../assets/mori.png')
const shots = [
  { image: src, caption: '一口鲜橙。', seconds: 2 },
  { image: join(root, '../../assets/beach.png'), caption: '夏日海风。', seconds: 2 },
]
const pathFor = async (t) => {
  const path = await mkdtemp(join(root, ".测试 空格'"))
  t.after(() => rm(path, { force: true, recursive: true }))
  return path
}
async function probe(path) {
  const { stdout } = await exec(executable('ffprobe'), [
    '-v',
    'error',
    '-count_frames',
    '-show_entries',
    'stream=codec_name,nb_read_frames,width,height,duration,r_frame_rate',
    '-of',
    'json',
    path,
  ])
  await exec(executable('ffmpeg'), ['-v', 'error', '-xerror', '-i', path, '-f', 'null', '-'])
  return JSON.parse(stdout).streams
}
// All local cases select local explicitly so that shell credentials can never trigger a network request.
const local = (opts) => renderVideo({ ...opts, mode: 'local', voice: opts.voice ?? 'none' })

test('镜头规划：保留短镜，另给配音时长建议', async () => {
  const p = plan({ ratio: '1:1', shots })
  assert.equal(p.width, 720)
  assert.equal(p.height, 720)
  assert.equal(p.seconds, 4)
  assert.equal(p.timeline[1].start, 2)
  assert.ok(p.timeline[1].voiceEstimate >= 4)
  assert.equal(status().ffmpeg, true)
})
test('合成器：真实规整、首尾帧与拼接，静音 96 帧全量解码', async (t) => {
  const dir = await pathFor(t)
  const spies = ['normalizeSegment', 'extractFirstFrame', 'extractLastFrame', 'concatSegments'].map((name) =>
    t.mock.method(ShotEncoder.prototype, name)
  )
  const progress = []
  const r = await local({ shots, output: join(dir, '静音.mp4'), onProgress: (n) => progress.push(n) })
  assert.equal(r.engine, 'studio-video')
  assert.deepEqual(
    spies.map((s) => s.mock.callCount()),
    [2, 2, 2, 1]
  )
  assert.equal(r.seconds, 4)
  assert.equal(progress[0], 0)
  assert.equal(progress.at(-1), 1)
  assert.ok(progress.every((n, i) => !i || n > progress[i - 1]))
  assert.equal((await readdir(r.directory)).length, 5)
  for (const pair of r.frames) {
    for (const f of [pair.first, pair.last])
      assert.equal((await sharp(join(r.directory, f)).metadata()).height, 1280)
  }
  const streams = await probe(r.output)
  assert.equal(streams.length, 1)
  assert.equal(streams[0].codec_name, 'h264')
  assert.equal(streams[0].r_frame_rate, '24/1')
  assert.equal(Number(streams[0].nb_read_frames), 96)
})
test('本机中文语音与单镜静音混排、按配音时长运镜、音轨非零', async (t) => {
  const dir = await pathFor(t)
  const r = await local({
    shots: [
      { ...shots[0], caption: '新鲜橙子的味道，清清爽爽，气泡一直在绽放。' },
      { ...shots[1], caption: '' },
    ],
    voice: 'say',
    voiceName: 'Tingting',
    ratio: '16:9',
    output: join(dir, '配音.mp4'),
  })
  assert.ok(r.hasAudio)
  assert.equal(r.timeline[0].requestedSeconds, 2)
  assert.ok(r.timeline[0].audioSeconds > 2)
  assert.ok(r.timeline[0].seconds >= r.timeline[0].audioSeconds)
  const freeze = await exec(executable('ffmpeg'), [
    '-hide_banner',
    '-i',
    r.output,
    '-vf',
    'freezedetect=n=-60dB:d=1',
    '-an',
    '-f',
    'null',
    '-',
  ])
  assert.doesNotMatch(freeze.stderr, /freeze_start/)
  assert.ok(r.timeline[1].start > 2)
  const streams = await probe(r.output)
  assert.equal(streams.length, 2)
  assert.equal(streams[0].width, 1280)
  assert.equal(streams[1].codec_name, 'aac')
  const meter = await exec(executable('ffmpeg'), [
    '-hide_banner',
    '-i',
    r.output,
    '-af',
    'volumedetect',
    '-vn',
    '-f',
    'null',
    '-',
  ])
  assert.ok(Number(meter.stderr.match(/max_volume: ([-\d.]+) dB/)?.[1]) > -48)
})
test('取消后无临时帧和半成品，不覆盖旧文件', async (t) => {
  const dir = await pathFor(t),
    output = join(dir, '保留.mp4')
  await writeFile(output, '保留')
  const ctl = new AbortController()
  await assert.rejects(
    local({
      shots,
      output,
      signal: ctl.signal,
      onProgress: (p) => {
        if (p > 0.62) ctl.abort()
      },
    }),
    { name: 'AbortError' }
  )
  assert.equal(await readFile(output, 'utf8'), '保留')
  assert.deepEqual(await readdir(dir), ['保留.mp4'])
})
test('禁用云端时绝不外发，启用后仅用本地桩验证 Agnes 参考图、视频、轮询和下载链路', async (t) => {
  const dir = await pathFor(t)
  const sample = join(dir, 'mock.mp4')
  await exec(executable('ffmpeg'), [
    '-hide_banner',
    '-loglevel',
    'error',
    '-f',
    'lavfi',
    '-i',
    'color=s=96x160:d=2.3:r=24:c=orange',
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    sample,
  ])
  const opts = { shots, mode: 'agnes', voice: 'none', ratio: '9:16', output: join(dir, '结果.mp4') }
  const calls = []
  const fake = async (url, options) => {
    const u = new URL(url)
    const payload = options.body ? JSON.parse(options.body) : null
    calls.push(u.pathname)
    if (u.pathname === '/video.mp4') {
      assert.equal(options.headers, undefined)
      return new Response(await readFile(sample))
    }
    assert.equal(options.headers.Authorization, 'Bearer test-ag-only')
    if (u.pathname === '/v1/images/generations') {
      assert.equal(payload.extra_body.image.length, calls.length === 1 ? 1 : 2)
      assert.match(payload.extra_body.image[0], /^data:image\/jpeg;base64,/)
      return Response.json({ data: [{ url: 'https://test.invalid/frame.jpg' }] })
    }
    if (u.pathname === '/v1/videos') {
      assert.equal(payload.first_frame, 'https://test.invalid/frame.jpg')
      assert.equal(payload.seconds, '4')
      assert.equal(payload.mode, 'keyframe')
      return Response.json({ video_id: 'mock-test', status: 'running' })
    }
    assert.equal(u.pathname, '/agnesapi')
    assert.equal(u.searchParams.get('video_id'), 'mock-test')
    return Response.json({ status: 'completed', progress: 100, url: 'https://test.invalid/video.mp4' })
  }
  t.mock.method(globalThis, 'fetch', fake)
  const saved = { ...process.env }
  const variables = ['AGNES_BASE_URL', 'STUDIO_DRAMA_ALLOW_CLOUD', 'AGNES_API_KEY']
  t.after(() => {
    for (const k of variables)
      if (k in saved) process.env[k] = saved[k]
      else delete process.env[k]
  })
  process.env.AGNES_BASE_URL = 'https://test.invalid/v1'
  process.env.STUDIO_DRAMA_ALLOW_CLOUD = '0'
  process.env.AGNES_API_KEY = 'test-ag-only'
  await assert.rejects(renderVideo(opts), /未启用/)
  process.env.STUDIO_DRAMA_ALLOW_CLOUD = '1'
  process.env.AGNES_API_KEY = ''
  await assert.rejects(renderVideo(opts), /未配置/)
  assert.equal(calls.length, 0)
  process.env.AGNES_API_KEY = 'test-ag-only'
  const r = await renderVideo(opts)
  assert.equal(calls.length, 8)
  assert.equal(r.mode, 'agnes')
  assert.equal(r.seconds, 4)
  assert.equal((await probe(r.output))[0].nb_read_frames, '96')
})
test('自动分镜保留原文，按关键词选图，包含节奏预检，拒绝越界引用', async (t) => {
  const images = [
    { id: 'a', label: '鲜橙水花' },
    { id: 'b', label: '海岛晴空' },
    { id: 'c', label: '阳光果园' },
  ]
  const opts = { text: '夏日果园。海岛晴空。来杯鲜橙。', count: 3, images }
  const r = await storyboard(opts)
  assert.deepEqual(
    r.shots.map((s) => s.imageId),
    ['c', 'b', 'a']
  )
  assert.equal(r.shots.map((s) => s.caption).join(''), opts.text)
  assert.equal(r.shots[0].seconds, 4)
  assert.ok(r.preflight.length === 0)
  await assert.rejects(storyboard({ ...opts, text: '行'.repeat(145) }), /容量/)
  await assert.rejects(storyboard({ ...opts, images: [images[0], images[0]] }), /图片编号/)
  const fakePlan = {
    storyboards: [
      { scene: '图1', duration: 8 },
      { scene: '图1', duration: 5 },
      { scene: '图2', duration: 4 },
    ],
  }
  t.mock.method(globalThis, 'fetch', async (url) => {
    assert.equal(url, 'https://test.invalid/v1/chat/completions')
    return Response.json({ choices: [{ message: { content: JSON.stringify(fakePlan) } }] })
  })
  const variables = ['AGNES_BASE_URL', 'STUDIO_DRAMA_ALLOW_CLOUD', 'AGNES_API_KEY']
  const saved = Object.fromEntries(variables.map((k) => [k, process.env[k]]))
  t.after(() => {
    for (const k of variables)
      if (saved[k] !== undefined) process.env[k] = saved[k]
      else delete process.env[k]
  })
  process.env.AGNES_BASE_URL = 'https://test.invalid/v1'
  process.env.STUDIO_DRAMA_ALLOW_CLOUD = '1'
  process.env.AGNES_API_KEY = 'test-ag-only'
  opts.mode = 'agnes'
  const arr = await storyboard(opts)
  assert.deepEqual(
    arr.shots.map((s) => s.imageId),
    ['a', 'a', 'b']
  )
  assert.ok(arr.preflight.some((issue) => issue.text.includes('偏长')))
  fakePlan.storyboards[0].scene = '图7'
  await assert.rejects(storyboard(opts), /未知图片/)
})
