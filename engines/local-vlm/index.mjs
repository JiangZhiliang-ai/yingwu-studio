import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

const home = import.meta.dirname
const python = join(home, '.venv/bin/python')
export function status() {
  return {
    engine: 'MLX',
    model: '本机视觉模型',
    ready: existsSync(python) && existsSync(join(home, 'model/model.safetensors')),
  }
}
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
    HF_HOME: join(home, '.cache/huggingface'),
    HF_HUB_OFFLINE: '1',
    TRANSFORMERS_OFFLINE: '1',
    HF_HUB_DISABLE_TELEMETRY: '1',
    TOKENIZERS_PARALLELISM: 'false',
  }
  const child = spawn(python, ['-IB', 'worker.py'], { cwd: home, env, stdio: ['pipe', 'pipe', 'pipe'] })
  const item = { child }
  const lines = createInterface({ input: child.stdout })
  const failure = () => {
    if (active === item) active = null
    item.complete?.(new Error('本地视觉模型进程不可用，请核对 MLX 环境及模型权重。'))
  }
  child.stderr.resume()
  child.stdin.on('error', failure)
  child.once('error', failure)
  child.once('exit', failure)
  lines.on('line', (line) => {
    if (!line.startsWith('{')) return
    try {
      const obj = JSON.parse(line)
      if (obj.error) item.complete?.(new Error('本地模型推理失败 (' + obj.error + ')'))
      else if (obj.text) item.complete?.(null, obj.text)
    } catch {}
  })
  return item
}

async function send({ messages, max_tokens = 180, temperature = 0.2, signal }) {
  signal?.throwIfAborted()
  clearTimeout(idle)
  const worker = (active ??= start())
  const { child } = worker
  const handles = [child, child.stdin, child.stdout, child.stderr]
  handles.forEach((h) => h.ref())
  return new Promise((resolve, reject) => {
    const abort = () => {
      shutdown()
      worker.complete?.(signal?.reason || new Error('本地模型推理超时'))
    }
    const timer = setTimeout(abort, 120000)
    worker.complete = (err, value) => {
      worker.complete = null
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
      handles.forEach((h) => h.unref())
      if (active === worker) idle = setTimeout(shutdown, 60000).unref()
      if (err) reject(err)
      else resolve(value)
    }
    signal?.addEventListener('abort', abort, { once: true })
    child.stdin.write(JSON.stringify({ messages, max_tokens, temperature }) + '\n')
  })
}
export function infer(request) {
  const next = tail.then(() => send(request))
  tail = next.catch(() => {})
  return next
}
