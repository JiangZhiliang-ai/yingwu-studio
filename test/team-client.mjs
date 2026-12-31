import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import assert from 'node:assert/strict'
const asset = join(import.meta.dirname, '../assets/mori.png')
const auth = (path, headers = {}, body) => ({
  method: 'POST',
  headers: { Origin: path, 'X-Yingwu': '1', 'Content-Type': 'application/json', ...headers },
  body,
})
export function client(origin) {
  let cookie = ''
  const post = async (path, obj, headers) => {
    const res = await fetch(
      origin + path,
      auth(origin, { Cookie: cookie, ...headers }, Buffer.isBuffer(obj) ? obj : JSON.stringify(obj))
    )
    const data = await res.json()
    if (data.error) throw Object.assign(Error(data.error.message), data.error)
    if (res.headers.has('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0]
    return data.result
  }
  const rpc = (method, params = {}) => post('/rpc', { method, params })
  return {
    post,
    rpc,
    upload: async (data = undefined) =>
      post('/upload', data ?? (await readFile(asset)), {
        'X-Name': encodeURIComponent('商品图.png'),
        'Content-Type': 'image/png',
      }),
    get: (uri, headers = {}) => fetch(uri, { headers: { Cookie: cookie, ...headers } }),
  }
}
export const ref = (v) => ({ id: v.id, rev: v.rev })
export async function run(c, v, kind) {
  const task = await c.rpc('run', { ...ref(v), kind })
  for (let n = 0; n < 1400; n++) {
    const state = await c.rpc('poll', { id: v.id })
    const job = state.jobs.find((j) => j.id === task.jobId)
    if (!['running', 'queued'].includes(job.status)) {
      assert.equal(job.status, 'done', kind + ' ' + job.message)
      return c.rpc('get', { id: v.id })
    }
    await new Promise((r) => setTimeout(r, 150))
  }
  assert.fail(kind + ' timeout')
}
