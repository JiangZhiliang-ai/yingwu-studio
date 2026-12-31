// OCR is deliberately bounded. Score every video frame at low resolution;
// read text on full-resolution stills, including inside a shot.
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { join, resolve } from 'node:path'
import { rename } from 'node:fs/promises'
import { executable } from '../media/ffmpeg.mjs'
import { cachedFiles } from './render-cache.mjs'

const exec = promisify(execFile)
const pixels = 128 * 96
// Large changes in a small region, e.g. the appearance of a price label,
// matter more than the many small differences from a smooth camera move.
export function framePlan(data, timeline, fps) {
  const frames = data.length / pixels
  if (!Number.isInteger(frames) || !frames || !Number.isFinite(fps) || fps <= 0)
    throw Error('无法解析视频抽检信息')
  const points = []
  for (const [shot, s] of timeline.entries()) {
    const first = Math.max(0, Math.round(s.start * fps))
    const end = Math.min(frames, Math.round((s.start + s.seconds) * fps))
    if (end - first < 3) continue
    const mid = Math.floor((first + end) / 2)
    const changes = []
    for (let n = first + 1; n < end - 1; n++) {
      let score = 0
      for (let j = n * pixels, k = j + pixels; j < k; j++) {
        const delta = Math.abs(data[j] - data[j - pixels])
        if (delta > 22) score += delta - 22
      }
      changes.push({ n, score })
    }
    const byScore = changes.sort((a, b) => b.score - a.score)
    const threshold = Math.max(360, byScore[Math.floor(byScore.length / 2)].score * 3.5)
    const chosen = [mid]
    for (const { n, score } of byScore) {
      if (chosen.length >= 3 || score < threshold) break
      if (chosen.some((index) => Math.abs(index - n) < 2)) continue
      chosen.push(n)
    }
    for (const n of chosen.sort((a, b) => a - b)) {
      const second = +(n / fps).toFixed(3)
      points.push({ n, shot, second, reason: n === mid ? '中段' : '变化帧' })
    }
  }
  return points
}

export async function sampleVideo({ base, video, hash, stage, signal }) {
  const input = resolve(base, video.file)
  const key = [
    'frame-review-v1',
    hash,
    video.timeline.map(({ start, seconds }) => [start, seconds]),
    video.fps,
  ]
  const options = {
    signal,
    killSignal: 'SIGKILL',
    timeout: 120000,
    maxBuffer: 64 * 1024 * 1024,
    encoding: 'buffer',
  }
  const args = [
    '-hide_banner',
    '-nostdin',
    '-loglevel',
    'error',
    '-xerror',
    '-threads',
    '2',
    '-i',
    input,
    '-an',
    '-sn',
    '-map',
    '0:v:0',
  ]
  const plan = await cachedFiles({ base, key, files: [], signal }, async () => {
    const { stdout } = await exec(
      executable(),
      [
        ...args,
        '-vf',
        'scale=128:96:flags=area,format=gray',
        '-fps_mode',
        'passthrough',
        '-f',
        'rawvideo',
        'pipe:1',
      ],
      options
    )
    return framePlan(stdout, video.timeline, video.fps)
  })
  const samples = plan.value.map(({ shot, n, second, reason }) => ({
    key: 'frame.' + shot + '.mid' + n,
    label: '镜头 ' + (shot + 1) + ' · ' + second + ' 秒 · ' + reason,
    second,
    reason,
    evidenceFile: '镜头' + (shot + 1) + '-抽检帧' + n + '.jpg',
  }))
  if (!samples.length) return []
  const files = samples.map((s) => join(stage, s.evidenceFile))
  await cachedFiles({ base, key: [...key, 'images', plan.value], files, signal }, async () => {
    const selection = plan.value.map((p) => 'eq(n\\,' + p.n + ')').join('+')
    await exec(
      executable(),
      [
        ...args,
        '-vf',
        'select=' + selection,
        '-fps_mode',
        'passthrough',
        '-q:v',
        '2',
        '-frames:v',
        String(files.length),
        'frame-%d.jpg',
      ],
      { ...options, cwd: stage }
    )
    for (const [i, path] of files.entries()) await rename(join(stage, 'frame-' + (i + 1) + '.jpg'), path)
    return true
  })
  return samples
}
