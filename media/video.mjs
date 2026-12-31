import { join } from 'node:path'
import { writeFile } from 'node:fs/promises'
import sharp from 'sharp'
import { centered, check, cleanText, encode, png, stage, typeset, wash } from './common.mjs'
import { run } from './ffmpeg.mjs'

export const sizes = { '9:16': [720, 1280], '1:1': [720, 720], '16:9': [1280, 720] }
export const fps = 24

// Keep the seed-driven zoom of existing projects until the editor explicitly
// chooses a camera. The preview uses this same cosine amplitude.
export function quickCamera({ camera, seed }) {
  if (seed != null) check(Number.isInteger(seed) && seed >= 0 && seed <= 0xffffffff, '镜头效果设置无效')
  if (camera !== undefined) check(['push', 'pull', 'pan'].includes(camera), '不支持的运镜方式')
  return {
    camera: camera ?? (seed % 2 ? 'pull' : 'push'),
    amount: camera === undefined && seed != null ? 0.017 + ((seed >>> 1) % 12) / 1000 : 0.022,
  }
}

export async function captionLayer(caption, width, height, dest) {
  if (!caption) return 0
  const layer = await typeset(caption, {
    color: '#ffffff',
    bold: true,
    size: width > height ? 38 : 36,
    width: Math.round(width * 0.889),
    height: Math.round(height * 0.17),
  })
  const baseline = Math.round(height * 0.065)
  const space = layer.info.height + baseline
  const depth = Math.round(space * 1.85)
  await sharp(wash(width, depth, '#0c1119', 0.86, true))
    .composite([centered(layer, width, depth - space)])
    .png(encode)
    .toFile(dest)
  return space
}

async function makeStill(image, width, height, reserved, dest, camera, framed) {
  if (framed) {
    await sharp(image, png).resize(width, height, { fit: 'cover' }).png(encode).toFile(dest)
    return
  }
  // Legacy flattened pictures have no editable layers. Keep the complete artwork.
  const subject = await sharp(image, png)
    .autoOrient()
    .resize({
      width: Math.round(width * (camera === 'pan' ? 0.907 : 0.953)),
      height: Math.round((height - reserved) * 0.933),
      fit: 'inside',
    })
    .png(encode)
    .toBuffer({ resolveWithObject: true })
  const { dominant } = await sharp(image, png).stats()
  await sharp({ create: { width, height, channels: 3, background: dominant } })
    .composite([centered(subject, width, (height - reserved - subject.info.height) / 2)])
    .png(encode)
    .toFile(dest)
}

async function clip(
  { image, framed, caption, seconds, camera, amount },
  index,
  tmp,
  width,
  height,
  signal,
  onFrame
) {
  const name = 'clip' + index + '.mp4'
  const reserve = await captionLayer(caption, width, height, join(tmp, 'caption.png'))
  signal?.throwIfAborted()
  await makeStill(image, width, height, reserve, join(tmp, 'source.png'), camera, framed)
  const frames = seconds * fps
  const phase = 'cos(PI*on/' + (frames - 1) + ')'
  const direction = camera === 'pull' ? '+' : '-'
  // Oversample the still before the crop to reduce integer rounding jitter in zoompan.
  const motion =
    camera === 'pan' ? '1.044' : (1 + amount).toFixed(3) + direction + amount.toFixed(3) + '*' + phase
  // A rightward crop moves the image from +2.2% to -2.2% in the viewport.
  const cropX = camera === 'pan' ? '(iw-iw/zoom)*(1-' + phase + ')/2' : '(iw-iw/zoom)/2'
  const graph =
    '[0:v]scale=iw*3:ih*3:flags=bicubic,format=yuv444p,' +
    "zoompan=z='" +
    motion +
    "':d=" +
    frames +
    ":x='" +
    cropX +
    "':y='(ih-ih/zoom)/2':s=" +
    width +
    'x' +
    height +
    ':fps=' +
    fps +
    ',setsar=1' +
    (caption ? '[picture];[picture][1:v]overlay=x=0:y=H-h' : '') +
    ',format=yuv420p[out]'
  await run(
    [
      '-i',
      'source.png',
      ...(caption ? ['-i', 'caption.png'] : []),
      '-filter_complex_threads',
      '2',
      '-filter_complex',
      graph,
      '-map',
      '[out]',
      '-an',
      '-frames:v',
      String(frames),
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '18',
      '-threads',
      '4',
      '-pix_fmt',
      'yuv420p',
      name,
    ],
    tmp,
    signal,
    onFrame
  )
  return name
}

