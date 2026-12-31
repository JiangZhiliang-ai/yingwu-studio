import test from 'node:test'
import sharp from 'sharp'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { mkdtemp, rm, readFile, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { once } from 'node:events'
import { serve, privateIP } from '../src/team.mjs'
import { Studio } from '../src/studio.mjs'
import { daily, migrate } from '../src/library.mjs'
import { Accounts, defaults } from '../src/accounts.mjs'
import { Ark } from '../src/ark.mjs'
import { execFileSync } from 'node:child_process'
import { inspect } from '../content/index.mjs'
import { randomUUID } from 'node:crypto'
const asset = join(import.meta.dirname, '../assets/mori.png')
const home = async (t) => {
  const temp = await mkdtemp(join(tmpdir(), 'yingwu-test-'))
  t.after(() => rm(temp, { recursive: true, force: true }))
  return temp
}
const product = {
  name: '保湿乳',
  facts: '保湿、舒缓',
  category: '普通',
  effects: ['保湿', '舒缓'],
  registration: '测试专用',
  evidence: '测试资料',
}
import { client, run, ref } from './team-client.mjs'
test('内网边界、三个登录会话、隔离上传与预览、独立核实、放行、下载和撤回', async (t) => {
  const root = await home(t)
  assert.ok(privateIP('10.2.3.4') && !privateIP('0.0.0.0') && !privateIP('8.8.8.8'))
  await assert.rejects(serve({ root, host: '192.168.1.1' }), /HTTPS/)
  const service = await serve({ root, backups: false, request: () => assert.fail('不可联网') })
  t.after(() => service.close())
  const origin = service.origin,
    admin = client(origin),
    a = client(origin),
    b = client(origin),
    reviewer = client(origin)
  const password = randomUUID()
  const first = await admin.post('/setup', { name: '主管', password })
  await assert.rejects(admin.post('/setup', { name: '其他', password }))
  for (const [name, role] of [
    ['小明', 'maker'],
    ['小红', 'maker'],
    ['复核人', 'reviewer'],
  ])
    await admin.rpc('addUser', { name, role, password })
  const [alice, bob] = await Promise.all([
    a.post('/login', { name: '小明', password }),
    b.post('/login', { name: '小红', password }),
    reviewer.post('/login', { name: '复核人', password }),
  ])
  await assert.rejects(a.rpc('dashboard'))
  await assert.rejects(b.rpc('configure', { enabled: true }))
  const tokens = await Promise.all([a.upload(), b.upload(), admin.upload()])
  await assert.rejects(b.rpc('create', { file: tokens[0] }))
  const [aa, bb, cc] = await Promise.all([a, b, admin].map((c, i) => c.rpc('create', { file: tokens[i] })))
  assert.equal(new Set([aa.id, bb.id, cc.id]).size, 3)
  assert.ok(!JSON.stringify(aa).includes(root))
  assert.equal((await a.rpc('list')).length, 1)
  await assert.rejects(a.rpc('create', { file: tokens[0] }))
  await assert.rejects(a.rpc('create', { file: asset }))
  await assert.rejects(a.rpc('create', { file: await a.upload(Buffer.from('不是图片')) }))
  await assert.rejects(a.rpc('get', { id: bb.id }))
  await assert.rejects(a.rpc('get', { owner: bob.id, id: bb.id }))
  assert.equal((await b.get(aa.source.url)).status, 403)
  assert.equal((await a.get(aa.source.url, { Range: 'bytes=0-123' })).status, 206)
  assert.equal((await fetch(aa.source.url)).status, 403)
  await assert.rejects(a.rpc('batchPreview', { file: asset }))
  await assert.rejects(a.rpc('change', { ...ref(aa), patch: { imageEngine: 'seedream' } }))
  let v = await a.rpc('change', {
    ...ref(aa),
    patch: { product, draft: '药妆保湿乳', assist: { check: true } },
  })
  v = await run(a, v, 'check')
  assert.equal(v.report.result, '拦截')
  const action = {
    action: 'reviewHit',
    index: 0,
    reportId: v.reportId,
    reason: '内部校验测试',
    confirmed: true,
  }
  await assert.rejects(a.rpc('action', { ...ref(v), ...action }))
  v = await a.rpc('submitReview', ref(v))
  await assert.rejects(a.rpc('approve', ref(v)))
  await assert.rejects(a.rpc('run', { ...ref(v), kind: 'export' }))
  assert.equal((await reviewer.rpc('inbox')).length, 1)
  const owner = alice.id
  await assert.rejects(reviewer.rpc('approve', { ...ref(v), owner }), /用词/)
  await assert.rejects(reviewer.rpc('change', { ...ref(v), owner, patch: { draft: '改稿' } }))
  v = await reviewer.rpc('action', { ...ref(v), owner, ...action })
  v = await reviewer.rpc('approve', { ...ref(v), owner, note: '测试样本' })
  assert.equal(v.team.ticket.status, 'approved')
  assert.deepEqual(v.allJobs, [])
  assert.equal(v.draftFlow, null)
  assert.deepEqual((await b.rpc('poll', { id: bb.id })).allJobs, [])
  await assert.rejects(reviewer.rpc('firstDraft', { ...ref(v), owner }))
  v = await run(a, v, 'export')
  const res = await a.get(v.pack.path)
  assert.equal(res.status, 200)
  const out = join(root, 'output.zip')
  await writeFile(out, Buffer.from(await res.arrayBuffer()))
  execFileSync('/usr/bin/unzip', ['-t', out])
  assert.equal((await b.get(v.pack.path)).status, 403)
  await a.rpc('change', { ...ref(v), patch: { draft: '修订稿' } })
  assert.equal((await a.get(v.pack.path)).status, 403)
  await assert.rejects(a.rpc('approve', ref(v)))
  const unavailable = await a.get(origin + '/unavailable.css')
  assert.equal(unavailable.status, 400)
  const d = await admin.rpc('dashboard')
  assert.ok(
    d.logs.some((e) => e.operation === 'approve' && e.status === 'ok') &&
      d.logs.some((e) => e.operation === 'download')
  )
  await admin.rpc('changeUser', { id: bob.id, disabled: true, cap: 2 })
  await assert.rejects(b.rpc('list'))
  await admin.post('/logout', {})
  await assert.rejects(admin.rpc('dashboard'))
})
test('后台文案按商品并行，同项目串行，冲突留候选，另一个项目可取消', async (t) => {
  const base = await home(t)
  const starts = [],
    release = Promise.withResolvers()
  const studio = new Studio(base, async ({ job, signal, stage }) => {
    starts.push(job.pid)
    await mkdir(stage)
    if (job.kind === 'ocr') return { text: '识别' }
    if (job.pid === starts[0]) await release.promise
    else if (!signal.aborted) await once(signal, 'abort')
    return { draft: '已生成文案', engine: 'test' }
  })
  t.after(() => studio.close())
  const a = await studio.create({ file: asset }),
    b = await studio.create({ file: asset })
  const one = await studio.execute('action', { ...ref(a), action: 'compose' })
  await studio.execute('run', { ...ref(a), kind: 'ocr' })
  const two = await studio.execute('run', { ...ref(b), kind: 'compose' })
  assert.deepEqual(starts, [a.id, b.id])
  await studio.execute('change', { ...ref(a), patch: { draft: '手写' } })
  await new Promise((r) => setTimeout(r, 30))
  await studio.execute('cancel', { id: b.id, jobId: two.jobId })
  release.resolve()
  await studio.queue.idle()
  let v = studio.view(a.id)
  assert.equal(v.doc.draft, '手写')
  assert.equal(v.doc.candidates[0].draft, '已生成文案')
  assert.equal(studio.view(b.id).jobs[0].status, 'cancelled')
  assert.equal(v.doc.ocr, '识别')
  v = await studio.execute('action', { ...ref(v), action: 'adopt', candidateId: one.jobId })
  assert.equal(v.doc.draft, '已生成文案')
})
test('资料外迁、每日快照与恢复、项目回收、删除素材、旧版恢复保留新品保护', async (t) => {
  const r = await home(t),
    src = join(r, 'src'),
    dest = join(r, 'dest')
  let s = new Studio(src)
  let v = await s.create({ file: asset })
  await s.close()
  assert.equal(await migrate(src, dest), true)
  assert.equal(await migrate(src, dest), false)
  s = new Studio(dest)
  t.after(() => s.close())
  const path = await daily(dest)
  assert.equal(await daily(dest), path)
  const snapshot = new Studio(path)
  assert.equal(snapshot.view(v.id).source.missing, false)
  await snapshot.close()
  v = await s.execute('addAsset', { ...ref(v), file: asset })
  v = await s.execute('removeAsset', { ...ref(v), assetId: 'main' })
  assert.equal(v.doc.assets.length, 1)
  v = await s.execute('change', { ...ref(v), patch: { unreleased: true } })
  v = await s.execute('restore', { ...ref(v), targetRev: 1 })
  assert.equal(v.doc.unreleased, true)
  await s.execute('removeProject', ref(v))
  assert.throws(() => s.view(v.id))
  assert.equal((await s.execute('trashList')).length, 1)
  assert.equal((await s.execute('recover', { id: v.id })).id, v.id)
})
test('费用总额、个人上限、密钥不回显、模型只加复核、协议错误阻止导出', async (t) => {
  const root = await home(t),
    store = new Accounts(root, true)
  t.after(() => store.db.close())
  const user = await store.add({ name: '成员', password: randomUUID(), role: 'maker', cap: 1 })
  const secret = randomUUID()
  store.configure({
    ...defaults,
    key: secret,
    enabled: true,
    limit: 1.5,
    perUser: 1,
    costs: { text: 0.5, image: 0.2, video: 1.8 },
  })
  assert.ok(!JSON.stringify(store.dashboard()).includes(secret))
  const d = { platform: 'douyin', product },
    sources = [{ key: 'draft', text: '药妆，肌肤不再闹情绪', label: '文案' }]
  let ok = true
  const request = async (url, opt) => {
    assert.ok(url.endsWith('/chat/completions'))
    assert.equal(opt.headers.Authorization, 'Bearer ' + secret)
    return Response.json({
      choices: [
        {
          finish_reason: 'stop',
          message: {
            content: JSON.stringify({
              hits: [{ word: ok ? '闹情绪' : '不存在', index: 0, reason: '评价依据', level: '复核' }],
            }),
          },
        },
      ],
    })
  }
  const c = new Ark(store, user.id, 'pid', { request })
  const run = async () =>
    c.review({ ...(await inspect({ ...d, sources })), sources }, d, new AbortController().signal)
  const a = await run()
  assert.ok(a.hits.some((h) => h.word === '药妆') && a.hits.some((h) => h.word === '闹情绪'))
  assert.equal(a.result, '拦截')
  ok = false
  const b = await run()
  assert.equal(b.result, '未完成审核')
  assert.throws(() => store.reserve(user.id, 'pid', 'text'), { code: 'BUDGET' })
  const other = await store.add({ name: '协作', password: randomUUID(), role: 'maker' })
  store.reserve(other.id, 'q', 'text')
  assert.throws(() => store.reserve(other.id, 'q', 'image'), { code: 'BUDGET' })
})
test('演练三版文案逐条检查、背景合成、空景视频逐帧抽检、新品阻止云端选项', async (t) => {
  const root = await home(t)
  const service = await serve({ root, backups: false, request: () => assert.fail('不可联网') })
  t.after(() => service.close())
  const c = client(service.origin)
  await c.post('/setup', { name: '演练主管', password: randomUUID() })
  let v = await c.rpc('create', { file: await c.upload() })
  v = await c.rpc('change', {
    ...ref(v),
    patch: {
      product,
      assist: { compose: true, check: true, image: true, video: true },
      style: { ratio: '1:1' },
      ratio: '1:1',
    },
  })
  v = await run(c, v, 'compose')
  const can = v.doc.candidates[0]
  assert.equal(new Set(can.choices.map((x) => x.draft)).size, 3)
  assert.ok(can.choices.every((x) => x.result === '未命中'))
  v = await c.rpc('action', { ...ref(v), action: 'adopt', candidateId: can.id, index: 1 })
  v = await run(c, v, 'image')
  assert.ok(v.selected.foreground && v.selected.background && v.selected.productBox)
  v = await c.rpc('change', {
    ...ref(v),
    patch: { shots: [{ imageId: v.selected.id, caption: '商品展示', seconds: 2 }] },
  })
  v = await run(c, v, 'video')
  assert.equal(v.video.cache.shots[0].packaging?.frames, 48, JSON.stringify(v.video.cache))
  assert.equal(v.video.cache.shots[0].packaging.final.frames, 48)
  await assert.rejects(c.rpc('run', { ...ref(v), kind: 'video', refresh: { shots: [0] } }))
  await assert.rejects(c.rpc('change', { ...ref(v), patch: { videoEngine: 'motion' } }))
  v = await c.rpc('change', { ...ref(v), patch: { ratio: '9:16' } })
  v = await run(c, v, 'video')
  assert.equal(v.video.mode, '空景演练')
  assert.deepEqual(v.video.reframed, [true])
  const preview = await c.get(v.selected.captionPreview.url)
  assert.equal(preview.status, 200)
  const meta = await sharp(Buffer.from(await preview.arrayBuffer())).metadata()
  assert.deepEqual([meta.width, meta.height], [1080, 1920])
  assert.equal(v.video.cache.shots[0].packaging.final.frames, 48)
  const range = await c.get(v.video.url, { Range: 'bytes=0-50' })
  assert.equal((await range.arrayBuffer()).byteLength, 51)
  v = await c.rpc('change', { ...ref(v), patch: { unreleased: true } })
  assert.deepEqual(v.doc.assist, {})
  await assert.rejects(c.rpc('change', { ...ref(v), patch: { assist: { image: true } } }))
})

test('演练数据隔离，备份不带密钥，恢复后费用开关保持关闭', async (t) => {
  const base = await home(t)
  const r = join(base, '团队')
  const a = new Accounts(r, true)
  const key = randomUUID()
  a.configure({
    ...defaults,
    enabled: true,
    key,
    costs: { text: 0.1, video: 2, image: 0.5 },
    limit: 5,
    perUser: 3,
  })
  const snapshot = await daily(r)
  assert.equal(a.secret(), key)
  a.db.close()
  const restored = new Accounts(snapshot, true)
  assert.equal(restored.policy().enabled, false)
  assert.equal(restored.policy().keySet, false)
  await assert.rejects(readFile(join(snapshot, '.vault')), { code: 'ENOENT' })
  restored.db.close()
  const demo = await serve({ root: join(base, '团队演练'), backups: false })
  assert.throws(() => demo.a.configure({ ...defaults, key }), /演练服务/)
  await demo.close()
  const { TeamSpace } = await import('../src/team-space.mjs')
  const marker = new Accounts(join(base, '团队演练'))
  assert.throws(() => new TeamSpace(marker, { demo: false }), /不同的资料目录/)
  marker.db.close()
})
test('迁移途中中断可恢复，同名资料不能被覆盖', async (t) => {
  const base = await home(t)
  const src = join(base, 'old'),
    dest = join(base, 'new')
  const s = new Studio(src)
  const v = await s.create({ file: asset })
  await s.close()
  await mkdir(dest)
  await writeFile(join(dest, 'projects'), '同名资料')
  await assert.rejects(migrate(src, dest), /同名/)
  assert.equal(await readFile(join(dest, 'projects'), 'utf8'), '同名资料')
  await rm(join(dest, 'projects'))
  const { rename } = await import('node:fs/promises')
  await rename(join(dest, '.ready-to-import', 'projects'), join(dest, 'projects'))
  assert.equal(await migrate(src, dest), true)
  const moved = new Studio(dest)
  assert.equal(moved.view(v.id).source.missing, false)
  await moved.close()
})
test('模拟模型回执只传必要字段，未完成审核不能送审、导出或采用，假卖点编号作废', async (t) => {
  const base = await home(t)
  const a = new Accounts(base, true)
  const user = await a.add({ name: '模拟账号', role: 'maker', password: randomUUID() })
  a.configure({
    ...defaults,
    key: randomUUID(),
    enabled: true,
    limit: 99,
    perUser: 99,
    costs: { text: 0.1, image: 1, video: 1 },
  })
  const { TeamSpace } = await import('../src/team-space.mjs')
  let bad = false
  const bodies = []
  const request = async (url, options) => {
    const payload = JSON.parse(JSON.parse(options.body).messages[1].content)
    bodies.push(payload)
    const content = payload.facts
      ? { orders: [[0], [bad ? 99 : 1], [0, 1]] }
      : { hits: [{ index: 77, word: '错误', reason: '位置无效', level: '拦截' }] }
    return Response.json({
      choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(content) } }],
    })
  }
  const space = new TeamSpace(a, { demo: false, request })
  t.after(async () => {
    await space.close()
    a.db.close()
  })
  const s = space.studio(user.id)
  let v = await s.create({ file: asset })
  v = await s.execute('change', {
    ...ref(v),
    patch: { product, assist: { compose: true, check: true }, draft: '普通文案' },
  })
  const perform = async (kind) => {
    await s.execute('run', { ...ref(v), kind })
    await s.queue.idle()
    v = s.view(v.id)
  }
  await perform('check')
  assert.equal(v.report.result, '未完成审核')
  await assert.rejects(space.rpc(user, 'submitReview', ref(v)), /检查/)
  await assert.rejects(s.execute('run', { ...ref(v), kind: 'export' }), /未完成审核/)
  await perform('compose')
  const c = v.doc.candidates[0]
  assert.equal(c.choices[0].result, '未完成审核')
  assert.deepEqual(Object.keys(bodies[1]).sort(), ['facts', 'platform'])
  assert.deepEqual(bodies[1].facts, ['保湿', '舒缓'])
  await assert.rejects(
    s.execute('action', { ...ref(v), action: 'adopt', candidateId: c.id, index: 0 }),
    /未完成审核/
  )
  bad = true
  await perform('compose')
  assert.equal(v.jobs[0].status, 'failed')
  assert.equal(v.doc.candidates.length, 1)
  const n = bodies.length
  v = await s.execute('change', { ...ref(v), patch: { unreleased: true } })
  await assert.rejects(s.execute('configureModels', { ...ref(v), patch: { posterEngine: 'ark' } }))
  await perform('check')
  assert.equal(bodies.length, n)
})
test('离线构造生图和视频回执，校验空景请求、视频轮询、下载与费用预留', async (t) => {
  const base = await home(t)
  const a = new Accounts(base, true)
  t.after(() => a.db.close())
  const user = await a.add({ name: '模拟账号', role: 'maker', password: randomUUID() })
  a.configure({
    ...defaults,
    key: randomUUID(),
    enabled: true,
    limit: 10,
    perUser: 10,
    costs: { text: 0.1, image: 1, video: 1 },
  })
  const image = await sharp({ create: { width: 768, height: 768, channels: 3, background: '#abcdef' } })
    .png()
    .toBuffer()
  const files = []
  const request = async (url, options) => {
    files.push(String(url))
    if (files.length === 1) {
      const data = JSON.parse(options.body)
      assert.equal(data.image, undefined)
      assert.ok(!options.body.includes(product.name))
      return Response.json({ data: [{ b64_json: image.toString('base64') }] })
    }
    if (files.length === 2) {
      const data = JSON.parse(options.body)
      assert.equal(data.duration, 4)
      assert.equal(data.generate_audio, false)
      assert.equal(data.content[1].role, 'first_frame')
      return Response.json({ id: 'mock-id' })
    }
    if (files.length === 3)
      return Response.json({
        status: 'succeeded',
        content: { video_url: 'https://example.volces.com/sample.mp4' },
      })
    assert.ok(!options.headers?.Authorization)
    return new Response('mock-content')
  }
  const ark = new Ark(a, user.id, 'pid', { request })
  const signal = new AbortController().signal,
    file = join(base, '背景.png')
  const d = { product, style: { scene: 'garden', ratio: '1:1' } }
  await ark.background(d, file, signal)
  assert.equal((await ark.clip(file, 2, signal)).toString(), 'mock-content')
  assert.equal(files.length, 4)
  assert.equal(a.dashboard().users[0].spent, 5)
  await assert.rejects(ark.background({ ...d, unreleased: true }, file, signal))
  assert.equal(files.length, 4)
})

