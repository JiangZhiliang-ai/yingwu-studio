import sharp from 'sharp'
import { join } from 'node:path'
import { writeFile } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { run, executable } from './ffmpeg.mjs'
import { captionLayer } from './video.mjs'
import { check } from './common.mjs'

// Compare every decoded frame against the opaque part of the original overlay.
export async function verifyFrames(video, mask, count, signal, start, box) {
  const side = 128
  const range =
    start === undefined
      ? ''
      : 'trim=start_frame=' + start + ':end_frame=' + (start + count) + ',setpts=PTS-STARTPTS,'
  const { stdout } = await promisify(execFile)(
    executable(),
    [
      '-v',
      'error',
      '-xerror',
      '-i',
      video,
      '-vf',
      range + 'scale=128:128:flags=area',
      '-fps_mode',
      'passthrough',
      '-pix_fmt',
      'rgb24',
      '-frames:v',
      String(count + 1),
      '-f',
      'rawvideo',
      'pipe:1',
    ],
    { encoding: 'buffer', maxBuffer: 16e6, signal, timeout: 45000 }
  )
  const ref = await sharp(mask).ensureAlpha().resize(side, side, { fit: 'fill' }).raw().toBuffer()
  const size = side * side * 3
  check(stdout.length === count * size, '返回帧数与镜头不符')
  let worst = 0
  for (let i = 0; i < count; i++) {
    let sum = 0,
      n = 0,
      changed = 0
    for (let j = 0; j < side * side; j++) {
      const x = ((j % side) + 0.5) / side,
        y = (Math.floor(j / side) + 0.5) / side
      if (box && (x < box.x || y < box.y || x > box.right || y > box.bottom)) continue
      if (ref[4 * j + 3] < 250) continue
      let diff = 0
      for (let c = 0; c < 3; c++) diff += Math.abs(ref[4 * j + c] - stdout[i * size + j * 3 + c])
      if (diff > 150) changed++
      sum += diff
      n++
    }
    check(n >= 80 && changed / n < 0.05 && sum / (n * 3) < 18, '包装像素差异超限')
    worst = Math.max(worst, sum / (n * 3))
  }
  return { frames: count, meanMax: +worst.toFixed(2) }
}
export async function plateClip({ cloud, shot, item, video, temp, width, height, signal, onReference }) {
  check(shot.motion?.source && shot.motion.foreground, '此镜头没有独立空景和原商品图层')
  const meta = await sharp(shot.motion.foreground).metadata()
  check(Math.abs(meta.width / meta.height - width / height) < 0.015, '主图与成片画幅不同')
  const image = await sharp(shot.motion.source)
    .resize(meta.width, meta.height, { fit: 'cover' })
    .png()
    .toBuffer()
  check(item.seconds <= 8, '配音较长，将使用本机运镜')
  const raw = await cloud.clip(image, item.seconds, signal)
  const mask = join(temp, 'overlay.png'),
    sub = join(temp, 'sub.png'),
    src = join(temp, 'scene.mp4')
  const still = join(temp, 'still.png')
  if (raw) await writeFile(src, raw)
  else await writeFile(still, image)
  const reserved = await captionLayer(item.caption, width, height, sub)
  const available = shot.framed ? height : height - reserved
  const fit = await sharp(shot.motion.foreground)
    .resize(width, available, { fit: 'inside' })
    .png()
    .toBuffer({ resolveWithObject: true })
  const w = fit.info.width,
    h = fit.info.height,
    left = Math.floor((width - w) / 2),
    top = Math.floor((available - h) / 2)
  const product = shot.motion.productBox
  const box = product
    ? {
        x: (left + (w * product.left) / meta.width) / width,
        y: (top + (h * product.top) / meta.height) / height,
        right: (left + (w * (product.left + product.width)) / meta.width) / width,
        bottom: (top + (h * (product.top + product.height)) / meta.height) / height,
      }
    : undefined
  const overlay = await sharp({ create: { width, height, channels: 4, background: '#0000' } })
    .composite([{ input: fit.data, top, left }])
    .png()
    .toBuffer()
  await writeFile(mask, overlay)
  const count = item.seconds * 24
  // Keep the tabletop registered to the subject when making space for captions.
  const fitScene =
    h === height
      ? 'scale=' + width + ':' + height
      : 'scale=' +
        width +
        ':' +
        h +
        ',format=yuv444p,pad=' +
        width +
        ':' +
        height +
        ':0:' +
        top +
        ',fillborders=0:0:' +
        top +
        ':' +
        (height - h - top) +
        ':mode=smear'
  const graph =
    '[0:v]setpts=PTS-STARTPTS,fps=24,' +
    fitScene +
    ',setsar=1' +
    (raw ? '' : ",eq=brightness='0.022*sin(t*1.5)':eval=frame") +
    '[bg];[bg][1:v]overlay=0:0' +
    (reserved ? '[fg];[fg][2:v]overlay=0:H-h' : '') +
    ',format=yuv420p[out]'
  await run(
    [
      '-y',
      '-protocol_whitelist',
      'file,pipe',
      ...(raw ? ['-f', 'mov', '-i', src] : ['-loop', '1', '-i', still]),
      '-i',
      mask,
      ...(reserved ? ['-i', sub] : []),
      '-filter_complex',
      graph,
      '-map',
      '[out]',
      '-frames:v',
      String(count),
      '-an',
      '-c:v',
      'libx264',
      '-threads',
      '3',
      '-crf',
      '15',
      video,
    ],
    temp,
    signal
  )
  const stats = await verifyFrames(video, overlay, count, signal, undefined, box)
  onReference?.({ overlay, box })
  return stats
}
