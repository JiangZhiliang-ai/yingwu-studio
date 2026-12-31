// Derive companion layers from the saved, flattened picture, never from the
// currently selected asset. Only the background enters the motion adapter.
import sharp from 'sharp'
import { mkdir, rm } from 'node:fs/promises'
import { dirname, join, basename } from 'node:path'
import { existsSync } from 'node:fs'
import { cutout } from '../engines/vision/index.mjs'
import { cachedFiles, contentId } from './render-cache.mjs'
import { inspectMotion, pairId, requireMotion } from './motion-plan.mjs'
import { check } from './domain.mjs'

const edge = 256
const raw = { width: edge, height: edge, channels: 1 }
const plate = (scene) => join(import.meta.dirname, '../media/scenes', scene + '.jpg')

function hold(mask, box, width, height) {
  const l = Math.max(0, Math.floor((edge * box.left) / width))
  const t = Math.max(0, Math.floor((edge * box.top) / height))
  const r = Math.min(edge, Math.ceil((edge * (box.left + box.width)) / width))
  const b = Math.min(edge, Math.ceil((edge * (box.top + box.height)) / height))
  for (let y = t; y < b; y++) mask.fill(255, y * edge + l, y * edge + r)
}

async function protect(g, width, height, file, signal) {
  const { image, path } = g
  let mask = Buffer.alloc(edge * edge)
  if (image.productBox) {
    // Protect all original pixels, including a semi-transparent package,
    // reflections and labels. Feather only the area outside these bounds.
    hold(mask, image.productBox, width, height)
  } else {
    try {
      await cutout(path, file, signal)
      const alpha = await sharp(file)
        .resize(edge, edge, { fit: 'fill' })
        .extractChannel('alpha')
        .raw()
        .toBuffer()
      // Keep interior holes (logos, reflective metal) out of the motion model.
      for (let y = 0; y < edge; y++) {
        const row = alpha.subarray(y * edge, (y + 1) * edge)
        const left = row.findIndex((v) => v > 16)
        if (left >= 0) mask.fill(255, y * edge + left, y * edge + row.findLastIndex((v) => v > 16) + 1)
      }
    } finally {
      await rm(file, { force: true })
    }
    const pixels = mask.reduce((n, p) => n + (p > 0), 0)
    check(
      pixels > edge * edge * 0.002 && pixels < edge * edge * 0.96,
      '无法可靠分离主体，请用透明主体重新制作商品图'
    )
  }
  for (const box of image.textBoxes || []) hold(mask, box, width, height)
  if (!image.textBoxes?.length && (image.style.title || image.style.subtitle)) {
    // Older posters place type across the top and have no stored text bounds.
    hold(mask, { left: 0, top: 0, width, height: height * 0.4 }, width, height)
  }
  // A safety border leaves type and the edge of the package fully opaque.
  const padded = Buffer.alloc(mask.length)
  for (let y = 0; y < edge; y++) {
    const row = mask.subarray(y * edge, (y + 1) * edge)
    const l = row.indexOf(255),
      r = row.lastIndexOf(255)
    if (l < 0) continue
    for (let x = l; x <= r; x++) {
      if (!row[x]) continue
      for (let j = Math.max(0, y - 5); j <= Math.min(edge - 1, y + 5); j++)
        padded.fill(255, j * edge + Math.max(0, x - 5), j * edge + Math.min(edge, x + 6))
    }
  }
  check(padded.includes(0), '背景面积不足，请更换镜头用图')
  return padded
}

// A flattened provider/legacy poster may have neither an original nor a clean
// backdrop. Grow neighbouring colours into the masked area at low resolution.
// The original static layer will cover it again after the model finishes.
async function cleanBackground(path, mask) {
  const pixels = await sharp(path)
    .resize(edge, edge, { fit: 'fill' })
    .removeAlpha()
    .toColourspace('srgb')
    .raw()
    .toBuffer()
  const visited = Buffer.from(mask)
  const queue = new Int32Array(mask.length)
  let count = 0
  for (let i = 0; i < visited.length; i++) if (!visited[i]) queue[count++] = i
  for (let i = 0; i < count; i++) {
    const p = queue[i]
    for (const n of [p - edge, p + edge, p % edge ? p - 1 : -1, p % edge === edge - 1 ? -1 : p + 1]) {
      if (!visited[n]) continue
      visited[n] = 0
      pixels.copy(pixels, 3 * n, 3 * p, 3 * p + 3)
      queue[count++] = n
    }
  }
  return sharp(pixels, { raw: { ...raw, channels: 3 } }).blur(1.5)
}

