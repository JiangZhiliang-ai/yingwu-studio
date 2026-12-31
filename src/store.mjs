import { DatabaseSync } from 'node:sqlite'
import { lstatSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { check, normalizeDoc } from './domain.mjs'

// A separate SQLite lease is released by the OS after a crash. Never reset the
// queue of another running window, even when launched from a second shell.
export class Store {
  constructor(home) {
    this.home = resolve(home)
    mkdirSync(this.home, { recursive: true, mode: 0o700 })
    this.lease = new DatabaseSync(join(this.home, 'session.lock'))
    try {
      this.lease.exec('BEGIN EXCLUSIVE')
    } catch (e) {
      this.lease.close()
      check(false, '此资料库已在另一个窗口中打开', 'BUSY')
    }
    try {
      this.initialize()
    } catch (error) {
      this.close()
      throw error
    }
  }
  initialize() {
    this.db = new DatabaseSync(join(this.home, 'studio.sqlite'))
    const version = this.db.prepare('PRAGMA user_version').get().user_version
    check(version <= 2, '需要更新应用才能打开这个资料库')
    this.db.exec(`
      PRAGMA journal_mode=WAL;
      PRAGMA foreign_keys=ON;
      PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS projects(
        id TEXT PRIMARY KEY, rev INTEGER NOT NULL, name TEXT NOT NULL,
        modified INTEGER NOT NULL, doc TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS jobs(
        id TEXT PRIMARY KEY, pid TEXT REFERENCES projects(id), kind TEXT NOT NULL,
        inputKey TEXT NOT NULL, rev INTEGER NOT NULL, status TEXT NOT NULL, message TEXT NOT NULL,
        started INTEGER NOT NULL, ended INTEGER
      );
      CREATE INDEX IF NOT EXISTS jobs_project ON jobs(pid,started);
      CREATE TABLE IF NOT EXISTS trash(pid TEXT PRIMARY KEY REFERENCES projects(id), removed INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value TEXT);
      CREATE TABLE IF NOT EXISTS history(
        pid TEXT REFERENCES projects(id),rev INTEGER, saved INTEGER, reason TEXT,
        snapshot TEXT NOT NULL, PRIMARY KEY(pid,rev)
      );
      CREATE TABLE IF NOT EXISTS inventory(
        pid TEXT REFERENCES projects(id),asset TEXT, payload TEXT NOT NULL,PRIMARY KEY(pid,asset)
      );
      CREATE TABLE IF NOT EXISTS request_options(
        id TEXT PRIMARY KEY REFERENCES jobs(id),options TEXT NOT NULL
      );
      PRAGMA user_version=2;`)
    // v1 stores only its current document. Never invent missing text history.
    this.tx(() => {
      const old = this.db
        .prepare(
          `SELECT p.* FROM projects p WHERE NOT EXISTS
       (SELECT 1 FROM history h WHERE h.pid=p.id AND h.rev=p.rev)`
        )
        .all()
      for (const row of old)
        this.snapshot(
          row.id,
          row.rev,
          normalizeDoc(JSON.parse(row.doc), row.id),
          '迁入当前版本',
          row.modified
        )
    })
    // A hard stop between publishing a directory and COMMIT rolls SQLite
    // back to running. Quarantine only this job's uncommitted output.
    for (const job of this.db
      .prepare(
        `SELECT j.* FROM jobs j
      WHERE j.status='running' AND j.kind!='ocr'
      AND NOT EXISTS (SELECT 1 FROM inventory i WHERE i.pid=j.pid AND i.asset=j.id)`
      )
      .all()) {
      if (!/^[a-f0-9-]{36}$/.test(job.id) || !Number.isSafeInteger(job.rev)) continue
      const base = this.dir(job.pid)
      const source = join(base, this.artifactDir(job)),
        pending = join(base, '.interrupted-' + job.id)
      if (
        lstatSync(source, { throwIfNoEntry: false })?.isDirectory() &&
        !lstatSync(pending, { throwIfNoEntry: false })
      )
        renameSync(source, pending)
    }
    this.db
      .prepare(
        "UPDATE jobs SET status='interrupted',message='上次运行中断，可重新执行',ended=? WHERE status IN ('queued','running')"
      )
      .run(Date.now())
    for (const p of this.list()) {
      const dir = this.dir(p.id)
      for (const entry of readdirSync(dir))
        if (/^\.work-[a-f0-9-]{36}$/.test(entry)) rmSync(join(dir, entry), { recursive: true, force: true })
    }
  }
  artifactDir({ kind, rev, id }) {
    return kind === 'export' ? '作品包-v' + rev + '-' + id : id
  }
  dir(id) {
    check(typeof id === 'string' && /^[a-f0-9-]{36}$/.test(id), '项目编号无效')
    const dir = join(this.home, 'projects', id)
    mkdirSync(dir, { recursive: true })
    return dir
  }
  tx(body) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const out = body()
      this.db.exec('COMMIT')
      return out
    } catch (err) {
      if (this.db.isTransaction) this.db.exec('ROLLBACK')
      throw err
    }
  }
  close() {
    try {
      this.db?.close()
    } finally {
      this.lease.close()
    }
  }
  list() {
    return this.db
      .prepare(
        'SELECT id,rev,name,modified FROM projects WHERE id NOT IN (SELECT pid FROM trash) ORDER BY modified DESC,rowid DESC'
      )
      .all()
  }
  last() {
    const id = this.db.prepare("SELECT value FROM settings WHERE key='active'").get()?.value
    return this.list().find((p) => p.id === id)?.id
  }
  trashList() {
    return this.db
      .prepare('SELECT id,name,removed FROM projects JOIN trash ON pid=id ORDER BY removed DESC')
      .all()
  }
  recycle(id, restore = false) {
    if (restore)
      check(this.db.prepare('DELETE FROM trash WHERE pid=?').run(id).changes === 1, '项目不在回收站')
    else this.db.prepare('INSERT INTO trash VALUES (?,?)').run(id, Date.now())
  }
  activate(id) {
    this.db.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES('active',?)").run(id)
  }
  insert(id, doc) {
    this.tx(() => {
      this.db
        .prepare('INSERT INTO projects VALUES (?,1,?,?,?)')
        .run(id, doc.product.name, Date.now(), JSON.stringify(doc))
      this.snapshot(id, 1, doc, '新建项目')
      this.activate(id)
    })
  }
  read(id, expected) {
    const data = this.db
      .prepare('SELECT rev,doc FROM projects WHERE id=? AND id NOT IN (SELECT pid FROM trash)')
      .get(id)
    check(data, '项目不存在', 'MISSING')
    if (expected !== undefined) check(expected === data.rev, '资料已有新版本，请刷新后再操作', 'CONFLICT')
    return { id, rev: data.rev, doc: normalizeDoc(JSON.parse(data.doc), id) }
  }
  snapshot(id, rev, d, reason, saved = Date.now()) {
    // Store immutable outputs once. Versions only reference their IDs.
    const { artifacts, ...fields } = d
    const put = this.db.prepare('INSERT OR IGNORE INTO inventory VALUES(?,?,?)')
    const existing = new Set(
      this.db
        .prepare('SELECT asset FROM inventory WHERE pid=?')
        .all(id)
        .map((a) => a.asset)
    )
    const keys = artifacts.map((item) => {
      if (!existing.has(item.id)) put.run(id, item.id, JSON.stringify(item))
      return item.id
    })
    this.db
      .prepare('INSERT INTO history VALUES (?,?,?,?,?)')
      .run(id, rev, saved, reason, JSON.stringify({ ...fields, artifacts: keys }))
  }
  versions(id, { before = Number.MAX_SAFE_INTEGER, limit = 50 } = {}) {
    check(
      Number.isSafeInteger(before) && Number.isInteger(limit) && limit > 0 && limit <= 200,
      '版本分页参数无效'
    )
    return this.db
      .prepare(
        `SELECT rev,saved,reason,json_extract(snapshot,'$.product.name') AS name,
    json_extract(snapshot,'$.platform') AS platform, json_extract(snapshot,'$.selected') AS selected,
    json_array_length(snapshot,'$.shots') AS shotCount
    FROM history WHERE pid=? AND rev<? ORDER BY rev DESC LIMIT ?`
      )
      .all(id, before, limit)
  }
  at(id, rev) {
    check(Number.isSafeInteger(rev) && rev > 0, '缺少历史版本号')
    const record = this.db.prepare('SELECT snapshot FROM history WHERE pid=? AND rev=?').get(id, rev)
    check(record, '该项目没有此版本', 'MISSING')
    const d = JSON.parse(record.snapshot)
    const get = this.db.prepare('SELECT payload FROM inventory WHERE pid=? AND asset=?')
    d.artifacts = d.artifacts.map((key) => {
      const row = get.get(id, key)
      check(row, '历史作品信息不完整', 'MISSING')
      return JSON.parse(row.payload)
    })
    return normalizeDoc(d, id)
  }
  save({ id, doc, rev }, reason = '编辑') {
    if (!this.db.isTransaction) return this.tx(() => this.save({ id, doc, rev }, reason))
    const r = this.db
      .prepare(
        'UPDATE projects SET rev=rev+1,name=?,modified=?,doc=? WHERE id=? AND rev=? AND id NOT IN (SELECT pid FROM trash)'
      )
      .run(doc.product.name, Date.now(), JSON.stringify(doc), id, rev)
    check(r.changes === 1, '资料已有新版本，请刷新后再操作', 'CONFLICT')
    this.snapshot(id, rev + 1, doc, reason)
  }
  options(id) {
    const row = this.db.prepare('SELECT options FROM request_options WHERE id=?').get(id)
    return row ? JSON.parse(row.options) : {}
  }
  createJob({ id, pid, kind, inputKey, rev, refresh }) {
    this.db
      .prepare("INSERT INTO jobs VALUES(?,?,?,?,?,'queued','',?,NULL)")
      .run(id, pid, kind, inputKey, rev, Date.now())
    if (refresh) this.db.prepare('INSERT INTO request_options VALUES(?,?)').run(id, JSON.stringify(refresh))
  }
  status(id, status, message = '') {
    this.db
      .prepare('UPDATE jobs SET status=?,message=?,ended=? WHERE id=?')
      .run(status, message, status === 'running' ? null : Date.now(), id)
  }
  jobs(pid) {
    return (
      this.db
        // A slow job must stay visible and cancellable even if a succession
        // of short-lived queued jobs fills the history while it is running.
        .prepare(
          `SELECT * FROM jobs WHERE rowid IN (
        SELECT rowid FROM jobs WHERE pid=?
        ORDER BY status IN ('running','queued') DESC, started DESC,rowid DESC LIMIT 40
      ) ORDER BY started DESC,rowid DESC`
        )
        .all(pid)
    )
  }
  job(id) {
    return this.db.prepare('SELECT * FROM jobs WHERE id=?').get(id)
  }
}
