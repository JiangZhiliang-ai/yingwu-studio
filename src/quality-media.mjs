import sharp from 'sharp'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { join, dirname } from 'node:path'
import { executable } from '../media/ffmpeg.mjs'

const exec = promisify(execFile)
const round = (n) => Math.round(n * 1000) / 1000
const options = { limitInputPixels: 64e6 }
function recorder(issues, key, label) {
  return (code, severity, message, values = {}) =>
    issues.push({ key, label, code, severity, message, ...values })
}

// A separate island can be an accessory or a fragment of the original
// background. Report its location, never erase part of the source product.
function detachedRegions(rgba, box, side) {
  const seen = new Uint32Array(side * side)
  const parts = []
  const on = (i) => !seen[i] && rgba[4 * i + 3] >= 96
  for (let i = 0; i < seen.length; i++) {
    if (!on(i)) continue
    const stack = [i]
    const id = i + 1
    seen[i] = id
    let x0 = side,
      x1 = 0,
      y0 = side,
      y1 = 0,
      area = 0
    while (stack.length) {
      const n = stack.pop(),
        x = n % side,
        y = Math.floor(n / side)
      area++
      x0 = Math.min(x, x0)
      x1 = Math.max(x, x1)
      y0 = Math.min(y, y0)
      y1 = Math.max(y, y1)
      for (let r = Math.max(y - 1, 0); r <= Math.min(y + 1, side - 1); r++) {
        for (let c = Math.max(x - 1, 0); c <= Math.min(x + 1, side - 1); c++) {
          const next = r * side + c
          if (on(next)) {
            seen[next] = id
            stack.push(next)
          }
        }
      }
    }
    if (area >= 24) parts.push({ id, area, x0, y0, x1, y1 })
  }
  parts.sort((a, b) => b.area - a.area)
  if (parts.length < 2) return []
  const main = parts[0]
  // Measure the gap to the actual silhouette. A pump's overhang can put
  // a detached object inside the largest component's bounding rectangle.
  const detached = new Set(
    parts
      .slice(1)
      .filter((p) => p.area >= main.area * 0.001)
      .map((p) => p.id)
  )
  for (let n = 0; n < seen.length && detached.size; n++) {
    if (!detached.has(seen[n])) continue
    const x = n % side,
      y = Math.floor(n / side)
    for (let r = Math.max(0, y - 2); r <= Math.min(y + 2, side - 1); r++) {
      for (let c = Math.max(0, x - 2); c <= Math.min(x + 2, side - 1); c++) {
        if (seen[r * side + c] === main.id) detached.delete(seen[n])
      }
    }
  }
  return parts
    .filter((p) => detached.has(p.id))
    .map((p) => ({
      left: box.left + Math.round((p.x0 * box.width) / side),
      top: box.top + Math.round((p.y0 * box.height) / side),
      width: Math.ceil(((1 + p.x1 - p.x0) * box.width) / side),
      height: Math.ceil(((1 + p.y1 - p.y0) * box.height) / side),
    }))
}

// Relative shape and color checks are restricted to the recorded product
// rectangle. Comparing the complete image to the original would flag every
// intentional background or lighting change.
async function compareProduct(file, source, box, record) {
  const original = sharp(source, options).autoOrient()
  const meta = await original.metadata()
  if (meta.hasAlpha) original.trim({ threshold: 5, background: '#00000000' })
  const { data, info } = await original
    .ensureAlpha()
    .toColourspace('srgb')
    .png()
    .toBuffer({ resolveWithObject: true })
  const stretch = round(box.width / box.height / (info.width / info.height))
  if (Math.abs(1 - stretch) > 0.06)
    record('PRODUCT_STRETCH', 'warning', '主体宽高比与原图偏差超过 6%，请复核包装比例', { stretch })
  const ref = await sharp(data).resize(96, 96, { fit: 'fill' }).ensureAlpha().raw().toBuffer()
  const actual = await sharp(file, options)
    .extract(box)
    .resize(96, 96, { fit: 'fill' })
    .toColourspace('srgb')
    .ensureAlpha()
    .raw()
    .toBuffer()
  let pixels = 0,
    total = 0
  for (let i = 0; i < ref.length; i += 4) {
    if (ref[i + 3] < 245) continue
    pixels++
    for (let j = 0; j < 3; j++) total += Math.abs(actual[i + j] - ref[i + j])
  }
  const difference = pixels ? round(total / (pixels * 3 * 255)) : null
  if (pixels < 96) record('NO_PRODUCT_PIXELS', 'warning', '主体可比对的不透明区域过少，请检查抠图')
  else if (difference > 0.135)
    record('PRODUCT_PIXELS', 'warning', '主体与原始包装的颜色或图案差异较大，请检查标签和遮挡', {
      difference,
    })
  const regions = meta.hasAlpha
    ? detachedRegions(
        await sharp(data).resize(384, 384, { fit: 'fill' }).ensureAlpha().raw().toBuffer(),
        box,
        384
      )
    : []
  if (regions.length) {
    const r = regions[0]
    const x = (r.left + r.width * 0.5 - box.left) / box.width
    const y = (r.top + r.height * 0.5 - box.top) / box.height
    const horizontal = x < 0.4 ? '左' : x > 0.6 ? '右' : ''
    const location = horizontal + (y < 0.4 ? '上方' : y > 0.6 ? '下方' : horizontal ? '侧' : '附近')
    record(
      'ISOLATED_FOREGROUND',
      'warning',
      '抠图后主体' + location + '有分离的小块，请在商品素材中擦除残留，重新制图并更新用图',
      { regions }
    )
  }
  return { stretch, difference, pixels, regions }
}

