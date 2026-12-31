import { spawn } from 'node:child_process'
import { randomInt, randomUUID } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { link, rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'

const base = import.meta.dirname
const python = join(base, '.venv/bin/python')
const pin = JSON.parse(readFileSync(join(base, 'manifest.json'), 'utf8'))
const info = { engine: 'PyTorch MPS', model: pin.id, revision: pin.sha }
const scenes = {
  beach:
    'close up photo of empty horizontal light wooden tabletop foreground, soft focus blurred turquoise ocean beach and blue sky background, empty table top, sunny coastal, bright sunlight, bokeh, stock photo, shallow depth of field',
  garden:
    'close up photo of empty rustic wood tabletop foreground, blurred green citrus orchard in background, bright green foliage bokeh, empty flat table top, warm dappled sunlight, shallow depth of field, stock photo background',
  orange:
    'macro studio photo, frozen splashing water wave on orange background, orange gradient empty background, droplets of water suspended in air, fresh splashes along bottom edge, smooth wet floor, bright light, vivid glossy advertising stock photo',
  water:
    'close up photo of empty flat pale stone slab standing in shallow clear water, gentle ripples and caustics, soft morning side light, blurred aqua background, luxury skincare advertising backdrop',
  rock:
    'close up photo of empty flat black rock tabletop, single warm golden light beam from upper right, dark moody background, luxury skincare advertising backdrop',
  shore:
    'close up photo of empty white sand foreground, transparent turquoise sea behind, bright noon sunlight, sparkling bokeh, summer advertising backdrop',
  velvet:
    'close up photo of empty low round dark red velvet podium, flowing crimson satin drapery behind, dramatic side light, luxury cosmetics advertising backdrop',
  mist:
    'close up photo of empty stone ledge in a misty garden at dawn, white petals, soft backlight, blurred greenery, fragrance advertising backdrop',
  stone:
    'close up photo of empty warm beige travertine steps, slanted sunlight shadows, clean peach gradient wall, minimal cosmetics advertising backdrop',
}

export function status() {
  const ready =
    existsSync(python) &&
    pin.files.every(
      (file) => statSync(join(base, 'model', file.rfilename), { throwIfNoEntry: false })?.size === file.size
    )
  return { ...info, ready }
}

let worker,
  release,
  tail = Promise.resolve()
function disconnect(proc) {
  if (worker?.proc !== proc) return
  clearTimeout(release)
  worker = null
  proc.stdin.end()
  proc.kill('SIGKILL')
}
export function shutdown() {
  const pending = worker
  if (!pending) return
  disconnect(pending.proc)
  pending.done?.(new Error('本机场景生成已结束'))
}
process.once('exit', shutdown)

function start() {
  const proc = spawn(python, ['-IBu', 'worker.py'], {
    cwd: base,
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { PATH: '/usr/bin:/bin:/usr/local/bin', LANG: 'en_US.UTF-8', HOME: join(base, '.runtime') },
  })
  const task = { proc }
  const fail = () => {
    disconnect(proc)
    task.done?.(new Error('本机场景生成进程已退出，请检查本机 MPS 设备与模型依赖。'))
  }
  proc.stderr.resume()
  proc.once('error', fail)
  proc.once('close', fail)
  proc.stdin.on('error', fail)
  createInterface({ input: proc.stdout }).on('line', (line) => {
    if (!task.done) return
    try {
      const packet = JSON.parse(line)
      if (packet.ok) task.done(null, packet)
      else task.done(new Error('本机场景生成失败 · ' + packet.error))
    } catch {
      fail()
    }
  })
  return task
}
function run(job, signal) {
  signal?.throwIfAborted()
  clearTimeout(release)
  const task = (worker ??= start())
  const { proc } = task
  const handles = [proc, proc.stdout, proc.stdin, proc.stderr]
  handles.forEach((x) => x.ref())
  return new Promise((resolve, reject) => {
    const abort = () => {
      disconnect(proc)
      task.done?.(signal?.reason || new Error('本机场景生成超时，请重试'))
    }
    const timer = setTimeout(abort, 240000)
    task.done = (error, value) => {
      task.done = null
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
      handles.forEach((x) => x.unref())
      if (worker === task) release = setTimeout(shutdown, 35000).unref()
      if (error) reject(error)
      else resolve(value)
    }
    signal?.addEventListener('abort', abort, { once: true })
    proc.stdin.write(JSON.stringify(job) + '\n')
  })
}
export async function generateBackground({
  scene,
  prompt = '',
  seed = randomInt(0, 0x100000000),
  output,
  signal,
}) {
  signal?.throwIfAborted()
  if (!Object.hasOwn(scenes, scene)) throw new Error('不支持的场景')
  if (typeof prompt !== 'string' || !Number.isInteger(seed) || seed < 0 || seed > 0xffffffff)
    throw new Error('场景描述或种子无效')
  if (!status().ready) throw new Error('请先运行 engines/scene/setup.sh 安装本机场景模型')
  const dest = resolve(output)
  const temporary = join(dirname(dest), '.scene-' + randomUUID() + '.png')
  const extra = prompt.trim().split(/\s+/).filter(Boolean).slice(0, 16).join(' ')
  const text = [scenes[scene], extra].filter(Boolean).join(', ')
  try {
    const queued = tail.then(() => run({ prompt: text, output: temporary, seed }, signal))
    tail = queued.catch(() => {})
    const { width, height } = await queued
    signal?.throwIfAborted()
    await link(temporary, dest)
    return { ...info, scene, seed, prompt: text, width, height }
  } finally {
    await rm(temporary, { force: true })
  }
}
