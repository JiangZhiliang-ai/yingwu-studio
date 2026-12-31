import { DatabaseSync } from 'node:sqlite'
import {
  randomBytes,
  randomUUID,
  scrypt,
  timingSafeEqual,
  createCipheriv,
  createDecipheriv,
} from 'node:crypto'
import { promisify } from 'node:util'
import { join } from 'node:path'
import { mkdirSync, readFileSync, writeFileSync, existsSync, chmodSync } from 'node:fs'
import { check } from './domain.mjs'
import { day } from './library.mjs'

export const roles = { maker: '制作', reviewer: '审核放行', admin: '管理员' }
export const defaults = {
  enabled: false,
  limit: 0,
  perUser: 0,
  costs: { text: 0, image: 0, video: 0 },
  models: {
    text: 'doubao-seed-2-2-turbo-261215',
    image: 'doubao-seedream-5-5-261028',
    video: 'doubao-seedance-2-6-261215',
  },
}
const money = (x) => Number.isFinite(x) && x >= 0 && x <= 1e6
const units = (x) => Math.ceil(x * 1e6)
const derive = (password, salt) =>
  promisify(scrypt)(password, salt, 64, { N: 65536, p: 2, r: 8, maxmem: 128 * 1024 * 1024 })
const validName = (name) => typeof name === 'string' && /^[a-zA-Z0-9_\u4e00-\u9fff-]{2,32}$/.test(name)
export class Accounts {
  constructor(root, allow = false) {
    mkdirSync(root, { recursive: true, mode: 0o700 })
    chmodSync(root, 0o700)
    this.root = root
    this.allow = allow
    this.sessions = new Map()
    this.db = new DatabaseSync(join(root, 'team.sqlite'))
    this.db.exec(
      'PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,name TEXT UNIQUE COLLATE NOCASE,salt BLOB,digest BLOB,role TEXT,cap REAL,disabled INTEGER DEFAULT 0);CREATE TABLE IF NOT EXISTS links(provider TEXT,subject TEXT,uid TEXT REFERENCES users(id),PRIMARY KEY(provider,subject));CREATE TABLE IF NOT EXISTS audit(time INTEGER,actor TEXT,operation TEXT,pid TEXT,status TEXT,detail TEXT);CREATE TABLE IF NOT EXISTS settings(id INTEGER PRIMARY KEY,policy TEXT,secret TEXT);CREATE TABLE IF NOT EXISTS spend(id TEXT PRIMARY KEY,date TEXT,uid TEXT,pid TEXT,kind TEXT,amount INTEGER,result TEXT);CREATE TABLE IF NOT EXISTS tickets(pid TEXT PRIMARY KEY,owner TEXT,rev INTEGER,report TEXT,signature TEXT,status TEXT,reviewer TEXT,note TEXT,time INTEGER);'
    )
  }
  first() {
    return !this.db.prepare('SELECT 1 FROM users LIMIT 1').get()
  }
  log(actor, operation, pid = '', status = 'ok', detail = '') {
    this.db
      .prepare('INSERT INTO audit VALUES (?,?,?,?,?,?)')
      .run(
        Date.now(),
        actor,
        String(operation).slice(0, 60),
        String(pid || '').slice(0, 40),
        status,
        String(detail).slice(0, 160)
      )
  }
  async add({ name, password, role, cap = null }, first = false) {
    check(
      validName(name) &&
        Object.hasOwn(roles, role) &&
        typeof password === 'string' &&
        password.length >= 12 &&
        password.length <= 128 &&
        password.trim().length >= 12,
      '账号需 2–32 个汉字、字母、数字或横线，密码需 12–128 位'
    )
    check(cap === null || money(cap), '请核对每日额度')
    const salt = randomBytes(16),
      digest = await derive(password, salt)
    check(!first || this.first(), '首位管理员已创建')
    check(!this.db.prepare('SELECT id FROM users WHERE name=?').get(name), '账号已存在')
    const id = randomUUID()
    this.db
      .prepare('INSERT INTO users(id,name,salt,digest,role,cap) VALUES(?,?,?,?,?,?)')
      .run(id, name, salt, digest, role, cap)
    return this.user(id)
  }
  user(id) {
    return this.db.prepare('SELECT id,name,role,cap,disabled FROM users WHERE id=?').get(id)
  }
  async login(name, password) {
    check(
      validName(name) && typeof password === 'string' && password.length <= 128,
      '账号或密码不正确',
      'LOGIN'
    )
    const row = this.db.prepare('SELECT * FROM users WHERE name=?').get(name)
    const hash = await derive(password, row?.salt || randomBytes(16))
    const ok = row && !row.disabled && timingSafeEqual(hash, row.digest)
    this.log(row?.id || 'guest', 'login', '', ok ? 'ok' : 'failed')
    check(ok, '账号或密码不正确', 'LOGIN')
    const token = randomBytes(32).toString('hex')
    this.sessions.set(token, { id: row.id, expires: Date.now() + 8 * 3600000 })
    return token
  }
  session(token) {
    const data = this.sessions.get(token)
    const user = data && data.expires > Date.now() && this.user(data.id)
    if (!user || user.disabled) {
      this.sessions.delete(token)
      return null
    }
    return user
  }
  changeUser(actor, { id, cap, disabled }) {
    const user = this.user(id)
    check(
      user && id !== actor.id && (cap == null || money(cap)) && typeof disabled === 'boolean',
      '不能停用当前账号，请检查人员和上限'
    )
    this.db.prepare('UPDATE users SET cap=?,disabled=? WHERE id=?').run(cap ?? null, +disabled, id)
    if (disabled) for (const [key, s] of this.sessions) if (s.id === id) this.sessions.delete(key)
  }
  policy() {
    const row = this.db.prepare('SELECT * FROM settings WHERE id=1').get()
    return { ...(row ? JSON.parse(row.policy) : defaults), keySet: !!row?.secret, allowed: this.allow }
  }
  configure({ enabled, limit, perUser, costs, models, key, clearKey }) {
    check(
      typeof enabled === 'boolean' && money(limit) && money(perUser) && costs && models,
      '请输入有效的每日总额和个人限额'
    )
    const config = { enabled, limit, perUser, models: {}, costs: {} }
    for (const kind of ['text', 'image', 'video']) {
      check(
        money(costs[kind]) &&
          typeof models[kind] === 'string' &&
          /^[a-zA-Z0-9._-]{2,100}$/.test(models[kind]),
        '请核对模型和单次预留费用'
      )
      config.costs[kind] = costs[kind]
      config.models[kind] = models[kind]
    }
    let secret = clearKey
      ? null
      : this.db.prepare('SELECT secret FROM settings WHERE id=1').get()?.secret || null
    if (key) {
      check(this.allow, '演练服务不保存模型密钥')
      check(
        typeof key === 'string' && key.length >= 12 && key.length <= 500 && !/\s/.test(key),
        '密钥格式不正确'
      )
      const path = join(this.root, '.vault')
      if (!existsSync(path)) writeFileSync(path, randomBytes(32), { flag: 'wx', mode: 0o600 })
      const iv = randomBytes(12),
        cipher = createCipheriv('aes-256-gcm', readFileSync(path), iv)
      secret = Buffer.concat([iv, cipher.update(key, 'utf8'), cipher.final(), cipher.getAuthTag()]).toString(
        'base64'
      )
    }
    if (enabled)
      check(
        this.allow && secret && limit > 0 && perUser > 0 && Object.values(config.costs).every((v) => v > 0),
        '本次启动禁止外部调用，或尚未设置密钥和完整费用上限'
      )
    this.db.prepare('INSERT OR REPLACE INTO settings VALUES(1,?,?)').run(JSON.stringify(config), secret)
  }
  secret() {
    const buf = Buffer.from(this.db.prepare('SELECT secret FROM settings WHERE id=1').get().secret, 'base64')
    const decipher = createDecipheriv(
      'aes-256-gcm',
      readFileSync(join(this.root, '.vault')),
      buf.subarray(0, 12)
    )
    decipher.setAuthTag(buf.subarray(-16))
    return Buffer.concat([decipher.update(buf.subarray(12, -16)), decipher.final()]).toString()
  }
  reserve(uid, pid, kind, n = 1) {
    const config = this.policy(),
      user = this.user(uid)
    check(config.enabled && this.allow && config.keySet && user && !user.disabled, '云端未启用', 'OFFLINE')
    check(Number.isSafeInteger(n) && n > 0 && Object.hasOwn(config.costs, kind), '用量无效')
    const amount = units(config.costs[kind] * n),
      id = randomUUID(),
      date = day()
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const used = this.db
        .prepare(
          'SELECT coalesce(sum(amount),0) total,coalesce(sum(CASE WHEN uid=? THEN amount ELSE 0 END),0) own FROM spend WHERE date=?'
        )
        .get(uid, date)
      check(
        amount > 0 &&
          used.total + amount <= units(config.limit) &&
          used.own + amount <= units(user.cap ?? config.perUser),
        '超过今日团队或个人费用上限',
        'BUDGET'
      )
      this.db
        .prepare("INSERT INTO spend VALUES(?,?,?,?,?,?,'reserved')")
        .run(id, date, uid, pid, kind, amount)
      this.log(uid, 'reserve.' + kind, pid, 'reserved', id + ' ¥' + amount / 1e6)
      this.db.exec('COMMIT')
      return id
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }
  finish(id, result) {
    this.db.prepare('UPDATE spend SET result=? WHERE id=?').run(result, id)
    const row = this.db.prepare('SELECT uid,pid,kind FROM spend WHERE id=?').get(id)
    if (row) this.log(row.uid, 'reserve.' + row.kind, row.pid, result, id)
  }
  dashboard() {
    return {
      policy: this.policy(),
      providers: ['飞书', '企业微信', '钉钉'],
      users: this.db
        .prepare(
          'SELECT u.id,name,role,cap,disabled,coalesce(sum(amount),0)/1000000.0 spent FROM users u LEFT JOIN spend ON u.id=uid AND date=? GROUP BY u.id ORDER BY u.rowid'
        )
        .all(day()),
      logs: this.db
        .prepare(
          'SELECT time,coalesce(name,actor) actor,operation,pid,status,detail FROM audit LEFT JOIN users ON users.id=actor ORDER BY audit.rowid DESC LIMIT 150'
        )
        .all(),
    }
  }
}
