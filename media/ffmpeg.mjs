import { spawn } from 'node:child_process'
import { constants, accessSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'

export function executable(name = 'ffmpeg') {
  const override = process.env[name.toUpperCase() + '_PATH']
  const dirs = [join(homedir(), '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin',
    ...(process.env.PATH || '').split(delimiter).filter(Boolean)]
  const candidates = override ? [resolve(override)] : dirs.map(d => join(d, name))
  for (const path of candidates) {
    try {
      accessSync(path, constants.X_OK)
      return path
    } catch {}
  }
  throw new Error('找不到 ' + name + '，请设置 ' + name.toUpperCase() + '_PATH')
}

// Never send file names or caption text through a shell. Wait for the process to exit
// before cleaning its files, including when a signal has already been received.
export async function run(args, cwd, signal, onFrame) {
  signal?.throwIfAborted()
  const cmd = executable()
  await new Promise((done, reject) => {
    let stderr = '', rest = '', failed
    const proc = spawn(cmd, ['-hide_banner', '-nostdin', '-loglevel', 'error',
      '-nostats', '-stats_period', '0.12', '-progress', 'pipe:1', ...args],
    { cwd, stdio: ['ignore', 'pipe', 'pipe'] })
    const stop = () => proc.kill('SIGKILL')
    signal?.addEventListener('abort', stop, { once: true })
    proc.on('error', error => { failed = error })
    proc.stderr.setEncoding('utf8').on('data', data => { stderr = (stderr + data).slice(-2048) })
    proc.stdout.setEncoding('utf8').on('data', data => {
      const lines = (rest + data).split('\n')
      rest = lines.pop()
      if (!onFrame || failed || signal?.aborted) return
      try {
        for (const line of lines) if (/^frame=\d+$/.test(line)) onFrame(Number(line.slice(6)))
      } catch (error) {
        failed = error
        stop()
      }
    })
    proc.once('close', code => {
      signal?.removeEventListener('abort', stop)
      if (signal?.aborted) return reject(signal.reason)
      if (failed) return reject(failed)
      if (code !== 0) return reject(new Error('视频导出失败 ' + (stderr.trim() || code)))
      done()
    })
  })
}
