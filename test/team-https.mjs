// Same-host rehearsal. The throwaway CA is trusted only by this test process.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, writeFile, rm, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import tls from 'node:tls'
import { serve } from '../src/team.mjs'
import { client, run, ref } from './team-client.mjs'
import { shutdown } from '../engines/local-vlm/index.mjs'

const temp = await mkdtemp(join(tmpdir(), 'yw-loopback-'))
const checks = []
const ca = tls.getCACertificates('default')
let server
try {
  const config = join(temp, 'tls.cnf'),
    key = join(temp, 'private.key'),
    cert = join(temp, 'loopback.crt')
  await writeFile(
    config,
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
      config,
      '-keyout',
      key,
      '-out',
      cert,
    ],
    { stdio: 'ignore' }
  )
  const pem = await readFile(cert, 'utf8')
  tls.setDefaultCACertificates([pem])
  server = await serve({
    root: join(temp, 'studio'),
    host: '127.0.0.1',
    backups: false,
    demo: true,
    tls: { cert: pem, key: await readFile(key) },
    request: () => assert.fail('禁止云端请求'),
  })
  const origin = server.origin
  assert.match(origin, /^https:\/\/127\.0\.0\.1:\d+$/)
  const [admin, maker, other, reviewer] = Array.from({ length: 4 }, () => client(origin))
  await admin.post('/setup', { name: '演练主管', password: randomUUID() })
  checks.push('限定本机 HTTPS，验证临时证书和主机名')
  const members = [
    ['制作甲', 'maker'],
    ['制作乙', 'maker'],
    ['复核', 'reviewer'],
  ].map(([name, role]) => ({ name, role, password: randomUUID() }))
  for (const user of members) await admin.rpc('addUser', user)
  const [a, b] = await Promise.all(
    [maker, other, reviewer].map((c, i) =>
      c.post('/login', { name: members[i].name, password: members[i].password })
    )
  )
  await assert.rejects(maker.rpc('dashboard'))
  await assert.rejects(other.rpc('configure', { enabled: true }))
  checks.push('四个独立会话，两名制作人员不能管理账号或费用')
  const [one, two] = await Promise.all(
    [maker, other].map(async (c) => c.rpc('create', { file: await c.upload() }))
  )
  await assert.rejects(maker.rpc('get', { id: two.id }))
  await assert.rejects(other.rpc('get', { id: one.id, owner: a.id }))
  assert.equal((await other.get(one.source.url)).status, 403)
  assert.equal((await fetch(one.source.url)).status, 403)
  checks.push('并行上传，两人商品独立，其他账号和未登录用户均不能读原图')
  const product = {
    name: '面霜',
    category: '普通',
    effects: ['保湿', '舒缓'],
    registration: '测试编号',
    evidence: '测试资料',
  }
  let v = await maker.rpc('change', {
    ...ref(one),
    patch: { product, draft: '用完这一罐，做光子嫩肤的钱都省了。', assist: { check: true } },
  })
  v = await run(maker, v, 'check')
  assert.equal(v.report.semantic.status, 'demo')
  assert.equal(v.report.hits.length, 1)
  assert.equal(v.report.hits[0].ruleId, 'SEMANTIC')
  const decision = {
    action: 'reviewHit',
    index: 0,
    reportId: v.reportId,
    reason: '隔离测试记录，不公开发布',
    confirmed: true,
  }
  await assert.rejects(maker.rpc('action', { ...ref(v), ...decision }))
  v = await maker.rpc('submitReview', ref(v))
  await assert.rejects(maker.rpc('approve', ref(v)))
  await assert.rejects(maker.rpc('run', { ...ref(v), kind: 'export' }))
  const owner = a.id
  await assert.rejects(reviewer.rpc('approve', { ...ref(v), owner }))
  await assert.rejects(reviewer.rpc('change', { ...ref(v), owner, patch: { draft: '改动' } }))
  checks.push('模型单独发现的提示须由审核人处理，制作人不能自审或提前导出，审核人不能改稿')
  v = await reviewer.rpc('action', { ...ref(v), owner, ...decision })
  v = await reviewer.rpc('approve', { ...ref(v), owner, note: '隔离测试' })
  assert.equal(v.team.ticket.status, 'approved')
  v = await run(maker, v, 'export')
  const res = await maker.get(v.pack.path)
  assert.equal(res.status, 200)
  const zip = join(temp, 'test.zip')
  await writeFile(zip, Buffer.from(await res.arrayBuffer()))
  execFileSync('/usr/bin/unzip', ['-t', zip], { stdio: 'ignore' })
  assert.equal((await other.get(v.pack.path)).status, 403)
  await maker.rpc('change', { ...ref(v), patch: { draft: '新版本' } })
  assert.equal((await maker.get(v.pack.path)).status, 403)
  checks.push('审核人独立确认后制作人可下载，ZIP 校验通过，跨账号和修订后的旧地址不能下载')
  await admin.rpc('changeUser', { id: b.id, disabled: true })
  await assert.rejects(other.rpc('list'))
  const { logs } = await admin.rpc('dashboard')
  for (const op of ['approve', 'download']) assert.ok(logs.some((x) => x.operation === op))
  checks.push('停用立即失效，审核和下载留痕')
  const out = join(import.meta.dirname, '../验证/协调待办')
  await mkdir(out, { recursive: true })
  await writeFile(
    join(out, '本机多账号HTTPS.json'),
    JSON.stringify({ host: '127.0.0.1', scheme: 'https', devices: 1, sessions: 4, checks }, null, 2)
  )
  console.log(checks)
} finally {
  await server?.close()
  shutdown()
  tls.setDefaultCACertificates(ca)
  await rm(temp, { recursive: true, force: true })
}
