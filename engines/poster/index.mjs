// The worker reads credentials from its environment. It receives only the
// opted-in ARK settings; local inference never receives them.
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

const folder = import.meta.dirname
const python = join(folder, '.venv/bin/python')
const worker = join(folder, 'worker.py')
const env = process.env

export function status() {
  const local = [worker, python, join(folder, 'studio_poster/flow.py')].every(existsSync)
  const enabled = local && env.STUDIO_POSTER_CLOUD === '1' && Boolean(env.ARK_API_KEY?.trim())
  return { engine: 'studio-poster', local, analyze: enabled, copy: enabled, render: enabled }
}

function fault(code, message) {
  return Object.assign(new Error(message), { code })
}

async function inferWithDeadline(infer, request, signal) {
  signal.throwIfAborted()
  const gate = Promise.withResolvers()
  const stop = () => gate.reject(signal.reason)
  signal.addEventListener('abort', stop, { once: true })
  try {
    return await Promise.race([infer({ ...request, signal }), gate.promise])
  } finally {
    signal.removeEventListener('abort', stop)
  }
}

async function call(
  op,
  {
    product,
    platform,
    scene,
    ratio,
    category,
    title,
    subtitle,
    source,
    output,
    signal,
    infer,
    ocr,
    direction,
  } = {}
) {
  signal?.throwIfAborted()
  const ready = status()
  if (!ready.local) throw fault('POSTER_UNAVAILABLE', '请检查 engines/poster 的安装结果')
  if (infer != null && typeof infer !== 'function') throw fault('POSTER_INFERENCE', '本地模型接口无效')
  const local = ['analyze', 'copy'].includes(op) && typeof infer === 'function'
  const cloud = !local && ['analyze', 'copy', 'render'].includes(op)
  if (cloud && !ready[op]) throw fault('POSTER_NOT_CONFIGURED', '未启用商品海报云服务或未配置 ARK_API_KEY')
  const childEnv = { PATH: '/usr/bin:/bin', LANG: 'en_US.UTF-8' }
  if (cloud) {
    for (const k of [
      'ARK_API_KEY',
      'STUDIO_POSTER_CLOUD',
      'RECOGNITION_MODEL',
      'COPY_MODEL',
      'SYNTH_MODEL',
      'JIMENG_MODEL',
    ]) {
      if (env[k]) childEnv[k] = env[k]
    }
  }
  const input = JSON.stringify({
    op,
    direction,
    product,
    platform,
    scene,
    ratio,
    category,
    ocr,
    title,
    subtitle,
    source,
    output,
    local,
  })
  const deadline = AbortSignal.timeout(local ? 300000 : cloud ? 210000 : 15000)
  const stop = signal ? AbortSignal.any([signal, deadline]) : deadline
  const child = spawn(python, ['-I', '-B', '-X', 'utf8', worker], {
    cwd: folder,
    env: childEnv,
    stdio: ['pipe', 'pipe', 'ignore'],
  })
  const abort = () => child.kill('SIGKILL')
  stop.addEventListener('abort', abort, { once: true })
  const done = new Promise((ok) => {
    child.once('error', () => ok(-1))
    child.once('close', (code) => ok(code))
  })
  child.stdin.on('error', () => {})
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })
  try {
    child.stdin.write(input + '\n')
    let answer
    for await (const line of lines) {
      const packet = JSON.parse(line)
      if (!packet.infer) {
        answer = packet
        continue
      }
      if (!local) throw fault('POSTER_FORMAT', '未注册本地推理接口')
      const text = await inferWithDeadline(infer, packet.infer, stop)
      if (typeof text !== 'string' || !text.trim()) throw fault('POSTER_INFERENCE', '本地模型未返回可用文字')
      stop.throwIfAborted()
      child.stdin.write(JSON.stringify({ text }) + '\n')
    }
    const code = await done
    stop.throwIfAborted()
    if (code !== 0 || !answer) throw fault('POSTER_SERVICE', '商品海报进程调用失败，请检查模块安装')
    if (answer.error) throw fault(answer.error.code, answer.error.message)
    return answer.result
  } finally {
    lines.close()
    stop.removeEventListener('abort', abort)
    if (child.exitCode === null && !child.signalCode) abort()
    await done
  }
}

export const plan = (input) => call('plan', input)
export const copyGuide = (input) => call('guide', input)
export const analyze = (input) => call('analyze', input)
export const generateCopy = (input) => call('copy', input)
export const renderPoster = (input) => call('render', input)
