import sharp from 'sharp'
import { place } from '../engines/product/index.mjs'
import { fileURLToPath } from 'node:url'
import { cleanEdge } from './edge.mjs'
import { centered, check, cleanText, encode, png, stage, typeset, wash } from './common.mjs'

const heights = { '1:1': 1080, '3:4': 1440, '9:16': 1920, '16:9': 1080 }
const palette = {
  orange: ['#672500', '#ffe6ac', 0.88],
  beach: ['#043455', '#d8f5ff', 0.88],
  garden: ['#fcffe4', '#15340b', 0.72],
  water: ['#1d4a50', '#eef8f6', 0.8],
  rock: ['#ffe9c8', '#0c0704', 0.78],
  shore: ['#0b4a63', '#e4f7fb', 0.82],
  velvet: ['#ffe3d6', '#2a0206', 0.74],
  mist: ['#3f4a2c', '#fbf6e6', 0.78],
  stone: ['#5b3a22', '#fbeadd', 0.8],
  white: ['#18283b', '#ffffff', 0],
}
// Distance of the support surface from the lower edge, and the widest product
// that still stands on it, both as fractions of the square backdrop.
const surfaces = {
  orange: [0.057, 0.87],
  beach: [0.134, 0.87],
  garden: [0.14, 0.87],
  white: [0.105, 0.87],
  water: [0.25, 0.6],
  rock: [0.225, 0.62],
  shore: [0.285, 0.58],
  velvet: [0.235, 0.56],
  mist: [0.21, 0.6],
  stone: [0.215, 0.6],
}

function background(scene, width, height) {
  if (scene === 'white') {
    return sharp({ create: { width, height, channels: 3, background: '#ffffff' } })
  }
  const path = fileURLToPath(new URL('./scenes/' + scene + '.jpg', import.meta.url))
  return sharp(path).resize(width, height, { fit: 'cover', position: 'south' })
}

function shadow(width, height, x, y, spread) {
  return Buffer.from(`<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
    <radialGradient id="shadow">
      <stop stop-color="#2c1509" stop-opacity=".61"/>
      <stop offset=".5" stop-color="#2c1509" stop-opacity=".32"/>
      <stop offset="1" stop-color="#2c1509" stop-opacity="0"/>
    </radialGradient>
    <ellipse cx="${x + spread * 0.1}" cy="${y + 2}" rx="${spread * 1.45}" ry="${spread * 0.18}" fill="url(#shadow)" opacity=".66"/>
    <ellipse cx="${x}" cy="${y - 3}" rx="${spread}" ry="${Math.max(7, spread * 0.069)}" fill="url(#shadow)"/>
  </svg>`)
}

function sideWash(width, height, shade, layout) {
  const [start, end] = layout === 'left' ? [1, 0] : [0, 1]
  return Buffer.from(`<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
    <linearGradient id="wash" x1="${start}" x2="${end}">
      <stop stop-color="${shade}" stop-opacity=".96"/>
      <stop offset=".33" stop-color="${shade}" stop-opacity=".83"/>
      <stop offset=".66" stop-color="${shade}" stop-opacity="0"/>
    </linearGradient><rect width="100%" height="100%" fill="url(#wash)"/></svg>`)
}

