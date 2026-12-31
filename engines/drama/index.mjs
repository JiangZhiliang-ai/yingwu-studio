import { execFile, execFileSync } from 'node:child_process'
import { promisify } from 'node:util'
import { existsSync } from 'node:fs'
import { release } from 'node:os'
import { cachedFiles, contentId } from '../../src/render-cache.mjs'
import { mkdir, mkdtemp, rename, rm, writeFile, access } from 'node:fs/promises'
import { join, resolve, dirname, basename } from 'node:path'
import { ShotEncoder } from './ffmpeg.mjs'
import { shotSeconds } from './pacing.mjs'
import { executable } from '../../media/ffmpeg.mjs'
import { fps, quickCamera, renderVideo as localClip, sizes } from '../../media/video.mjs'
import { check, cleanText } from '../../media/common.mjs'
import * as tts from '../tts/index.mjs'
const exec = promisify(execFile)
const engine = 'studio-video'
const env = process.env

function config(opts = {}) {
  return {
    mode: opts.mode ?? (env.STUDIO_DRAMA_VIDEO || 'local'),
    voice: opts.voice ?? (env.STUDIO_DRAMA_VOICE || 'none'),
    voiceName: opts.voiceName ?? (env.STUDIO_DRAMA_VOICE_NAME || tts.defaultVoice()),
  }
}
function installed(name) {
  try {
    return !!executable(name)
  } catch {
    return false
  }
}
function availableVoice(name) {
  if (tts.isNatural(name)) return tts.ready()
  try {
    return execFileSync('/usr/bin/say', ['-v', '?'], { encoding: 'utf8', timeout: 10000 })
      .split('\n')
      .some((s) => s.startsWith(name + ' ') && /^\s+\w\w_/.test(s.slice(name.length)))
  } catch {
    return false
  }
}
export function status(options = {}) {
  const { mode, voice, voiceName } = config(options)
  return {
    engine,
    mode,
    voice,
    voiceName,
    ffmpeg: installed('ffmpeg'),
    ffprobe: installed('ffprobe'),
    say: existsSync('/usr/bin/say'),
    agnesConfigured: Boolean(env.AGNES_API_KEY?.trim()),
    cloudAllowed: env.STUDIO_DRAMA_ALLOW_CLOUD === '1',
  }
}

export function plan({ shots, ratio = '9:16', mode = 'local' }) {
  check(Object.hasOwn(sizes, ratio), '不支持的视频比例')
  check(Array.isArray(shots) && shots.length >= 1 && shots.length <= 9, '请选择 1 到 9 个镜头')
  const [width, height] = sizes[ratio]
  const captions = shots.map((s) => {
    check(Number.isInteger(s?.seconds) && s.seconds >= 2 && s.seconds <= 8, '每镜时长请设为 2 到 8 秒的整数')
    return cleanText(s.caption ?? '', 48, '字幕')
  })
  let elapsed = 0
  const timeline = shots.map((shot, i) => {
    const { seconds } = shot
    const { camera } = quickCamera(shot)
    const narration = cleanText(shot.narration ?? captions[i], 48, '配音稿')
    const start = elapsed
    elapsed += seconds
    return {
      number: i + 1,
      start,
      seconds,
      ...(mode === 'local' ? { camera } : {}),
      caption: captions[i],
      narration,
      voiceEstimate: shotSeconds(seconds, narration),
    }
  })
  return { engine, ratio, width, height, fps, seconds: elapsed, timeline }
}

