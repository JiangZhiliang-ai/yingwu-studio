import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { reviewWithModel, reviewOnDevice } from '../src/semantic-review.mjs'
import { Accounts, defaults } from '../src/accounts.mjs'
import { Ark } from '../src/ark.mjs'
import {
  makeDoc,
  keyFor,
  validateTask,
  reviewHit,
  patchDoc,
  reviewComplete,
  semanticVersion,
} from '../src/domain.mjs'

function fixture() {
  const d = makeDoc('面霜')
  d.product = {
    name: '面霜',
    category: '普通',
    effects: ['保湿', '舒缓'],
    registration: '测试',
    evidence: '测试',
  }
  d.draft = '🍊 日常面霜'
  const sources = ['draft', 'shot.0', 'narration.0', 'image.title', 'image.ocr', 'frame.ocr', 'voice.0'].map(
    (key, i) => ({ key, label: key, text: i ? '🍊 眼角效果 眼角效果' : d.draft })
  )
  const r = { hits: [], sources, missing: [], result: '放行', ocr: [], supported: true }
  const assess = (request, signal = new AbortController().signal) =>
    reviewWithModel(r, d, signal, { status: 'local', model: () => '本机测试', request })
  return { d, r, assess }
}
const hit = (index) => ({ index, word: '眼角效果', start: 8, level: '复核', reason: '待核实' })
test('个人复核逐项保留来源、表情后原文位置、同文多次出现，不覆盖已有规则结果', async () => {
  const { d, r, assess } = fixture()
  const original = { key: 'draft', word: '面霜', start: 5, end: 7, level: '拦截' }
  r.hits.push(original)
  r.result = '拦截'
  const copy = r.sources.map((s) => ({ ...s, platform: undefined }))
  const res = await assess(async ({ sources }) => {
    assert.deepEqual(sources, copy)
    return { hits: [1, 2, 3, 4, 5, 6, 6].map(hit) }
  })
  assert.equal(res.semantic.status, 'local')
  assert.equal(res.semantic.version, semanticVersion)
  assert.equal(res.semantic.checked, 7)
  assert.equal(res.semantic.added, 6)
  assert.deepEqual(res.hits[0], original)
  assert.equal(res.result, '拦截')
  for (const [i, h] of res.hits.entries()) {
    assert.equal(h.key, r.sources[i].key)
    assert.equal(r.sources[i].text.slice(h.start, h.end), h.word)
  }
  assert.ok(reviewComplete(d, r))
})
test('模型错误、部分回执、缺失回执均不能放行，取消保持取消状态', async () => {
  const { d, r, assess } = fixture()
  d.artifacts.unshift({ kind: 'check', id: 'a', key: keyFor('check', d), report: r })
  const blocked = () => assert.throws(() => validateTask('export', d), { code: 'INCOMPLETE' })
  blocked()
  await assess(async () => ({ hits: [hit(1), { ...hit(3), word: '并不存在' }] }))
  assert.equal(r.result, '未完成审核')
  assert.equal(r.hits.length, 0)
  blocked()
  await assess(async () => {
    throw Error('private detail')
  })
  assert.equal(r.semantic.status, 'failed')
  assert.doesNotMatch(r.semantic.message, /private detail/)
  blocked()
  const ctl = new AbortController()
  await assert.rejects(
    assess(async () => {
      ctl.abort()
      return { hits: [] }
    }, ctl.signal),
    { name: 'AbortError' }
  )
  await assess(async () => ({ hits: [hit(2)] }))
  assert.throws(() => validateTask('export', d), { code: 'REVIEW_REQUIRED' })
  reviewHit(d, { index: 0, reportId: 'a', confirmed: true, reason: '仅用于测试' })
  validateTask('export', d)
  patchDoc(d, { draft: '修订后另行复核' })
  assert.throws(() => validateTask('export', d), { code: 'CHECK_REQUIRED' })
})
test('个人版未上市新品只用本机推理，规则未命中的暗示阻止直接导出', async () => {
  const { d, r } = fixture()
  d.unreleased = true
  d.draft = '用完这一罐，做光子嫩肤的钱都省了。'
  r.sources = [{ key: 'draft', label: '文案', text: d.draft }]
  await reviewOnDevice(r, d, new AbortController().signal)
  assert.equal(r.semantic.status, 'local')
  assert.equal(r.semantic.added, 1)
  assert.equal(r.hits[0].ruleId, 'SEMANTIC')
  assert.equal(r.hits[0].source, '本机语义复核')
  d.artifacts.unshift({ kind: 'check', id: 'local', key: keyFor('check', d), report: r })
  assert.throws(() => validateTask('export', d), { code: 'REVIEW_REQUIRED' })
})
test('离线模拟模型请求，个人和团队额度同时封顶，取消与超时不释放预留', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'review-cost-'))
  const a = new Accounts(root, true)
  t.after(async () => {
    a.db.close()
    await rm(root, { recursive: true, force: true })
  })
  const add = (name) => a.add({ name, role: 'maker', password: randomUUID() })
  const u = await add('甲制作人'),
    v = await add('乙制作人')
  a.configure({
    ...defaults,
    key: randomUUID(),
    enabled: true,
    limit: 1,
    perUser: 0.5,
    costs: { text: 0.5, image: 1, video: 1 },
  })
  const ctl = new AbortController()
  let count = 0
  const stub = async (_url, { signal }) => {
    count++
    return new Promise((_, reject) =>
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    )
  }
  const x = new Ark(a, u.id, 'a', { request: stub })
  const y = new Ark(a, v.id, 'b', {
    request: async () => {
      count++
      throw new Error('timeout')
    },
  })
  const call = (adapter, signal = new AbortController().signal) =>
    adapter.call('text', signal, (api) => api('/stub', {}))
  const pending = call(x, ctl.signal)
  await assert.rejects(call(x), { code: 'BUDGET' })
  ctl.abort()
  await assert.rejects(pending, { name: 'AbortError' })
  await assert.rejects(call(x), { code: 'BUDGET' })
  await assert.rejects(call(y), /已保留费用预留/)
  const w = await add('丙制作人')
  await assert.rejects(call(new Ark(a, w.id, 'c', { request: stub })), { code: 'BUDGET' })
  assert.equal(count, 2)
  assert.equal(a.db.prepare("SELECT count(*) n FROM spend WHERE result='unknown'").get().n, 2)
})
