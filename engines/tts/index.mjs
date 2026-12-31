import { spawn, execFile } from 'node:child_process'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { promisify } from 'node:util'
import { executable } from '../../media/ffmpeg.mjs'
import { ready, defaultVoice } from '../../src/voice-default.mjs'

const home = import.meta.dirname
const python = join(home, '.venv/bin/python')
const exec = promisify(execFile)
export const VERSION = 'studio-voice-v1'
export const VOICES = {
  Serena: {
    speaker: 'serena',
    instruct: '用温柔自然的语气，像和朋友聊天一样分享，语速适中，句子之间自然停顿，不要播音腔。',
  },
  Vivian: {
    speaker: 'vivian',
    instruct: '用轻快亲切的语气，像短视频里给闺蜜推荐东西，有起伏，不要夸张叫卖。',
  },
  Uncle_Fu: {
    speaker: 'uncle_fu',
    instruct: '用沉稳温和的语气讲解产品，不急不慢，像懂行的人在聊天。',
  },
}
export const isNatural = (name) => Object.hasOwn(VOICES, name)
export { ready, defaultVoice }

let tail = Promise.resolve(),
  active,
  idle
export function shutdown() {
  clearTimeout(idle)
  const item = active
  active = null
  if (item) {
    item.child.stdin.end()
    item.child.kill()
  }
}
process.once('exit', shutdown)
function start() {
  const env = {
    HOME: process.env.HOME,
    PATH: '/usr/bin:/bin',
    LANG: 'en_US.UTF-8',
    HF_HUB_OFFLINE: '1',
    TRANSFORMERS_OFFLINE: '1',
    HF_HUB_DISABLE_TELEMETRY: '1',
    TOKENIZERS_PARALLELISM: 'false',
  }
  const child = spawn(python, ['-IB', 'worker.py'], { cwd: home, env, stdio: ['pipe', 'pipe', 'pipe'] })
  const item = { child }
  const failure = () => {
    if (active === item) active = null
    item.complete?.(new Error('本机配音进程不可用，请核对 engines/tts 的环境和模型'))
  }
  child.stderr.resume()
  child.stdin.on('error', failure)
  child.once('error', failure)
  child.once('exit', failure)
  createInterface({ input: child.stdout }).on('line', (line) => {
    if (!line.startsWith('{')) return
    try {
      const reply = JSON.parse(line)
      if (reply.error) item.complete?.(new Error('本机配音生成失败，请重试或换一个音色'))
      else if (reply.seconds) item.complete?.(null)
    } catch {}
  })
  return item
}
async function send(request, signal) {
  signal?.throwIfAborted()
  clearTimeout(idle)
  const worker = (active ??= start())
  const { child } = worker
  const handles = [child, child.stdin, child.stdout, child.stderr]
  handles.forEach((h) => h.ref())
  return new Promise((resolve, reject) => {
    const abort = () => {
      shutdown()
      worker.complete?.(signal?.reason || new Error('本机配音超时'))
    }
    const timer = setTimeout(abort, 180000)
    worker.complete = (error) => {
      worker.complete = null
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
      handles.forEach((h) => h.unref())
      if (active === worker) idle = setTimeout(shutdown, 90000).unref()
      if (error) reject(error)
      else resolve()
    }
    signal?.addEventListener('abort', abort, { once: true })
    child.stdin.write(JSON.stringify(request) + '\n')
  })
}
// Writes a loudness-normalised AIFF to `path`.
export async function synthesize(name, text, path, signal) {
  const { speaker, instruct } = VOICES[name]
  const out = path + '.wav'
  const next = tail.then(() => send({ text, speaker, instruct, out }, signal))
  tail = next.catch(() => {})
  await next
  await exec(
    executable('ffmpeg'),
    ['-nostdin', '-v', 'error', '-y', '-i', out, '-af', 'loudnorm=I=-16:TP=-1.5', '-ar', '44100', path],
    { signal, timeout: 45000 }
  )
  await rm(out, { force: true })
}
