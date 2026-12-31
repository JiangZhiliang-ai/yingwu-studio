import { spawn } from 'node:child_process'
import { randomInt } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { mkdtemp, rename, rm, stat } from 'node:fs/promises'
import { status as baseStatus } from '../scene/index.mjs'

const root = import.meta.dirname
const python = join(root, '../scene/.venv/bin/python')
const pin = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'))
const model = pin.id
const runtime = join(root, '.runtime')
export function status() {
  const base = baseStatus()
  const ready =
    base.ready &&
    pin.files.every(
      (x) => statSync(join(root, 'model', x.rfilename), { throwIfNoEntry: false })?.size === x.size
    )
  return {
    ready,
    model,
    revision: pin.sha,
    engine: 'PyTorch MPS',
    base: base.model,
    steps: 4,
    width: 384,
    height: 384,
    count: 12,
  }
}

function infer(job, signal) {
  signal?.throwIfAborted()
  return new Promise((resolve, reject) => {
    const child = spawn(python, ['-IBu', 'worker.py'], {
      cwd: root,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: {
        PATH: '/usr/bin:/bin:/usr/local/bin',
        HOME: runtime,
        LANG: 'en_US.UTF-8',
      },
    })
    let stdout = '',
      stderr = '',
      failure,
      timeout = false
    const cancel = () => child.kill('SIGKILL')
    const timer = setTimeout(() => {
      timeout = true
      cancel()
    }, 200000)
    signal?.addEventListener('abort', cancel, { once: true })
    child.on('error', (err) => {
      failure = err
    })
    child.stdin.on('error', (err) => {
      if (err.code !== 'EPIPE') failure = err
    })
    child.stdout.setEncoding('utf8').on('data', (s) => {
      stdout = (stdout + s).slice(-3000)
    })
    child.stderr.setEncoding('utf8').on('data', (s) => {
      stderr = (stderr + s).slice(-1600)
    })
    child.once('close', (code) => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', cancel)
      if (signal?.aborted) return reject(signal.reason)
      if (timeout) return reject(new Error('动态场景生成超时，请稍后重试'))
      if (failure) return reject(failure)
      if (code !== 0)
        return reject(new Error('动态场景生成失败 · ' + (stderr.trim().split('\n').at(-1) || '工作进程退出')))
      try {
        resolve(JSON.parse(stdout.trim().split('\n').at(-1)))
      } catch {
        reject(new Error('动态场景结果不可读'))
      }
    })
    child.stdin.end(JSON.stringify(job))
  })
}

export const motionScenes = ['beach', 'garden', 'orange', 'water', 'rock', 'shore', 'velvet', 'mist', 'stone']
let tail = Promise.resolve()
async function execute({ source, scene, seed = randomInt(0, 0x100000000), output, signal }) {
  signal?.throwIfAborted()
  if (!motionScenes.includes(scene)) throw new Error('该场景不支持动态背景')
  if (!Number.isSafeInteger(seed) || seed < 0 || seed > 0xffffffff) throw new Error('动态场景种子超出范围')
  if (!status().ready) throw new Error('请运行 engines/motion/setup.sh 准备本机动态模型')
  if (!output || existsSync(output)) throw new Error('请指定新的动态场景文件夹')
  const target = resolve(output)
  const tmp = await mkdtemp(join(dirname(target), '.motion-'))
  try {
    const result = await infer({ source: source ? resolve(source) : null, scene, seed, output: tmp }, signal)
    if (result.count !== 12 || result.width !== 384 || result.height !== 384)
      throw new Error('未取得完整动态场景')
    for (let i = 0; i < result.count; i++) {
      const frame = await stat(join(tmp, 'frame-' + String(i).padStart(3, '0') + '.png'))
      if (!frame.isFile() || frame.size === 0) throw new Error('未取得完整动态场景文件')
    }
    signal?.throwIfAborted()
    await rename(tmp, target)
    return { ...result, model, revision: pin.sha, scene }
  } finally {
    await rm(tmp, { recursive: true, force: true })
  }
}
export async function generateMotion(args) {
  args.signal?.throwIfAborted()
  const job = tail.then(() => execute(args))
  tail = job.catch(() => {})
  return job
}