async function lettering(title, subtitle, color, width, height, layout) {
  const side = layout !== 'center'
  const w = side ? Math.round(width * 0.355) : Math.round(width * 0.8815)
  const x = layout === 'left' ? Math.round(width * 0.6) : Math.round(width * 0.045)

  const chars = Array.from(title).length
  // For a long Chinese headline, reserve two balanced lines rather than leaving
  // a single character on a second line. Pango still handles word boundaries.
  const perLine = chars > 15 ? Math.ceil(chars / 2) : Math.max(1, chars)
  const heading = await typeset(title, {
    color,
    bold: true,
    size: side
      ? Math.min(86, Math.floor(w / Math.min(6, perLine)))
      : Math.min(130, Math.floor((w - 27) / perLine)),
    width: w,
    height: Math.round(height * (side ? 0.32 : chars > 15 ? 0.18 : 0.115)),
  })
  const detail = await typeset(subtitle, {
    color,
    bold: false,
    size: side ? (width > height ? 42 : 32) : Array.from(subtitle).length > 40 ? 36 : 42,
    width: side ? w : w - 6,
    height: Math.round(height * (side ? 0.23 : 0.088)),
  })
  const layers = [],
    textBoxes = []
  const contentHeight =
    (heading?.info.height || 0) + (detail?.info.height || 0) + (heading && detail ? 25 : 0)
  let top = Math.round(side ? (height - contentHeight) * 0.44 : height * 0.063)
  function position(layer) {
    const placed = side
      ? { input: layer.data, left: x + Math.round((w - layer.info.width) / 2), top }
      : centered(layer, width, top)
    textBoxes.push({ left: placed.left, top, width: layer.info.width, height: layer.info.height })
    return placed
  }
  if (heading) {
    layers.push(position(heading))
    top += heading.info.height + 25
  }
  if (detail) {
    layers.push(position(detail))
    top += detail.info.height
  }
  return { layers, textBoxes, bottom: top }
}

