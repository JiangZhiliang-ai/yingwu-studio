import './config.mjs'
import { createInterface } from 'node:readline'
import { DesktopBatch } from './desktop-batch.mjs'
import { Studio } from './studio.mjs'
import { migrate, personal, schedule } from './library.mjs'
import { join } from 'node:path'
if (process.argv.includes('--team')) {
  await (await import('./team.mjs')).start()
} else {
  let studio, batch, startError, stopBackups
  try {
    if ((process.env.STUDIO_HOME || personal) === personal)
      await migrate(join(import.meta.dirname, '../data'), personal)
    studio = new Studio()
    if (studio.store.home === personal) stopBackups = schedule(personal)
    batch = new DesktopBatch(studio.store.home)
  } catch (e) {
    startError = e
  }
  const input = createInterface({ input: process.stdin, crlfDelay: Infinity })
  const respond = (obj) => process.stdout.write(JSON.stringify(obj) + '\n')
  process.stdout.on('error', () => input.close())

  // Slow inference must not hold up polling or cancellation. All editing
  // commands still execute in order and reply with their own request IDs.
  async function handle(msg) {
    const id = msg?.id ?? null
    try {
      if (startError) throw startError
      // External files for create, addAsset and batchPreview have to pass the
      // native file picker check in Bridge.swift before they reach this pipe.
      const result = msg.method?.startsWith('batch')
        ? await batch.handle(msg.method, msg.params)
        : msg.method === 'busy' && batch.child
          ? true
          : await studio.dispatch(
              msg.method,
              // The verification scripts start from the single basic example.
              msg.method === 'boot' ? { showcase: process.env.STUDIO_SAMPLE !== 'basic' } : msg.params
            )
      respond({ id, ok: true, result })
    } catch (error) {
      respond({
        id,
        ok: false,
        error: { code: error.code || 'FAILED', message: error.message, field: error.field },
      })
    }
  }
  const edits = new Map()
  const pending = new Set()
  try {
    for await (const line of input) {
      let msg
      try {
        msg = JSON.parse(line)
      } catch {
        respond({ id: null, ok: false, error: { code: 'INVALID', message: '请求格式错误' } })
        continue
      }
      if (['busy', 'poll', 'cancel', 'batchStatus', 'batchCancel'].includes(msg?.method)) {
        const reply = handle(msg)
        pending.add(reply)
        reply.finally(() => pending.delete(reply))
      } else {
        const key = msg?.params?.id || 'global'
        const task = (edits.get(key) ?? Promise.resolve()).then(() => handle(msg))
        edits.set(key, task)
        task.finally(() => {
          if (edits.get(key) === task) edits.delete(key)
        })
      }
    }
  } finally {
    await Promise.allSettled([...edits.values(), ...pending])
    await stopBackups?.()
    await Promise.all([studio?.close(), batch?.close()])
  }
}