export async function renderVideo({ shots, output, ratio = '9:16', signal, onProgress, timed = false }) {
  check(Object.hasOwn(sizes, ratio), '不支持的视频比例')
  check(Array.isArray(shots) && shots.length >= 1 && shots.length <= 9, '请选择 1 到 9 个镜头')
  const [width, height] = sizes[ratio]
  const list = shots.map((shot) => {
    check(
      Number.isInteger(shot?.seconds) && shot.seconds >= 2 && shot.seconds <= (timed ? 20 : 8),
      '每镜时长请设为 2 至 8 秒的整数'
    )
    return {
      image: shot.image,
      framed: shot.framed,
      ...quickCamera(shot),
      caption: cleanText(shot.caption ?? '', 48, '字幕'),
      seconds: shot.seconds,
    }
  })
  const seconds = list.reduce((total, shot) => total + shot.seconds, 0)
  const result = await stage(
    output,
    list.map((s) => s.image),
    signal,
    async (tmp, file) => {
      let frames = 0,
        last = -1
      const manifest = []
      function update(frame) {
        const value = Math.min(0.99, (0.99 * (frames + frame)) / (seconds * fps))
        if (value > last) {
          last = value
          onProgress?.(value)
        }
      }
      update(0)
      for (const [index, shot] of list.entries()) {
        signal?.throwIfAborted()
        const name = await clip(shot, index, tmp, width, height, signal, update)
        manifest.push('file ' + name)
        frames += shot.seconds * fps
        update(0)
      }
      await writeFile(join(tmp, 'list.txt'), manifest.join('\n') + '\n')
      await run(
        [
          '-f',
          'concat',
          '-safe',
          '1',
          '-i',
          'list.txt',
          '-map',
          '0:v',
          '-an',
          '-c',
          'copy',
          '-movflags',
          '+faststart',
          '-f',
          'mp4',
          file,
        ],
        tmp,
        signal
      )
      return { width, height, fps, seconds }
    }
  )
  onProgress?.(1)
  return result
}

// Keep a recovered tabletop at the same height as its original subject.
// Letterbox only the missing margins with a soft continuation of the set.
function marginMask(width, height, pad) {
  if (!Object.values(pad).some(Boolean)) return null
  const feather = Math.min(width, height) * 0.065
  const mask = Buffer.alloc(width * height)
  for (let y = 0; y < height; y++) {
    const dy = Math.min(pad.top ? y : height, pad.bottom ? height - 1 - y : height)
    for (let x = 0; x < width; x++) {
      const d = Math.min(dy, pad.left ? x : width, pad.right ? width - 1 - x : width)
      mask[y * width + x] = Math.round(255 * Math.min(1, d / feather))
    }
  }
  return mask
}
async function alignPlate(frame, method, width, height, pad, mask) {
  const fit = method === 'masked' ? 'fill' : 'cover'
  const pixels = await sharp(frame).resize(width, height, { fit }).removeAlpha().png(encode).toBuffer()
  if (!mask) return sharp(pixels)
  // For a legacy, inseparable foreground, let the empty scene fill the
  // viewport. Never repeat a blurred strip of the original photograph.
  const extended = await sharp(frame)
    .resize(width + pad.left + pad.right, height + pad.top + pad.bottom, { fit: 'cover' })
    .png(encode)
    .toBuffer()
  const center = await sharp(pixels)
    .joinChannel(mask, { raw: { width, height, channels: 1 } })
    .png(encode)
    .toBuffer()
  return sharp(extended).composite([{ input: center, left: pad.left, top: pad.top }])
}

