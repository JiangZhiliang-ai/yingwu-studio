import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { copyFile, mkdtemp, rm } from 'node:fs/promises'
import { join, resolve, dirname } from 'node:path'
import sharp from 'sharp'
const home = import.meta.dirname
const python = join(home, '.venv/bin/python')
export function status() {
  return {
    local: existsSync(python) && existsSync(join(home, 'worker.py')),
    cloud: process.env.STUDIO_GRID_CLOUD === '1' && !!process.env.GRSAI_API_KEY?.trim(),
  }
}
async function worker(directory, request, signal) {
  const env = { PATH: '/usr/bin:/bin', HOME: directory, LC_ALL: 'en_US.UTF-8', DEBUG: 'false' }
  const cloud = request.operation === 'cloud'
  if (cloud) {
    if (!status().cloud) throw new Error('云端九宫格未启用，需显式配置 GRSAI_API_KEY 和 STUDIO_GRID_CLOUD')
    Object.assign(env, {
      AI_API_KEY: process.env.GRSAI_API_KEY,
      AI_API_BASE: (process.env.GRSAI_API_BASE || 'https://grsai.dakka.com.cn').replace(/\/+$/, ''),
      AI_MODEL: process.env.GRSAI_MODEL || 'nano-banana-pro',
    })
  }
  return new Promise((done, fail) => {
    const proc = execFile(
      python,
      ['-I', '-B', join(home, 'worker.py')],
      { cwd: directory, env, signal, timeout: cloud ? 1500000 : 45000, maxBuffer: 1024 * 1024 },
      (err, out) => {
        if (signal?.aborted) return fail(signal.reason)
        if (err)
          return fail(
            new Error(
              cloud
                ? '九宫格或场景融合未完成，请核对模型服务、图片引用格式和云端任务记录后再操作。'
                : '商品图合成失败，请检查原图和项目内的 Python 环境。'
            )
          )
        try {
          done(JSON.parse(out))
        } catch {
          fail(new Error('无法读取商品图引擎结果'))
        }
      }
    )
    proc.stdin.on('error', () => {})
    proc.stdin.end(JSON.stringify(request))
  })
}
export async function place({ folder, source, background, top, left, signal }) {
  const input = join(folder, 'product.png'),
    canvas = join(folder, 'canvas.png')
  await Promise.all([sharp(source).png().toFile(input), sharp(background).png().toFile(canvas)])
  const data = await worker(
    folder,
    { operation: 'place', source: input, background: canvas, top, left },
    signal
  )
  return resolve(folder, data.result)
}
export async function grid({
  source,
  sources = [source],
  output,
  scenes = [],
  ratio = '1:1',
  prompt = '',
  cloud = false,
  signal,
  keepCells = false,
}) {
  if (!sources.length || sources.length > 9 || scenes.length > 9)
    throw new Error('请选择 1 至 9 张商品图，场景最多 9 张')
  const dir = await mkdtemp(join(dirname(output), '.grid-'))
  try {
    const data = await worker(
      dir,
      { source, sources, operation: cloud ? 'cloud' : 'grid', scenes, ratio, prompt },
      signal
    )
    const cells = []
    if (keepCells || cloud) {
      for (const [i, src] of data.cells.entries()) {
        const target = join(dirname(output), '视图-' + (i + 1) + '.png')
        await copyFile(resolve(dir, src), target)
        cells.push(target)
      }
    }
    signal?.throwIfAborted()
    await copyFile(resolve(dir, data.result), output)
    return { cells, output, provider: cloud ? 'GRSAI' : 'local' }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