export async function inspectImage(base, img, label, issues, signal) {
  const record = recorder(issues, img?.id, label)
  const meta = { id: img?.id, product: null, decoded: false }
  try {
    const file = join(base, img.file)
    const image = sharp(file, options)
    const { width, height } = await image.metadata()
    const stats = await image
      .resize(160, 160, { fit: 'inside' })
      .ensureAlpha()
      .png()
      .toBuffer()
      .then((b) => sharp(b).stats())
    signal?.throwIfAborted()
    Object.assign(meta, { decoded: true, width, height, sharpness: round(stats.sharpness) })
    if (img.width && img.height && (img.width !== width || img.height !== height))
      record('IMAGE_SIZE', 'error', '图片实际尺寸与制作记录不同，请重新生成')
    if (stats.channels.at(-1).max === 0) record('IMAGE_TRANSPARENT', 'error', '图片完全透明')
    else if (stats.channels.slice(0, 3).every((c) => c.stdev < 1))
      record('IMAGE_BLANK', 'warning', '画面近似纯色，请核对商品是否可见')
    if (Math.min(width, height) < 600) record('IMAGE_SMALL', 'warning', '图片短边不足 600 像素，请复核清晰度')
    const box = img.productBox
    for (const [index, t] of (img.textBoxes || []).entries()) {
      if (t.left < 0 || t.top < 0 || t.left + t.width > width || t.top + t.height > height)
        record('TEXT_CROP', 'error', '文字超出画面边界，请缩短标题或调整构图', { index })
      if (
        box &&
        t.left < box.left + box.width &&
        t.top < box.top + box.height &&
        t.left + t.width > box.left &&
        t.top + t.height > box.top
      )
        record('TEXT_OVER_PRODUCT', 'warning', '文字与商品所在区域重叠，请核对是否遮挡包装', { index })
    }
    if (box) {
      const { left, top, width: w, height: h } = box
      if (
        ![left, top, w, h].every(Number.isInteger) ||
        left < 0 ||
        top < 0 ||
        w <= 0 ||
        h <= 0 ||
        left + w > width ||
        top + h > height
      ) {
        record('PRODUCT_CROP', 'error', '商品主体记录超出画布，请检查是否裁切')
      } else {
        const source = img.automaticCut
          ? join(dirname(file), '自动提取主体.png')
          : img.source && join(base, img.source)
        if (source) {
          try {
            meta.product = await compareProduct(file, source, { left, top, width: w, height: h }, record)
          } catch {
            record('PRODUCT_UNAVAILABLE', 'error', '无法比对原始主体，请检查源文件和商品边缘')
          }
        }
      }
    }
  } catch {
    signal?.throwIfAborted()
    record('IMAGE_DECODE', 'error', '图片不存在或无法完整读取')
  }
  return meta
}

function intervals(log, prefix, duration) {
  const re = new RegExp(prefix + '_(start|end):\\s*(-?[0-9.]+)', 'g')
  const values = []
  let start
  for (const [, type, s] of log.matchAll(re)) {
    if (type === 'start') start = Math.max(0, Number(s))
    else if (start !== undefined) {
      values.push({ start: round(start), end: round(Number(s)) })
      start = undefined
    }
  }
  if (start !== undefined) values.push({ start: round(start), end: round(duration) })
  return values
}