test('同一台 Mac 的 HTTPS 证书校验、会话 Cookie、同源检查均生效', async (t) => {
  const tmp = await home(t)
  const file = join(tmp, 'test.cnf'),
    cert = join(tmp, 'server.crt'),
    key = join(tmp, 'server.key')
  await writeFile(
    file,
    '[req]\nprompt=no\ndistinguished_name=dn\nx509_extensions=server\n[dn]\nCN=127.0.0.1\n[server]\nsubjectAltName=IP:127.0.0.1\n'
  )
  execFileSync(
    '/usr/bin/openssl',
    [
      'req',
      '-new',
      '-x509',
      '-nodes',
      '-days',
      '1',
      '-newkey',
      'rsa:2048',
      '-config',
      file,
      '-keyout',
      key,
      '-out',
      cert,
    ],
    { stdio: 'ignore' }
  )
  const tls = { cert: await readFile(cert), key: await readFile(key) }
  const service = await serve({ root: join(tmp, 'data'), tls, backups: false })
  t.after(() => service.close())
  const { request } = await import('node:https')
  const send = (origin) =>
    new Promise((resolve, reject) => {
      const req = request(
        service.origin + '/setup',
        {
          ca: tls.cert,
          method: 'POST',
          headers: { Origin: origin, 'X-Yingwu': '1', 'Content-Type': 'application/json' },
        },
        (res) => {
          res.resume()
          res.on('end', () => resolve(res))
        }
      )
      req.once('error', reject)
      req.end(JSON.stringify({ name: '内网主管', password: randomUUID() }))
    })
  assert.equal((await send('https://example.invalid')).statusCode, 403)
  const ok = await send(service.origin)
  assert.equal(ok.statusCode, 200)
  assert.match(ok.headers['set-cookie'][0], /^__Host-yingwu=.+HttpOnly; SameSite=Strict; Secure/)
})
