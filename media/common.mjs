import { mkdir, mkdtemp, rename, rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import sharp from 'sharp'

export const encode = { compressionLevel: 2 }
export const png = { limitInputPixels: 40_000_000 }

export function check(value, message) {
  if (!value) throw new TypeError(message)
}

export function cleanText(value, max, label) {
  check(typeof value === 'string', label + '需要文字')
  check(Array.from(value).length <= max, label + '请控制在 ' + max + ' 字内')
  return value.replace(/[\x00-\x1f\x7f]/g, ' ').trim()
}

// Render text independently of SVG and ffmpeg expressions. Pango sees only escaped content.
export async function typeset(text, { color, bold, size, width, height }) {
  if (!text) return null
  const escaped = text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  const options = {
    text: '<span foreground="' + color + '">' + escaped + '</span>',
    font: 'PingFang SC ' + (bold ? 'Bold ' : '') + size,
    align: 'center', wrap: 'word-char', rgba: true, width, spacing: 2
  }
  const glyphs = await sharp({ text: options }).png(encode).toBuffer()
  return sharp(glyphs).resize({ width, height, fit: 'inside', withoutEnlargement: true })
    .png(encode).toBuffer({ resolveWithObject: true })
}

// Keep partial encodes out of the library. Every invocation owns a separate staging directory.
export async function stage(output, inputs, signal, write) {
  signal?.throwIfAborted()
  check(typeof output === 'string' && output.trim(), '需要导出路径')
  const target = resolve(output)
  for (const input of inputs) {
    check(typeof input === 'string' && input.trim(), '缺少商品图路径')
    check(resolve(input) !== target, '导出路径不能覆盖原图')
  }
  const parent = dirname(target)
  await mkdir(parent, { recursive: true })
  const tmp = await mkdtemp(join(parent, '.render-'))
  const file = join(tmp, 'finished')
  try {
    const info = await write(tmp, file)
    signal?.throwIfAborted()
    await rename(file, target)
    return { output: target, ...info }
  } finally {
    await rm(tmp, { recursive: true, force: true })
  }
}

export function centered(layer, width, top) {
  return { input: layer.data, left: Math.round((width - layer.info.width) / 2), top: Math.round(top) }
}

// Only generated dimensions and internal palette constants enter SVG.
export function wash(width, height, color, opacity, reverse = false) {
  const [from, to] = reverse ? [1, 0] : [0, 1]
  return Buffer.from(`<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
    <linearGradient id="g" x2="0" y1="${from}" y2="${to}">
      <stop stop-color="${color}" stop-opacity="${opacity}"/>
      <stop offset=".44" stop-color="${color}" stop-opacity="${opacity * .84}"/>
      <stop offset="1" stop-color="${color}" stop-opacity="0"/>
    </linearGradient><rect width="100%" height="100%" fill="url(#g)"/></svg>`)
}
