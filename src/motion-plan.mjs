// Read-only preflight. A reference to the same saved picture shares a layer
// pair. A different angle or a different saved picture always gets its own mask.
import { sampleFiles } from './samples.mjs'
import { lstatSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { check, keyFor, stamp } from './domain.mjs'
import { status as motionStatus } from '../engines/motion/index.mjs'

function identity(file) {
  if (!file) return null
  const st = lstatSync(file, { throwIfNoEntry: false })
  return st?.isFile() && st.size ? [st.size, st.mtimeMs] : null
}
export const pairId = ({ source, foreground }) => {
  const a = identity(source),
    b = identity(foreground)
  return a && b ? stamp([a, b]) : null
}

function findLayers(d, base, image, key) {
  const dir = join(base, dirname(image.file))
  if (image.foreground && image.background && image.sceneInfo && image.style.scene !== 'white') {
    const pair = {
      source: join(dir, image.background),
      foreground: join(dir, image.foreground),
      seed: image.sceneInfo.seed,
      scene: image.style.scene,
    }
    if (pairId(pair)) return { pair, status: 'ready' }
  }
  for (const video of d.artifacts) {
    if (video.kind !== 'video' || video.mode !== 'motion') continue
    const entry = video.motionLayers?.find((l) => l.key === key && l.imageId === image.id)
    if (!entry) continue
    const folder = join(base, dirname(video.file))
    const pair = {
      source: join(folder, entry.source),
      foreground: join(folder, entry.foreground),
      scene: entry.scene,
      seed: entry.seed,
      prepared: entry.method,
    }
    if (pairId(pair) === entry.signature) return { pair, status: 'reuse' }
  }
  return { status: 'prepare' }
}

export function inspectMotion(d, base) {
  const groups = new Map()
  const shots = d.shots.map((shot, index) => {
    const id = shot.imageId
    const image = d.artifacts.find((a) => a.kind === 'image' && a.id === id)
    if (!groups.has(id)) {
      const path =
        image?.file &&
        (sampleFiles(image)?.image ||
          join(base, image.videoSource ? join(dirname(image.file), image.videoSource) : image.file))
      const stat = image?.file && identity(join(base, image.file)) && identity(path)
      const key = stamp([
        'motion-layers-v3',
        id,
        image?.file,
        image?.assetId,
        stat,
        image?.style,
        image?.productBox,
        image?.textBoxes,
      ])
      const result = stat ? findLayers(d, base, image, key) : { status: 'missing' }
      const scene =
        result.pair?.scene ||
        (image?.style?.scene && image.style.scene !== 'white' ? image.style.scene : 'beach')
      groups.set(id, {
        ...result,
        key,
        scene,
        seed: result.pair?.seed ?? image?.sceneInfo?.seed ?? d.sceneSeed ?? parseInt(key.slice(0, 8), 16),
        first: index,
        image,
        path,
      })
    }
    const g = groups.get(id)
    return {
      index,
      imageId: id,
      status: g.status,
      first: g.first,
      scene: g.scene,
      white: image?.style?.scene === 'white',
      seed: shot.seed ?? g.seed,
    }
  })
  const pending = [...groups.values()].filter((g) => g.status === 'prepare')
  const missing = shots.filter((s) => s.status === 'prepare').length
  const blocked = shots.filter((s) => s.status === 'missing').length
  const token = stamp([
    keyFor('video', d),
    ...Array.from(groups.values(), (g) => [g.key, g.status, g.scene, g.seed]),
  ])
  const generated = new Set(shots.filter((s) => s.status !== 'missing').map((s) => s.imageId + ':' + s.seed))
    .size
  const enabled = d.videoEngine || process.env.STUDIO_DRAMA_VIDEO
  const ready = enabled !== 'motion' || !shots.length || motionStatus().ready
  const plan = {
    token,
    shots,
    missing,
    blocked,
    ready,
    prepare: pending.length,
    unique: groups.size,
    seconds: d.shots.reduce((a, s) => a + s.seconds, 0),
    maxMotion: generated,
    costCny: 0,
  }
  return { groups, plan }
}

export function motionPlan(d, base) {
  return inspectMotion(d, base).plan
}

export function requireMotion(plan, token) {
  check(!plan.blocked, '分镜用图已移走，请恢复文件或更换用图', 'MISSING')
  check(plan.ready, '本机动态模型尚未就绪，请先安装或使用快速运镜', 'NOT_CONFIGURED')
  if (plan.missing)
    check(
      plan.token === token,
      '需要先确认补齐动态背景并保留商品前景，请在 AI 视频中核对分镜',
      'MOTION_CONFIRM'
    )
}
