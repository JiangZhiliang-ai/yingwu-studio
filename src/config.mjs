import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { personal } from './library.mjs'
import { parseEnv } from 'node:util'

// Secrets belong to this installation, never to a document, a job, or a renderer.
// Isolated QA workspaces do not load the live configuration.
const root = resolve(import.meta.dirname, '..')
const config = join(root, '.local.env')
if (
  process.argv.includes('--team') ||
  process.env.NODE_TEST_CONTEXT ||
  process.env.STUDIO_OFFLINE === '1' ||
  (process.env.STUDIO_HOME && ![personal, join(root, 'data')].includes(resolve(process.env.STUDIO_HOME)))
) {
  for (const k of Object.keys(process.env))
    if (
      /^STUDIO_(DRAMA|GRID|POSTER|IMAGE)/.test(k) ||
      ['GRSAI_API_KEY', 'ARK_API_KEY', 'AGNES_API_KEY'].includes(k)
    )
      delete process.env[k]
  if (process.env.NODE_TEST_CONTEXT) process.env.STUDIO_IMAGE_ENGINE = 'local'
} else if (
  (!process.env.STUDIO_HOME || [personal, join(root, 'data')].includes(resolve(process.env.STUDIO_HOME))) &&
  existsSync(config)
) {
  const allowed = new Set([
    'STUDIO_IMAGE_ENGINE',
    'STUDIO_GRID_CLOUD',
    'GRSAI_API_KEY',
    'GRSAI_API_BASE',
    'GRSAI_MODEL',
    'STUDIO_POSTER_CLOUD',
    'ARK_API_KEY',
    'RECOGNITION_MODEL',
    'COPY_MODEL',
    'SYNTH_MODEL',
    'JIMENG_MODEL',
    'STUDIO_DRAMA_VIDEO',
    'STUDIO_DRAMA_STORY',
    'STUDIO_DRAMA_ALLOW_CLOUD',
    'AGNES_API_KEY',
    'STUDIO_DRAMA_VOICE',
    'STUDIO_DRAMA_VOICE_NAME',
  ])
  for (const [k, v] of Object.entries(parseEnv(readFileSync(config, 'utf8')))) {
    if (allowed.has(k)) process.env[k] ??= v
  }
}
export function imageEngine(d) {
  const requested = d.imageEngine || process.env.STUDIO_IMAGE_ENGINE || 'local'
  return requested === 'diffusion' && d.style.scene === 'white' ? 'local' : requested
}

export function posterEngine(d = {}) {
  return d.posterEngine || (process.env.STUDIO_POSTER_CLOUD === '1' ? 'ark' : 'local')
}