async function examine(path, signal) {
  const opts = { signal, timeout: 120000, maxBuffer: 4 * 1024 * 1024, killSignal: 'SIGKILL' }
  const { stdout: json } = await exec(
    executable('ffprobe'),
    [
      '-v',
      'error',
      '-show_entries',
      'stream=codec_type,duration,width,height,nb_frames,avg_frame_rate:format=duration',
      '-of',
      'json',
      path,
    ],
    opts
  )
  const { streams, format } = JSON.parse(json)
  const video = streams.find((s) => s.codec_type === 'video')
  const audio = streams.find((s) => s.codec_type === 'audio')
  const duration = Number(video.duration ?? format.duration)
  const [a, b] = video.avg_frame_rate.split('/').map(Number)
  const fps = a / b
  if (!(duration > 0 && fps > 0 && Number.isFinite(fps))) throw new Error('成片时长或帧率无效')
  const { stdout, stderr } = await exec(
    executable(),
    [
      '-hide_banner',
      '-nostdin',
      '-xerror',
      '-nostats',
      '-loglevel',
      'info',
      '-threads',
      '2',
      '-i',
      path,
      '-map',
      '0:v:0',
      '-vf',
      'blackdetect=d=0.01:pic_th=0.98:pix_th=0.06,freezedetect=n=-60dB:d=1',
      ...(audio ? ['-map', '0:a:0', '-af', 'silencedetect=n=-48dB:d=0.8,volumedetect'] : []),
      '-progress',
      'pipe:1',
      '-f',
      'null',
      '-',
    ],
    opts
  )
  const frames = Number([...stdout.matchAll(/^frame=(\d+)/gm)].at(-1)?.[1])
  if (!frames) throw new Error('未读出视频帧')
  const volume = stderr.match(/max_volume:\s*(-?[\d.]+)\s*dB/)?.[1]
  return {
    decoded: true,
    frames,
    expectedFrames: Number(video.nb_frames) || Math.round(fps * duration),
    width: video.width,
    height: video.height,
    duration: round(duration),
    fps: round(fps),
    audio: !!audio,
    audioSeconds: audio?.duration ? round(Number(audio.duration)) : null,
    peakDb: volume === undefined ? null : Number(volume),
    black: intervals(stderr, 'black', duration),
    frozen: intervals(stderr, 'freeze', duration),
    silence: intervals(stderr, 'silence', duration),
  }
}

export async function inspectVideo(base, video, doc, issues, signal) {
  const record = recorder(issues, 'video', '成片')
  let result
  try {
    result = await examine(join(base, video.file), signal)
  } catch (e) {
    signal?.throwIfAborted()
    record('VIDEO_DECODE', 'error', '成片解码检查未完成，请核对文件、FFmpeg 及 FFprobe')
    return { decoded: false }
  }
  const { duration, frames, expectedFrames, fps, width, height, black, frozen, audio, peakDb, audioSeconds } =
    result
  if (video.width && video.height && (video.width !== width || video.height !== height))
    record('VIDEO_SIZE', 'error', '画幅与制作记录不一致')
  if (video.fps && Math.abs(fps - video.fps) > 0.1) record('VIDEO_FPS', 'warning', '实际帧率与制作记录不同')
  if (frames !== expectedFrames)
    record('VIDEO_FRAMES', 'error', '解码帧数与文件记录不一致', { frames, expectedFrames })
  if (video.seconds && Math.abs(video.seconds - duration) > 0.2)
    record('VIDEO_DURATION', 'error', '时长与制作记录不一致', { expected: video.seconds, actual: duration })
  const last = video.timeline?.at(-1)
  if (last && Math.abs(last.start + last.seconds - duration) > 0.2)
    record('TIMELINE_MISMATCH', 'warning', '成片与镜头时间线长度不同')
  if (audio !== video.hasAudio && typeof video.hasAudio === 'boolean')
    record('AUDIO_TRACK', 'error', audio ? '静音影片含有意外音轨' : '配音影片缺少音轨')
  if (audio && video.hasAudio && (peakDb === null || peakDb <= -85))
    record('AUDIO_EMPTY', 'error', '配音音轨没有可听信号')
  else if (audio && peakDb !== null && peakDb < -35)
    record('AUDIO_LOW', 'warning', '音轨峰值偏低，请复听口播')
  if (audioSeconds && Math.abs(audioSeconds - duration) > 0.25)
    record('AUDIO_DURATION', 'warning', '音轨与画面时长差异超过 0.25 秒')
  for (const entry of black.slice(0, 12)) {
    const severity = entry.end - entry.start >= duration * 0.95 ? 'error' : 'warning'
    record('BLACK_FRAME', severity, entry.start + ' 秒附近检测到近黑画面，请核对转场或缺帧', entry)
  }
  for (const entry of frozen.slice(0, 12))
    record('FROZEN_FRAME', 'warning', entry.start + ' 秒起画面长时间不动，请核对定格是否符合预期', entry)
  for (const [i, s] of doc.shots.entries()) {
    const start = video.timeline?.[i]?.start
    const seconds = video.timeline?.[i]?.seconds ?? s.seconds
    const key = 'shot.' + i,
      label = '镜头 ' + (i + 1)
    if (Array.from(s.caption.replace(/\s/g, '')).length > seconds * 7)
      record('CAPTION_DENSE', 'warning', '字幕每秒超过 7 字，建议分句或延长镜头', { key, label, start })
    if (
      audio &&
      video.hasAudio &&
      (s.narration ?? s.caption)?.trim() &&
      result.silence.some((x) => x.start <= start + 0.08 && x.end >= start + seconds - 0.08)
    ) {
      record('VOICE_GAP', 'warning', '有配音稿但本镜音轨接近静音，请回听', { key, label, start })
    }
  }
  return result
}
