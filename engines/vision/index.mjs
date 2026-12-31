// The two packages have incompatible NumPy requirements. Never load both into
// one interpreter. Reuse a process for repeated calls, and release it on idle.
import { spawn } from 'node:child_process'
import { randomUUID, createHash } from 'node:crypto'
import { access, link, readFile, rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'

const base = import.meta.dirname
const binaries = { ocr: '.venv', cutout: '.cutenv' }
const python = (op) => join(base, binaries[op], 'bin/python')
const names = { ocr: 'studio-ocr', cutout: 'studio-cutout' }

export async function status() {
  const list = (await readFile(join(base, 'models.sha256'), 'utf8')).trim().split('\n')
  async function check(op) {
    try {
      await access(python(op), 1)
      await access(join(base, 'worker.py'))
      for (const pkg of op === 'cutout'
        ? ['onnxruntime', 'numpy', 'PIL']
        : ['paddleocr', 'paddlex', 'paddle', 'numpy']) {
        await access(join(base, binaries[op], 'lib/python3.12/site-packages', pkg, '__init__.py'))
      }
      for (const line of list) {
        const [digest, name] = line.trim().split(/\s+/)
        if (name.endsWith('.onnx') !== (op === 'cutout')) continue
        const data = await readFile(join(base, name))
        if (createHash('sha256').update(data).digest('hex') !== digest) return false
      }
      return true
    } catch {
      return false
    }
  }
  return {
    ocr: {
      ready: await check('ocr'),
      engine: names.ocr,
      version: '3.8.0',
      model: 'PP-OCRv5_mobile_det + PP-OCRv5_mobile_rec',
    },
    cutout: { ready: await check('cutout'), engine: names.cutout, model: 'u2netp' },
  }
}

class LocalModel {
  constructor(op) {
    this.op = op
    this.tail = Promise.resolve()
  }
  disconnect() {
    const proc = this.proc
    if (!proc) return
    clearTimeout(this.idle)
    this.proc = null
    proc.stdin.end()
    proc.kill('SIGKILL')
  }
  connect() {
    const proc = spawn(python(this.op), ['-IBu', join(base, 'worker.py'), this.op], {
      cwd: base,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { PATH: '/usr/bin:/bin:/usr/local/bin', LANG: 'en_US.UTF-8', HOME: join(base, '.runtime') },
    })
    this.proc = proc
    const reject = (message) => {
      if (this.proc === proc) {
        this.disconnect()
        this.done?.(new Error(names[this.op] + ' · ' + message))
      }
    }
    // Drain native logs separately. No selected paths or recognized text is logged.
    proc.stderr.resume()
    proc.on('error', () => reject('找不到运行环境，请运行 engines/vision/setup.sh'))
    proc.stdin.on('error', () => reject('工作进程通信中断'))
    proc.on('close', () => reject('本地引擎已退出，请重试'))
    createInterface({ input: proc.stdout }).on('line', (line) => {
      if (this.proc !== proc || !this.done) return
      try {
        const packet = JSON.parse(line)
        if (packet.ok) this.done(null, packet.result)
        else this.done(new Error(names[this.op] + ' · ' + packet.error))
      } catch {
        reject('无法读取处理结果')
      }
    })
    return proc
  }
  schedule(params, signal) {
    const run = this.tail.then(() => this.send(params, signal))
    this.tail = run.catch(() => {})
    return run
  }
  send(params, signal) {
    signal?.throwIfAborted()
    clearTimeout(this.idle)
    const proc = this.proc || this.connect()
    const handles = [proc, proc.stdin, proc.stdout, proc.stderr]
    handles.forEach((x) => x.ref())
    return new Promise((resolve, reject) => {
      const stop = () => {
        this.disconnect()
        this.done?.(signal?.reason || new Error(names[this.op] + ' 本机处理超时'))
      }
      const timer = setTimeout(stop, 180_000)
      this.done = (error, value) => {
        this.done = null
        clearTimeout(timer)
        signal?.removeEventListener('abort', stop)
        handles.forEach((x) => x.unref())
        if (this.proc === proc) this.idle = setTimeout(() => this.disconnect(), 45_000).unref()
        if (error) reject(error)
        else resolve(value)
      }
      signal?.addEventListener('abort', stop, { once: true })
      proc.stdin.write(JSON.stringify(params) + '\n')
    })
  }
}

const reader = new LocalModel('ocr')
const remover = new LocalModel('cutout')
export async function recognize(input, signal) {
  return reader.schedule({ input: resolve(input) }, signal)
}
export async function cutout(input, output, signal) {
  const file = resolve(output)
  const stage = join(dirname(file), '.cut-' + randomUUID() + '.png')
  try {
    await remover.schedule({ input: resolve(input), output: stage }, signal)
    signal?.throwIfAborted()
    // Publish atomically without overwriting an existing product or its source.
    await link(stage, file)
  } finally {
    await rm(stage, { force: true })
  }
}
export function shutdown() {
  for (const model of [reader, remover]) {
    model.disconnect()
    model.done?.(new Error('视觉服务已关闭'))
  }
}
process.once('exit', shutdown)