// Generate the environment from the scene alone. Interpolate before compositing
// the original product and captions so the label never enters the motion model.
export async function renderMovingClip({
  input,
  motionCache,
  caption,
  seconds,
  width,
  height,
  temp,
  video,
  index,
  signal,
  progress,
}) {
  check(input?.source && input?.foreground, '缺少分层场景素材')
  const { generateMotion } = await import('../engines/motion/index.mjs')
  const { source, foreground, scene, seed } = input
  const folder = join(temp, 'motion-' + index)
  const generate = () => generateMotion({ source, scene, seed, output: folder, signal })
  const info = motionCache ? await motionCache(folder, generate) : await generate()
  progress(0.8)
  const reserve = await captionLayer(caption, width, height, join(folder, 'caption.png'))
  const safeHeight = input.framed ? height : height - reserve
  const fitted = await sharp(foreground, png)
    .resize({ width, height: safeHeight, fit: 'inside' })
    .png()
    .toBuffer({ resolveWithObject: true })
  const left = Math.floor((width - fitted.info.width) / 2)
  const top = Math.floor((safeHeight - fitted.info.height) / 2)
  const pad = {
    top,
    bottom: height - fitted.info.height - top,
    left,
    right: width - fitted.info.width - left,
  }
  const fade = input.prepared && marginMask(fitted.info.width, fitted.info.height, pad)
  let product = sharp(fitted.data).extend({ ...pad, extendWith: 'copy' })
  if (fade) {
    // Fade only outside the original picture, keeping type and edge pixels
    // intact without smearing them all the way to the edge of the movie.
    const pixels = await product.ensureAlpha().raw().toBuffer()
    const softness = Math.min(width, height) * 0.04
    const base = input.prepared === 'soft-light' ? 204 : 0
    for (let y = 0; y < height; y++) {
      const dy = Math.max(pad.top - y, y - height + pad.bottom + 1)
      for (let x = 0; x < width; x++) {
        const dist = Math.max(dy, pad.left - x, x - width + pad.right + 1)
        if (dist <= 0) continue
        const i = 4 * (y * width + x) + 3
        pixels[i] = Math.round(base + (pixels[i] - base) * Math.max(0, 1 - dist / softness))
      }
    }
    product = sharp(pixels, { raw: { width, height, channels: 4 } })
  }
  await product.png().toFile(join(folder, 'product.png'))
  // Retain the original set and palette through the shot. The motion adapter
  // tends to over-saturate and deform high contrast details near the end.
  const referenceOpacity = scene === 'orange' ? 0.57 : 0.67
  const reference = await sharp(source).resize(info.width, info.height).removeAlpha().png().toBuffer()
  const layer = await sharp(reference).ensureAlpha(referenceOpacity).png().toBuffer()
  for (let i = 0; i < info.count; i++) {
    signal?.throwIfAborted()
    const suffix = String(i).padStart(3, '0') + '.png'
    let graded = sharp(join(folder, 'frame-' + suffix))
      .modulate({ saturation: 0.82 })
      .blur(0.95)
      .composite([{ input: layer }])
    if (input.prepared)
      graded = await alignPlate(
        await graded.png(encode).toBuffer(),
        input.prepared,
        fitted.info.width,
        fitted.info.height,
        pad,
        fade
      )
    await graded.png(encode).toFile(join(folder, 'graded-' + suffix))
  }
  const frames = fps * seconds
  const rate = (info.count - 1) * fps + '/' + (frames - 1)
  const graph =
    '[0:v]format=yuv420p,framerate=fps=' +
    fps +
    ':interp_start=0:interp_end=255:flags=0,' +
    'tpad=stop_mode=clone:stop_duration=1,scale=' +
    width +
    ':' +
    height +
    ':force_original_aspect_ratio=increase:flags=lanczos,' +
    'crop=' +
    width +
    ':' +
    height +
    ',setsar=1[bg];[bg][1:v]overlay=0:0' +
    (caption ? '[product];[product][2:v]overlay=0:H-h' : '') +
    ',format=yuv420p[out]'
  await run(
    [
      '-framerate',
      rate,
      '-i',
      'graded-%03d.png',
      '-i',
      'product.png',
      ...(caption ? ['-i', 'caption.png'] : []),
      '-filter_complex_threads',
      '2',
      '-filter_complex',
      graph,
      '-map',
      '[out]',
      '-frames:v',
      String(frames),
      '-an',
      '-c:v',
      'libx264',
      '-threads',
      '4',
      '-pix_fmt',
      'yuv420p',
      '-crf',
      '17',
      '-r',
      String(fps),
      video,
    ],
    folder,
    signal,
    (n) => progress(0.8 + 0.2 * Math.min(1, n / frames))
  )
  return { ...info, referenceOpacity, interpolatedFrames: frames }
}