async function speak(voiceName, caption, path, signal) {
  if (tts.isNatural(voiceName)) return tts.synthesize(voiceName, caption, path, signal)
  // File input keeps free-form text away from command line switches and process listings.
  await writeFile(path + '.txt', caption.replace(/\[\[/g, '［［'))
  await exec('/usr/bin/say', ['-v', voiceName, '-o', path, '-f', path + '.txt'], { signal, timeout: 45000 })
}
function manifestOf(meta) {
  return {
    engine: meta.engine,
    mode: meta.mode,
    voice: meta.voice,
    voiceName: meta.voiceName,
    cache: meta.cache,
    hasAudio: meta.hasAudio,
    ratio: meta.ratio,
    width: meta.width,
    height: meta.height,
    fps: meta.fps,
    seconds: meta.seconds,
    timeline: meta.timeline,
    frames: meta.frames,
  }
}

export async function renderVideo(opts) {
  const { output, shots, ratio = '9:16', signal, onProgress } = opts
  const { mode, voice, voiceName } = config(opts)
  check(['local', 'motion', 'agnes'].includes(mode), '视频模式仅支持 local、motion 或 agnes')
  check(['none', 'say'].includes(voice), '配音模式仅支持 none 或 say')
  const meta = plan({ shots, ratio, mode })
  const { width, height, fps, timeline } = meta
  const cache = { shots: [], hits: 0, misses: 0 }
  const force = new Set(opts.refresh?.shots || [])
  check(
    [...force].every((n) => Number.isInteger(n) && n >= 0 && n < shots.length),
    '要重做的镜头序号无效'
  )
  // An Agnes shot is conditioned on the previous frame. Only cache local work.
  const base = mode === 'agnes' || opts.plate ? null : opts.base
  const motionModel = mode === 'motion' ? (await import('../motion/index.mjs')).status() : null
  const hasAudio = voice === 'say'
  if (hasAudio) {
    check(availableVoice(voiceName), '本机未安装指定配音，请检查语音名称')
    check(
      timeline.some((s) => s.narration),
      '请至少填写一条配音稿或字幕'
    )
  }
  const svc = new ShotEncoder({ signal, mute: !hasAudio })
  check(typeof output === 'string' && output && !/[\n\r]/.test(output), '请指定正确的 MP4 输出路径')
  for (const s of shots) {
    check(typeof s.image === 'string' && s.image, '缺少分镜用图')
    check(resolve(output) !== resolve(s.image), '导出路径不能覆盖原图')
    await access(s.image)
  }
  const cloud = mode === 'agnes' ? (await import('./agnes.mjs')).setup({ signal, ratio }) : null
  const root = dirname(resolve(output))
  const side = opts.sidecar !== false
  let last = -1
  function progress(value) {
    if (value > last) {
      last = value
      onProgress?.(value)
    }
    signal?.throwIfAborted()
  }
  progress(0)
  await mkdir(root, { recursive: true })
  const temp = await mkdtemp(join(root, '.drama-'))
  const framesDir = join(temp, 'frames')
  let directory = join(root, 'studio-video')
  if (existsSync(directory)) directory += '-' + basename(temp).slice(7)
  const frames = [],
    segments = []
  let elapsed = 0
  try {
    await mkdir(framesDir)
    // Measure every line before scheduling images or requesting a moving background.
    const speech = []
    for (const [i, s] of timeline.entries()) {
      signal?.throwIfAborted()
      s.requestedSeconds = s.seconds
      if (!hasAudio || !s.narration) continue
      const narration = join(temp, i + '.aiff')
      const audioKey = tts.isNatural(voiceName)
        ? [tts.VERSION, voiceName, tts.VOICES[voiceName].instruct, s.narration]
        : ['mac-say-v1', release(), voiceName, s.narration]
      const audio = await cachedFiles(
        { base, signal, refresh: force.has(i), key: audioKey, files: [narration] },
        () => speak(voiceName, s.narration, narration, signal)
      )
      const { stdout } = await exec(
        executable('ffprobe'),
        ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', narration],
        { signal }
      )
      const duration = Number(stdout.trim())
      check(Number.isFinite(duration) && duration > 0, `镜头 ${i + 1} 配音时长读取失败，请重试`)
      const limit = cloud ? 8 : 20
      check(duration <= limit, `镜头 ${i + 1} 配音超过 ${limit} 秒，请缩短配音稿或拆成多个镜头`)
      s.audioSeconds = duration
      s.seconds = Math.max(s.seconds, Math.ceil(duration))
      speech[i] = { narration, audioKey, hit: audio.hit }
    }
    for (const [i, s] of timeline.entries()) {
      signal?.throwIfAborted()
      const video = join(temp, i + '.mp4'),
        out = join(temp, 'shot-' + i + '.mp4')
      const shotProgress = (f) => progress(Math.min(0.96, (0.96 * (i + f)) / shots.length))
      const shot = shots[i]
      const record = { index: i, segment: null, visual: null, motion: null, narration: null }
      cache.shots.push(record)
      const refresh = force.has(i)
      const shared = { base, signal, refresh }
      const seed = shot.seed ?? (motionModel ? shot.motion?.seed : undefined)
      if (seed != null) s.seed = seed
      let motionKey, visualSource
      if (motionModel) {
        check(shot.motion?.source && shot.motion?.foreground, '缺少分层场景素材')
        motionKey = [
          'motion-v1',
          motionModel,
          shot.motion.scene,
          seed,
          await contentId(shot.motion.source, signal),
        ]
        visualSource = [motionKey, await contentId(shot.motion.foreground, signal)]
        if (shot.motion.prepared) visualSource.push('aligned-plate-v2', shot.motion.prepared)
      } else if (base) visualSource = await contentId(shot.image, signal)
      const visualKey = [
        'clip-v2',
        mode,
        visualSource,
        Boolean(shot.framed),
        s.seconds,
        s.caption,
        width,
        height,
        fps,
        seed,
      ]
      // Preserve existing seed-only entries. An explicit camera switches to
      // the editor's fixed amplitude even when the seed chose this direction.
      if (mode === 'local' && shot.camera !== undefined && (seed != null || shot.camera !== 'push'))
        visualKey.push(shot.camera)
      const { narration, audioKey = null, hit = null } = speech[i] || {}
      record.narration = hit
      const segment = await cachedFiles(
        { ...shared, key: ['segment-v3', visualKey, audioKey], files: [out] },
        async () => {
          const visual = await cachedFiles({ ...shared, key: visualKey, files: [video] }, async () => {
            const onProgress = (p) => shotProgress(0.66 * p)
            if (opts.plate) {
              try {
                const { plateClip } = await import('../../media/plate.mjs')
                const stats = await plateClip({
                  cloud: opts.plate,
                  shot,
                  item: s,
                  video,
                  temp,
                  width,
                  height,
                  signal,
                  onReference: (ref) => {
                    if (opts.references) opts.references[i] = ref
                  },
                })
                record.packaging = stats
                return { mode: opts.plate.demo ? '演练' : '方舟空景', ...stats }
              } catch (e) {
                signal?.throwIfAborted()
                await rm(video, { force: true })
                record.fallback =
                  '第 ' +
                  (i + 1) +
                  ' 镜已改用本机运镜。' +
                  (e.code === 'BUDGET' || e.message === '主图与成片画幅不同'
                    ? e.message
                    : '空景或包装校验未通过')
              }
            }
            if (cloud) {
              await cloud.render({
                shot,
                item: s,
                svc,
                video,
                temp,
                width,
                height,
                previousFrame: i ? join(framesDir, frames.at(-1).last) : null,
                progress: onProgress,
              })
            } else if (motionModel) {
              const { renderMovingClip } = await import('../../media/video.mjs')
              return renderMovingClip({
                input: { ...shot.motion, seed },
                async motionCache(folder, generate) {
                  const files = Array.from({ length: motionModel.count }, (_, n) =>
                    join(folder, 'frame-' + String(n).padStart(3, '0') + '.png')
                  )
                  const frames = await cachedFiles({ ...shared, key: motionKey, files }, generate)
                  record.motion = frames.hit
                  return frames.value
                },
                caption: s.caption,
                seconds: s.seconds,
                width,
                height,
                temp,
                video,
                index: i,
                signal,
                progress: onProgress,
              })
            } else {
              await localClip({
                timed: true,
                shots: [
                  {
                    image: shot.image,
                    framed: shot.framed,
                    caption: s.caption,
                    seconds: s.seconds,
                    seed,
                    camera: shot.camera,
                  },
                ],
                output: video,
                ratio,
                signal,
                onProgress,
              })
            }
          })
          record.visual = visual.hit
          await svc.normalizeSegment({ video, narration, targetW: width, targetH: height, fps, out })
          return visual.value
        }
      ).catch((error) => {
        signal?.throwIfAborted()
        throw new Error('镜头 ' + (i + 1) + ' · ' + error.message, { cause: error })
      })
      if (segment.value) s.motion = segment.value
      record.segment = segment.hit
      if (segment.hit) cache.hits++
      else cache.misses++
      shotProgress(0.88)
      if (opts.plate) {
        const probe = await exec(
          executable('ffprobe'),
          [
            '-v',
            'error',
            '-select_streams',
            'v:0',
            '-show_entries',
            'stream=nb_frames',
            '-of',
            'csv=p=0',
            out,
          ],
          { signal, timeout: 30000 }
        )
        record.totalFrames = Number(probe.stdout.trim())
        check(Number.isInteger(record.totalFrames) && record.totalFrames > 0, '镜头帧数无法核实')
      }
      const info = await svc.probe(out)
      check(
        info.width === width && info.height === height && info.fps === fps && info.hasAudio === hasAudio,
        '分镜规格与目标成片不符'
      )
      const first = 'first-' + s.number + '.jpg',
        last = 'last-' + s.number + '.jpg'
      await svc.extractFirstFrame(out, join(framesDir, first))
      await svc.extractLastFrame(out, join(framesDir, last))
      frames.push({ number: s.number, first, last })
      s.start = Number(elapsed.toFixed(4))
      s.seconds = info.duration
      elapsed += info.duration
      segments.push(out)
      shotProgress(1)
    }
    const result = join(temp, 'finished.mp4')
    await svc.concatSegments(segments, result)
    const info = await svc.probe(result)
    check(
      info.width === width && info.height === height && info.hasAudio === hasAudio && info.fps === fps,
      '未得到预期规格的成片'
    )
    check(Math.abs(info.duration - elapsed) < 0.15, '成片时长与分镜不符')
    const data = {
      ...meta,
      mode,
      voice,
      voiceName: hasAudio ? voiceName : null,
      cache,
      hasAudio,
      frames,
      seconds: info.duration,
    }
    await writeFile(join(framesDir, 'timeline.json'), JSON.stringify(manifestOf(data), null, 2))
    progress(0.99)
    if (side) await rename(framesDir, directory)
    try {
      await rename(result, output)
    } catch (e) {
      if (side) await rm(directory, { recursive: true, force: true })
      throw e
    }
    onProgress?.(1)
    return { ...data, output, directory: side ? directory : null }
  } finally {
    await rm(temp, { force: true, recursive: true })
  }
}

export async function storyboard(options) {
  const { arrange } = await import('./storyboard.mjs')
  const result = await arrange(options)
  return { ...result, ...plan({ shots: result.shots, ratio: options.ratio }) }
}
