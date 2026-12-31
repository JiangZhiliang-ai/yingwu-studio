import { defaultVoice } from './voice-default.mjs'
import { randomUUID } from 'node:crypto'
import { imageEngine, posterEngine } from './config.mjs'
import { check, current } from './domain.mjs'

const rates = [
  'ark.analyze',
  'ark.compose',
  'seedream.image',
  'grsai.image',
  'agnes.shot',
  'agnes.storyboard',
]
const rounded = (x) => Math.round(x * 1e6) / 1e6
const price = (x) => Number.isFinite(x) && x >= 0 && x <= 1e6
export const routes = {
  posterEngine: ['local', 'ark'],
  imageEngine: ['local', 'diffusion', 'seedream', 'grsai'],
  storyEngine: ['local', 'agnes'],
  videoEngine: ['local', 'motion', 'agnes'],
  voice: ['none', 'say'],
}
export function selections(d) {
  return {
    posterEngine: posterEngine(d),
    imageEngine: d.imageEngine || process.env.STUDIO_IMAGE_ENGINE || 'local',
    effectiveImageEngine: imageEngine(d),
    storyEngine: d.storyEngine || process.env.STUDIO_DRAMA_STORY || 'local',
    videoEngine: d.videoEngine || process.env.STUDIO_DRAMA_VIDEO || 'local',
    voice: d.voice || process.env.STUDIO_DRAMA_VOICE || 'none',
    voiceName: d.voiceName || process.env.STUDIO_DRAMA_VOICE_NAME || defaultVoice(),
  }
}
function permitted(provider) {
  const env = process.env
  if (provider === 'grsai') return env.STUDIO_GRID_CLOUD === '1' && !!env.GRSAI_API_KEY?.trim()
  if (provider === 'seedream' || provider === 'ark')
    return env.STUDIO_POSTER_CLOUD === '1' && !!env.ARK_API_KEY?.trim()
  if (provider === 'agnes') return env.STUDIO_DRAMA_ALLOW_CLOUD === '1' && !!env.AGNES_API_KEY?.trim()
  return true
}
// A rate is for a production operation, not a token quote from a provider.
// All prices are supplied explicitly and recorded when the operation starts.
export function quote(d, kind, tariffs = {}) {
  const s = selections(d)
  let model,
    rateKey = null,
    units = 1
  switch (kind) {
    case 'ocr':
      model = 'PP-OCRv5'
      break
    case 'cutout':
      model = '本机抠图模型'
      break
    case 'analyze':
    case 'compose': {
      const remote = s.posterEngine === 'ark' && (kind === 'analyze' || d.platform !== 'xiaohongshu')
      model = remote ? 'ark' : '本机视觉模型'
      if (remote) rateKey = 'ark.' + kind
      break
    }
    case 'image':
      model = s.effectiveImageEngine
      if (['grsai', 'seedream'].includes(model)) rateKey = model + '.image'
      break
    case 'video':
      model = s.videoEngine
      units = d.shots.length
      if (model === 'agnes') rateKey = 'agnes.shot'
      break
    case 'storyboard':
      model = s.storyEngine
      if (model === 'agnes') rateKey = 'agnes.storyboard'
      break
    case 'check':
      model = current(d, 'video')?.hasAudio
        ? '词库 + 文字识别 + 语音识别'
        : '词库 + 文字识别'
      break
    case 'export':
      model = 'files'
      break
    default:
      check(false, '未知模型任务')
  }
  const cloud = !!rateKey
  const unitCny = cloud ? (tariffs[rateKey] ?? null) : 0
  return {
    kind,
    model,
    cloud,
    enabled: permitted(model),
    rateKey,
    units,
    unitCny,
    estimateCny: unitCny === null ? null : rounded(unitCny * units),
    ...(kind === 'video' ? { voice: s.voice, voiceName: s.voiceName } : {}),
  }
}
// A readiness check uses local components and configuration only. It never
// sends a provider request or claims the provider account has a balance.
export function availability(e) {
  const poster = e.poster
  const grid = e.product
  const drama = e.video
  const video = drama.ffmpeg && drama.ffprobe
  const local = poster.local && grid.local && !!e.sharp.version
  return {
    posterEngine: {
      local: poster.local && poster.inference.ready,
      ark: poster.cloud.analyze && poster.cloud.copy,
    },
    imageEngine: {
      local,
      diffusion: local && grid.scene.ready && e.cutout.ready,
      grsai: local && grid.cloud,
      seedream: local && poster.cloud.render,
    },
    storyEngine: { local: true, agnes: drama.cloudAllowed && drama.agnesConfigured },
    videoEngine: {
      local: video,
      motion: video && drama.motion.ready,
      agnes: video && drama.cloudAllowed && drama.agnesConfigured,
    },
    voice: { none: true, say: drama.say },
  }
}
function aggregate(records) {
  const known = records.filter((r) => r.costCny !== null)
  const unknownCosts = records.length - known.length
  const knownCny = rounded(known.reduce((total, r) => total + r.costCny, 0))
  return {
    calls: records.length,
    cloudCalls: records.filter((r) => r.cloud).length,
    unknownCosts,
    knownCny,
    costCny: unknownCosts ? null : knownCny,
    estimated: known.filter((x) => x.basis === 'estimate').length,
    elapsedMs: records.reduce((total, r) => total + r.elapsedMs, 0),
    failed: records.filter((r) => r.status === 'failed').length,
    cacheHits: records.reduce((n, r) => n + (r.cacheHits || 0), 0),
  }
}

