import http from 'node:http'
import https from 'node:https'
import { isIPv4 } from 'node:net'
import { readFileSync, createReadStream, existsSync } from 'node:fs'
import { readFile, writeFile, stat, mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, extname } from 'node:path'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { Accounts } from './accounts.mjs'
import { TeamSpace, ensure } from './team-space.mjs'
import { check } from './domain.mjs'
import { support, schedule } from './library.mjs'

const app = join(import.meta.dirname, '..')
export const privateIP = (host) =>
  isIPv4(host) && /^(127\.0\.0\.1$|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)
const mime = {
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.html': 'text/html',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.json': 'application/json',
  '.mp4': 'video/mp4',
  '.txt': 'text/plain',
  '.zip': 'application/zip',
}
const dataLimit = 50 * 1024 * 1024
async function body(req, limit) {
  const chunks = []
  let len = 0
  check(Number(req.headers['content-length'] || 0) <= limit, '文件或请求过大')
  for await (const chunk of req) {
    len += chunk.length
    check(len <= limit, '请求超过限制')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}
async function send(req, res, file) {
  const s = await stat(file)
  ensure(s.isFile() && Object.hasOwn(mime, extname(file)))
  let start = 0,
    end = s.size - 1
  res.setHeader('Content-Type', mime[extname(file)])
  res.setHeader('Accept-Ranges', 'bytes')
  if (req.headers.range) {
    const r = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range)
    if (r && r[1]) {
      start = Number(r[1])
      if (r[2]) end = Math.min(end, Number(r[2]))
    } else if (r && r[2]) start = Math.max(0, s.size - Number(r[2]))
    else start = s.size
    if (end < start) {
      res.writeHead(416, { 'Content-Range': 'bytes */' + s.size })
      res.end()
      return
    }
    res.statusCode = 206
    res.setHeader('Content-Range', 'bytes ' + start + '-' + end + '/' + s.size)
  }
  res.setHeader('Content-Length', end - start + 1)
  if (req.method === 'HEAD' || !s.size) {
    res.end()
    return
  }
  const stream = createReadStream(file, { start, end })
  res.once('close', () => stream.destroy())
  stream.on('error', () => res.destroy())
  stream.pipe(res)
}
const tokenOf = (req) => /(\b|^)(?:__Host-)?yingwu=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '')?.[2]
export async function serve({
  root,
  host = '127.0.0.1',
  port = 0,
  tls,
  demo = true,
  request,
  backups = true,
}) {
  check(privateIP(host), '仅支持回环地址或内网 IPv4')
  const local = host === '127.0.0.1'
  check(local || (tls?.cert && tls?.key), '内网访问请配置 HTTPS 证书和私钥')
  const a = new Accounts(root, !demo)
  if (!local && a.first()) {
    a.db.close()
    throw Error('请先在服务器本机创建管理员')
  }
  let space
  try {
    space = new TeamSpace(a, { demo, request })
  } catch (error) {
    a.db.close()
    throw error
  }
  const uploads = new Map(),
    attempts = new Map()
  const dir = await mkdtemp(join(tmpdir(), 'yingwu-'))
  const timer = setInterval(() => {
    for (const [id, t] of uploads)
      if (t.exp < Date.now()) {
        uploads.delete(id)
        rm(t.path, { force: true }).catch(() => {})
      }
    for (const [k, v] of a.sessions) if (v.expires < Date.now()) a.sessions.delete(k)
    for (const [k, v] of attempts) if (v.until < Date.now()) attempts.delete(k)
  }, 60000)
  timer.unref()
  let origin,
    activeLogins = 0,
    stop
  const cookie = (tls ? '__Host-' : '') + 'yingwu='
  const suffix = '; Path=/; HttpOnly; SameSite=Strict' + (tls ? '; Secure' : '')
  async function handle(req, res) {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Cache-Control', 'private, no-store')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' blob:; connect-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'none'"
    )
    const json = (x, status = 200) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify(x))
    }
    let user,
      op = '',
      pid = '',
      detail = ''
    try {
      const ip = req.socket.remoteAddress
      ensure(privateIP(ip) && (!local || ip === host) && req.headers.host === new URL(origin).host)
      const path = decodeURIComponent(new URL(req.url, origin).pathname)
      ensure(!path.includes('\0') && !path.includes('..') && !path.includes('\\'))
      const token = tokenOf(req)
      user = a.session(token)
      if (['GET', 'HEAD'].includes(req.method)) {
        if (path === '/session') return json({ user: user || null, first: a.first() && local, demo })
        if (path === '/' || path === '/index.html') {
          const page = (await readFile(join(app, 'web/index.html'), 'utf8'))
            .replace(/<meta http-equiv="Content-Security-Policy".*?>/, '')
            .replace('正在打开本机项目…', '正在连接团队资料库…')
          res.writeHead(200, { 'Content-Type': 'text/html;charset=utf-8' })
          res.end(page)
          return
        }
        if (/^\/[a-z0-9-]+\.(css|js)$/i.test(path))
          return await send(req, res, join(app, 'web', path.slice(1)))
        if (/^\/media\/scenes\/[a-z]+\.jpg$/.test(path))
          return await send(req, res, join(app, path))
        ensure(user)
        const [, type, uid, id, ...rest] = path.split('/')
        if (type === 'media') {
          pid = id
          op = 'media'
          const file = space.media(user, uid, id, rest.join('/'))
          a.log(user.id, op, id)
          return await send(req, res, file)
        }
        if (type === 'download' && rest.length === 1) {
          pid = rest[0]
          op = 'download'
          const pack = space.pack(user, uid, pid, id)
          const tmp = await mkdtemp(join(dir, 'zip-'))
          res.once('close', () => rm(tmp, { force: true, recursive: true }).catch(() => {}))
          const out = join(tmp, 'works.zip')
          await promisify(execFile)('/usr/bin/zip', ['-q', '-0', out, ...pack.files], { cwd: pack.dir })
          await writeFile(join(tmp, '独立放行记录.json'), JSON.stringify(pack.ticket, null, 2))
          await promisify(execFile)('/usr/bin/zip', ['-q', out, '独立放行记录.json'], { cwd: tmp })
          ensure(a.session(token))
          space.pack(user, uid, pid, id)
          a.log(user.id, op, pid)
          res.setHeader(
            'Content-Disposition',
            "attachment; filename=works.zip; filename*=UTF-8''" + encodeURIComponent('作品包.zip')
          )
          return await send(req, res, out)
        }
        return json({ message: '未找到资源' }, 404)
      }
      ensure(req.method === 'POST' && req.headers.origin === origin && req.headers['x-yingwu'] === '1')
      if (path === '/upload') {
        op = 'upload'
        ensure(user && user.role !== 'reviewer')
        const name = decodeURIComponent(req.headers['x-name'] || '')
        check(
          /^[^/\\\0]{1,200}\.(jpe?g|png|webp)$/i.test(name) &&
            ['image/jpeg', 'image/webp', 'image/png'].includes(req.headers['content-type']),
          '请上传 JPG、PNG 或 WebP 图片'
        )
        check([...uploads.values()].filter((t) => t.user === user.id).length < 4, '请先完成上次上传')
        const data = await body(req, dataLimit),
          id = randomUUID(),
          file = join(dir, id)
        check(data.length > 0, '文件内容为空')
        await writeFile(file, data, { flag: 'wx', mode: 0o600 })
        uploads.set(id, {
          user: user.id,
          path: file,
          name: name.slice(0, -extname(name).length).slice(0, 60),
          exp: Date.now() + 300000,
        })
        a.log(user.id, op)
        return json({ result: id })
      }
      const obj = JSON.parse((await body(req, 2e6)).toString())
      if (path === '/setup' || path === '/login') {
        const entry = attempts.get(ip)
        const counter = entry && entry.until > Date.now() ? entry : { count: 0, until: Date.now() + 60000 }
        attempts.set(ip, counter)
        check(++counter.count <= 20 && activeLogins < 3, '登录请求较多，请稍后再试')
        activeLogins++
        try {
          if (path === '/setup') {
            ensure(a.first() && local)
            const admin = await a.add({ name: obj.name, password: obj.password, role: 'admin' }, true)
            a.log(admin.id, 'setup')
            if (backups && !stop) stop = schedule(root)
          }
          const session = await a.login(obj.name, obj.password)
          res.setHeader('Set-Cookie', cookie + session + suffix)
          return json({ result: a.session(session) })
        } finally {
          activeLogins--
        }
      }
      check(user, '登录已失效，请重新登录', 'LOGIN')
      if (path === '/logout') {
        a.sessions.delete(token)
        a.log(user.id, 'logout')
        res.setHeader('Set-Cookie', cookie + suffix + '; Max-Age=0')
        return json({ result: true })
      }
      ensure(path === '/rpc' && typeof obj.method === 'string')
      op = obj.method
      const p = obj.params ?? {}
      ensure(typeof p === 'object' && !Array.isArray(p))
      pid = p.id
      let upload
      if (op === 'create' || op === 'addAsset') {
        ensure(user.role !== 'reviewer' && !p.fromProject)
        upload = uploads.get(p.file)
        ensure(upload && upload.user === user.id && upload.exp > Date.now())
        uploads.delete(p.file)
        p.name = p.label = upload.name
        p.file = upload.path
      }
      try {
        if (op === 'action') detail = [p.action, p.index, p.confirmed].join(' ')
        if (op === 'change') detail = Object.keys(p.patch || {}).join(' ')
        if (op === 'run') detail = p.kind
        if (op === 'addUser' || op === 'changeUser') detail = p.name || p.id
        if (op === 'approve' || op === 'reject') detail = p.note
        const result = await space.rpc(user, op, p, origin)
        if (op !== 'poll') a.log(user.id, op, pid || result?.id, 'ok', detail)
        return json({ result })
      } finally {
        if (upload) await rm(upload.path, { force: true })
      }
    } catch (e) {
      if (res.headersSent) {
        res.destroy()
        return
      }
      const known = [
        'DENIED',
        'INVALID',
        'MISSING',
        'LOGIN',
        'STALE',
        'CONFLICT',
        'NO_IMAGE',
        'BUSY',
        'UNRENDERED',
        'INCOMPLETE',
        'QUALITY_BLOCKED',
        'REVIEW_REQUIRED',
        'CHECK_REQUIRED',
        'PROFILE_REQUIRED',
        'BUDGET',
        'NOT_CONFIGURED',
      ].includes(e.code)
      const code = known ? e.code : 'FAILED'
      if (user && op) a.log(user.id, op, pid, code)
      const message = known ? e.message : '请求失败，请检查文件、参数或服务状态'
      json(
        { error: { code, message, field: e.field } },
        code === 'LOGIN' ? 401 : code === 'DENIED' ? 403 : 400
      )
    }
  }
  const server = tls ? https.createServer(tls, handle) : http.createServer(handle)
  server.requestTimeout = 120000
  server.listen(port, host)
  try {
    await once(server, 'listening')
  } catch (error) {
    clearInterval(timer)
    a.db.close()
    await rm(dir, { recursive: true, force: true })
    throw error
  }
  origin = (tls ? 'https' : 'http') + '://' + host + ':' + server.address().port
  if (backups && !a.first()) stop = schedule(root)
  return {
    origin,
    space,
    a,
    async close() {
      clearInterval(timer)
      const closed = once(server, 'close')
      server.close()
      await closed
      await stop?.()
      await space.close()
      a.db.close()
      await rm(dir, { recursive: true, force: true })
    },
  }
}
export async function start() {
  const env = process.env,
    host = env.YINGWU_HOST || '127.0.0.1'
  const demo = env.YINGWU_PAID !== 'authorized' || env.STUDIO_OFFLINE === '1'
  const service = await serve({
    root: env.YINGWU_TEAM_HOME || join(support, demo ? '团队演练' : '团队'),
    host,
    port: Number(env.YINGWU_PORT || 7196),
    demo,
    tls:
      host === '127.0.0.1'
        ? null
        : { key: readFileSync(env.YINGWU_TLS_KEY), cert: readFileSync(env.YINGWU_TLS_CERT) },
  })
  console.log(
    '映物团队工作台  ' + service.origin + '  ' + (demo ? '本机演练 · 不调用外部模型' : '使用管理员设置')
  )
  let stopping = false
  const close = async () => {
    if (!stopping) {
      stopping = true
      await service.close()
    }
  }
  process.once('SIGINT', close)
  process.once('SIGTERM', close)
}