export async function renderImage({
  source,
  output,
  scene = 'white',
  ratio = '1:1',
  title = '',
  subtitle = '',
  generatedScene,
  completeScene,
  safeBottom = 0,
  foreground,
  renderPlan,
  signal,
}) {
  check(Object.hasOwn(heights, ratio), '不支持的图片比例')
  check(Object.hasOwn(palette, scene), '不支持的场景')
  const width = ratio === '16:9' ? 1920 : 1080,
    height = heights[ratio]
  const [color, shade, alpha] = palette[scene]
  const layout = renderPlan?.layout || 'center'
  check(['left', 'center', 'right'].includes(layout), '不支持的构图位置')
  const side = layout !== 'center'
  const heading = cleanText(title, 20, '标题')
  const detail = cleanText(subtitle, 48, '副标题')
  return stage(output, [source], signal, async (folder, file) => {
    const { layers, textBoxes, bottom } = await lettering(heading, detail, color, width, height, layout)
    const hasText = layers.length > 0
    if (hasText && alpha) {
      const h = Math.min(height, bottom + Math.round(height * 0.17))
      layers.unshift({
        input: side ? sideWash(width, height, shade, layout) : wash(width, h, shade, alpha),
        left: 0,
        top: 0,
      })
    }
    signal?.throwIfAborted()
    if (completeScene) {
      await sharp(completeScene, png)
        .resize(width, height, { fit: 'cover' })
        .composite(layers)
        .png(encode)
        .toFile(file)
      return { width, height, ...(renderPlan ? { textBoxes, productBox: null } : {}) }
    }
    const top = hasText && !side ? bottom + Math.round(height * 0.039) : Math.round(height * 0.086)
    // Stock backdrops are square. With a south-anchored crop the support
    // surface stays the same distance from the lower edge in source space.
    const [inset, fit] = generatedScene ? [0.12, 0.87] : surfaces[scene]
    const naturalMargin = Math.round(
      (scene === 'white' || generatedScene ? height : Math.max(width, height)) * inset
    )
    const margin = Math.max(naturalMargin, Math.round(height * safeBottom))
    const floor = height - margin
    let product = sharp(source, png).autoOrient()
    if ((await product.metadata()).hasAlpha) {
      const { data, info } = await product
        .toColourspace('srgb')
        .ensureAlpha()
        .raw({ depth: 'uchar' })
        .toBuffer({ resolveWithObject: true })
      product = sharp(cleanEdge(data, info.width, info.height), {
        raw: { width: info.width, height: info.height, channels: 4 },
      }).trim({ threshold: 5, background: '#00000000' })
    }
    const cut = await product
      .resize({
        width: Math.round(width * (side ? Math.min(0.49, fit) : fit)),
        height: floor - top,
        fit: 'inside',
      })
      .png(encode)
      .toBuffer({ resolveWithObject: true })
    let contactX = cut.info.width / 2,
      contactWidth = cut.info.width,
      offset = 0
    if (cut.info.hasAlpha) {
      const alpha = await sharp(cut.data).extractChannel('alpha').raw().toBuffer()
      check(
        alpha.some((pixel) => pixel > 0),
        '商品图完全透明，请重新选择素材'
      )
      // A soft cutout fringe should not lift the actual footprint off the counter.
      const w = cut.info.width,
        h = cut.info.height
      let x0 = w,
        x1 = -1,
        base = -1
      for (let row = h - 1; row >= 0 && (base < 0 || row >= base - Math.min(h * 0.045, 36)); row--) {
        let first = w,
          last = -1,
          count = 0
        for (let x = 0; x < w; x++)
          if (alpha[row * w + x] >= 100) {
            first = Math.min(first, x)
            last = x
            count++
          }
        if (count < Math.max(2, w * 0.04)) continue
        if (base < 0) base = row
        x0 = Math.min(first, x0)
        x1 = Math.max(last, x1)
      }
      if (base >= 0) {
        offset = Math.min(h - base - 1, height - floor - 2)
        contactX = (x0 + x1 + 1) / 2
        contactWidth = Math.max(w * 0.33, x1 - x0 + 1)
      }
    }
    signal?.throwIfAborted()
    const y = floor - cut.info.height + offset
    const centerX = width * (side ? (layout === 'left' ? 0.29 : 0.71) : 0.5)
    const left = Math.floor(centerX - cut.info.width / 2)
    const productBox = { left, top: y, width: cut.info.width, height: cut.info.height }
    const shadows = []
    if (hasText && alpha) shadows.push(layers.shift())
    {
      shadows.push({
        input: shadow(width, height, left + contactX, floor, Math.min(width * 0.49, contactWidth * 0.66)),
        left: 0,
        top: 0,
      })
    }
    // Sharp prepares the print layout, the product engine places the
    // transparent subject, then Sharp overlays uncompressed type.
    const backdrop = generatedScene
      ? sharp(generatedScene, png).resize(width, height, { fit: 'cover' })
      : background(scene, width, height)
    if (!generatedScene && renderPlan && scene !== 'white')
      backdrop.modulate({ brightness: renderPlan.brightness })
    // Move the contact surface with the subject. Stretch only the floor below
    // it into the subtitle area, never the product, type or upper background.
    let surface = backdrop
    if (!generatedScene && scene !== 'white' && margin > naturalMargin) {
      const bg = await backdrop.png().toBuffer()
      const surfaceY = height - naturalMargin
      const below = await sharp(bg)
        .extract({ left: 0, top: surfaceY, width, height: naturalMargin })
        .resize(width, margin, { fit: 'fill' })
        .png()
        .toBuffer()
      const above = await sharp(bg)
        .extract({ left: 0, top: 0, width, height: surfaceY })
        .resize(width, floor, { fit: 'fill' })
        .png()
        .toBuffer()
      surface = sharp(
        await sharp(above)
          .extend({ bottom: margin })
          .composite([{ input: below, top: floor, left: 0 }])
          .png()
          .toBuffer()
      )
    }
    const negative = await surface.composite(shadows).png(encode).toBuffer()
    if (foreground) {
      // Preserve real product pixels, type and contact shadow independently of
      // the generated scene. Never ask the video model to redraw the label.
      await sharp({ create: { width, height, channels: 4, background: '#00000000' } })
        .composite([...shadows, { input: cut.data, left, top: y }, ...layers])
        .png(encode)
        .toFile(foreground)
    }
    const placed = await place({ folder, source: cut.data, background: negative, top: y, left, signal })
    await sharp(placed).composite(layers).png(encode).toFile(file)
    return { width, height, ...(renderPlan ? { textBoxes, productBox } : {}) }
  })
}