export class Meter {
  constructor(store) {
    this.store = store
    this.db = store.db
    this.db.exec(`CREATE TABLE IF NOT EXISTS usage_log(
      id TEXT PRIMARY KEY,pid TEXT REFERENCES projects(id),rev INTEGER,started INTEGER,
      status TEXT,elapsed INTEGER,details TEXT,actual REAL);
      CREATE INDEX IF NOT EXISTS usage_by_project ON usage_log(pid,started);
      UPDATE usage_log SET status='interrupted' WHERE status='running';`)
  }
  tariffs() {
    return JSON.parse(this.db.prepare("SELECT value FROM settings WHERE key='rates'").get()?.value ?? '{}')
  }
  setRates(patch) {
    check(patch && typeof patch === 'object' && !Array.isArray(patch), '价格配置格式错误')
    const next = this.tariffs()
    for (const [k, v] of Object.entries(patch)) {
      check(rates.includes(k) && (v === null || price(v)), '未知计价项或无效单价')
      if (v === null) delete next[k]
      else next[k] = rounded(v)
    }
    this.db.prepare("INSERT OR REPLACE INTO settings VALUES('rates',?)").run(JSON.stringify(next))
    return next
  }
  models(d) {
    const tariffs = this.tariffs()
    return {
      routes,
      selected: selections(d),
      rateKeys: rates,
      rates: tariffs,
      currency: 'CNY',
      estimates: ['ocr', 'cutout', 'analyze', 'compose', 'image', 'storyboard', 'video', 'check'].map((k) =>
        quote(d, k, tariffs)
      ),
    }
  }
  async track(row, kind, fn, id = randomUUID()) {
    const info = quote(row.doc, kind, this.tariffs())
    check(!row.doc.unreleased || (!info.cloud && !row.doc.assist?.[kind]),'未上市新品禁止云端处理')
    check(info.enabled, '服务未启用，请先核对模型配置或选择本机模式', 'NOT_CONFIGURED')
    const start = Date.now()
    this.db
      .prepare("INSERT INTO usage_log VALUES (?,?,?,?,'running',0,?,NULL)")
      .run(id, row.id, row.rev, start, JSON.stringify(info))
    let status = 'failed'
    try {
      const out = await fn()
      if (out?.cache) {
        info.cache = out.cache
        info.cacheHits = out.cache.hits ?? Object.values(out.cache).filter((x) => x === true).length
      }
      status = 'done'
      return out
    } catch (err) {
      if (err.name === 'AbortError') status = 'cancelled'
      throw err
    } finally {
      this.db
        .prepare('UPDATE usage_log SET status=?,elapsed=?,details=? WHERE id=?')
        .run(status, Math.max(0, Date.now() - start), JSON.stringify(info), id)
    }
  }
  settle(pid, id, amount) {
    check(price(amount), '需填写服务方实际扣费金额')
    const r = this.db
      .prepare(
        `UPDATE usage_log SET actual=? WHERE id=? AND pid=? AND status!='running'
      AND json_extract(details,'$.cloud')=1`
      )
      .run(rounded(amount), id, pid)
    check(r.changes === 1, '没有可核销的云端记录')
  }
  usage(pid) {
    const rows = this.db
      .prepare('SELECT * FROM usage_log WHERE (? IS NULL OR pid=?) ORDER BY started DESC,rowid DESC')
      .all(pid ?? null, pid ?? null)
    const records = rows.map(({ details, actual, elapsed, ...r }) => {
      const data = JSON.parse(details)
      const costCny = actual ?? (!data.cloud ? 0 : r.status === 'done' ? data.estimateCny : null)
      const basis = !data.cloud
        ? 'local'
        : actual !== null
          ? 'actual'
          : costCny === null
            ? 'unknown'
            : 'estimate'
      return { ...r, ...data, costCny, basis, elapsedMs: elapsed }
    })
    const byModel = Object.fromEntries(
      Object.entries(Object.groupBy(records, (r) => r.model)).map(([key, group]) => [key, aggregate(group)])
    )
    const byTask = Object.fromEntries(
      Object.entries(Object.groupBy(records, (r) => r.kind)).map(([key, group]) => [key, aggregate(group)])
    )
    return { currency: 'CNY', summary: aggregate(records), byModel, byTask, records }
  }
}