async function separate(g, pair, signal) {
  const { path, image, scene } = g
  const { width, height } = await sharp(path).metadata()
  const mask = await protect(g, width, height, join(dirname(pair.source), 'subject.png'), signal)
  signal?.throwIfAborted()
  const soft = await sharp(mask, { raw })
    .blur(image.style.scene === 'white' ? 18 : 10)
    .greyscale()
    .raw()
    .toBuffer()
  for (let p = 0; p < soft.length; p++) soft[p] = Math.max(mask[p], Math.min(255, Math.round(soft[p] * 2.6)))
  const alpha = await sharp(soft, { raw }).resize(width, height, { fit: 'fill' }).greyscale().raw().toBuffer()
  // White contains no moving features. Keep 80% of the original white plate
  // over a real empty coastal set, leaving the product and type fully opaque.
  if (image.style.scene === 'white') {
    for (let p = 0; p < alpha.length; p++) alpha[p] = 204 + Math.round(alpha[p] / 5)
  }
  const rgb = await sharp(path).removeAlpha().toColourspace('srgb').png().toBuffer()
  await sharp(rgb)
    .joinChannel(alpha, { raw: { width, height, channels: 1 } })
    .png()
    .toFile(pair.foreground)
  const original = image.background && join(dirname(path), image.background)
  let bg, method
  if (original && existsSync(original)) {
    method = 'original'
    bg = sharp(original)
  } else if (image.style.scene === 'white') {
    method = 'soft-light'
    bg = sharp(plate('beach'))
  } else if (image.sample || image.engine === 'local') {
    method = 'preset'
    bg = sharp(plate(scene)).modulate({ brightness: image.renderPlan?.brightness || 1 })
  } else {
    method = 'masked'
    bg = await cleanBackground(path, mask)
  }
  await bg.resize(512, 512, { fit: 'cover' }).removeAlpha().png().toFile(pair.source)
  return { method }
}

export async function prepareMotion({ doc, base, stage, shots, signal, progress, refresh = {} }) {
  const { groups, plan } = inspectMotion(doc, base)
  requireMotion(plan, refresh.prepareMotion)
  const layers = []
  const cache = { prepared: 0, restored: 0, ready: 0, reused: 0, duplicates: shots.length - groups.size }
  for (const g of groups.values()) {
    signal?.throwIfAborted()
    if (g.pair) {
      cache[g.status === 'reuse' ? 'reused' : 'ready']++
      continue
    }
    const folder = 'layers-' + (g.first + 1)
    const target = join(stage, folder)
    await mkdir(target)
    const pair = {
      source: join(target, '背景.png'),
      foreground: join(target, '前景.png'),
      scene: g.scene,
      seed: g.seed,
    }
    try {
      const id = await contentId(g.path, signal)
      const result = await cachedFiles(
        {
          base,
          key: ['separate-v3', g.key, id],
          files: [pair.source, pair.foreground],
          signal,
        },
        () => separate(g, pair, signal)
      )
      cache[result.hit ? 'restored' : 'prepared']++
      layers.push({
        imageId: g.image.id,
        key: g.key,
        source: join(folder, basename(pair.source)),
        foreground: join(folder, basename(pair.foreground)),
        scene: g.scene,
        seed: g.seed,
        signature: pairId(pair),
        method: result.value.method,
      })
      g.pair = { ...pair, prepared: result.value.method }
    } catch (error) {
      signal?.throwIfAborted()
      throw Error('镜头 ' + (g.first + 1) + ' · 补齐分层失败 · ' + error.message, { cause: error })
    }
    progress?.(layers.length / plan.prepare)
  }
  return {
    layers,
    cache,
    shots: shots.map((s) => ({ ...s, motion: groups.get(s.imageId).pair })),
  }
}
