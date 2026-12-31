import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { executable } from '../../media/ffmpeg.mjs'
const home = import.meta.dirname
const python = join(home, '.venv/bin/python')
export const status = () => ({
  engine: 'studio-words',
  model: 'faster-whisper-small',
  ready: existsSync(python) && existsSync(join(home, 'model/model.bin')),
})
export async function scanAudio(input, { platform, customWords }, signal) {
  if (!status().ready) throw new Error('未找到本机 Whisper 模型或音频检测环境')
  const env = {
    PATH: dirname(executable()) + ':/usr/bin:/bin',
    LANG: 'en_US.UTF-8',
    HF_HUB_OFFLINE: '1',
    HF_HOME: join(home, '.cache/hf'),
    OMP_NUM_THREADS: '4',
  }
  return new Promise((done, fail) => {
    const task = execFile(
      python,
      ['-IB', 'scan.py'],
      { cwd: home, env, signal, timeout: 240000, maxBuffer: 1024 * 1024 },
      (error, stdout) => {
        if (error)
          return fail(signal?.reason || new Error('未能完成本地口播检查，请核对音轨、Whisper 环境和磁盘空间'))
        try {
          done({ ...JSON.parse(stdout), model: 'faster-whisper-small' })
        } catch {
          fail(new Error('无法读取口播识别结果'))
        }
      }
    )
    task.stdin.on('error', () => {})
    task.stdin.end(JSON.stringify({ input, platform, customWords }))
  })
}
