import { join, dirname, relative, sep } from 'node:path'
import { Studio } from './studio.mjs'
import { execute } from './pipeline.mjs'
import { current, keyFor, check, validateTask, dirtyStyle, referenced } from './domain.mjs'
import { voiceReview } from './voice-review.mjs'
import { Ark } from './ark.mjs'

export const ensure = (ok) => check(ok, '当前账号无权进行此操作，或申请已失效', 'DENIED')
const readOps = [
  'boot',
  'list',
  'get',
  'open',
  'poll',
  'versions',
  'version',
  'compare',
  'usage',
  'trashList',
  'models',
]
const reviewActions = ['reviewHit', 'confirmImage', 'reviewVoice']
const local = {
  imageEngine: ['local', 'diffusion'],
  posterEngine: ['local'],
  storyEngine: ['local'],
  videoEngine: ['local', 'motion'],
}
export class TeamSpace {
  constructor(accounts, { demo = true, request } = {}) {
    this.a = accounts
    this.db = accounts.db
    this.demo = demo
    this.request = request
    this.db.exec('CREATE TABLE IF NOT EXISTS runtime(id INTEGER PRIMARY KEY,demo INTEGER NOT NULL)')
    this.db.prepare('INSERT OR IGNORE INTO runtime VALUES (1,?)').run(+demo)
    check(
      this.db.prepare('SELECT demo FROM runtime WHERE id=1').get().demo === +demo,
      '演练和正式服务须使用不同的资料目录'
    )
    this.studios = new Map()
  }
  async close() {
    await Promise.all([...this.studios.values()].map((s) => s.close()))
  }
  studio(uid) {
    if (!this.studios.has(uid)) {
      const u = this.a.user(uid)
      ensure(u && u.role !== 'reviewer')
      const s = new Studio(join(this.a.root, 'members', uid), async (ctx) => {
        const { pid, kind, id } = ctx.job
        const cloud = new Ark(this.a, uid, pid, {
          request: this.request,
          demo: this.demo,
          guard: () => {
            ensure(!s.store.read(pid).doc.unreleased && !this.a.user(uid).disabled)
          },
        })
        return execute({ ...ctx, cloud })
      })
      s.team = true
      s.queue.guard = (row, kind, job) => {
        ensure(!this.a.user(uid).disabled)
        if (kind === 'export') {
          const t = this.ticket(uid, row)
          ensure(
            t?.status === 'approved' &&
              t.rev === row.rev &&
              t.reviewer !== uid &&
              (!job || job.rev === row.rev)
          )
        }
      }
      const status = s.store.status.bind(s.store)
      s.store.status = (id, state, msg) => {
        status(id, state, msg)
        const j = s.store.job(id)
        this.a.log(uid, 'task.' + j.kind, j.pid, state, id)
      }
      this.studios.set(uid, s)
    }
    return this.studios.get(uid)
  }
  ticket(uid, row) {
    const t = this.db.prepare('SELECT * FROM tickets WHERE pid=? AND owner=?').get(row.id, uid)
    const d = row.doc
    if (d.assist?.check && current(d, 'check')?.report.semantic?.status !== (this.demo ? 'demo' : 'done'))
      return null
    if (!t || dirtyStyle(d) || current(d, 'check')?.id !== t.report || keyFor('export', d) !== t.signature)
      return null
    if (t.rev === row.rev) return t
    const pack = current(d, 'export')
    return t.status === 'approved' && pack?.rev === t.rev && row.rev === t.rev + 1 ? t : null
  }
  setTicket(uid, row, status, by, note = '') {
    const report = current(row.doc, 'check')
    check(
      !dirtyStyle(row.doc) &&
        report &&
        !report.report.missing?.length &&
        report.report.semantic?.status !== 'failed',
      '请先补全资料并完成当前版本的检查'
    )
    if (row.doc.assist?.check)
      check(report.report.semantic?.status === (this.demo ? 'demo' : 'done'), '请重新完成当前模式的语义审核')
    check(typeof note === 'string' && note.length <= 500, '审核意见最多 500 字')
    this.db
      .prepare('INSERT OR REPLACE INTO tickets VALUES(?,?,?,?,?,?,?,?,?)')
      .run(row.id, uid, row.rev, report.id, keyFor('export', row.doc), status, by, note, Date.now())
  }
  inbox(user) {
    ensure(user.role !== 'maker')
    const list = []
    for (const t of this.db
      .prepare("SELECT * FROM tickets WHERE owner!=? AND status IN ('pending','approved') ORDER BY time DESC")
      .all(user.id)) {
      const maker = this.a.user(t.owner)
      if (!maker || maker.disabled) continue
      const studio = this.studio(t.owner)
      if (!studio.store.list().some((x) => x.id === t.pid)) continue
      const row = studio.store.read(t.pid)
      if (this.ticket(t.owner, row))
        list.push({
          id: t.pid,
          name: row.doc.product.name,
          maker: maker.name,
          owner: t.owner,
          status: t.status,
          rev: row.rev,
          time: t.time,
        })
    }
    return list
  }
  access(user, uid, id) {
    if (uid === user.id) {
      ensure(user.role !== 'reviewer')
      return this.studio(uid)
    }
    ensure(user.role !== 'maker')
    ensure(!this.a.user(uid)?.disabled)
    const s = this.studio(uid)
    const ticket = this.ticket(uid, s.store.read(id))
    ensure(ticket && ['pending', 'approved'].includes(ticket.status))
    return s
  }
  async rpc(user, op, p, origin) {
    const uid = p.owner || user.id,
      foreign = uid !== user.id
    if (op === 'inbox') return this.inbox(user)
    if (['dashboard', 'addUser', 'changeUser', 'configure'].includes(op)) {
      ensure(user.role === 'admin')
      if (op === 'addUser') await this.a.add(p)
      if (op === 'changeUser') this.a.changeUser(user, p)
      if (op === 'configure') this.a.configure(p)
      return this.a.dashboard()
    }
    const s = this.access(user, uid, p.id)
    if (foreign) ensure(['get', 'approve', 'reject', 'action'].includes(op))
    else
      ensure(
        [
          ...readOps,
          'create',
          'run',
          'firstDraft',
          'change',
          'action',
          'erase',
          'removeProject',
          'removeAsset',
          'recover',
          'cancel',
          'retry',
          'addAsset',
          'restore',
          'configureModels',
          'submitReview',
          'withdraw',
        ].includes(op)
      )
    if (op === 'action') ensure(foreign === reviewActions.includes(p.action))
    if (op === 'usage') ensure(!!p.id)
    if (op === 'change' || op === 'configureModels') {
      for (const [k, choices] of Object.entries(local))
        if (p.patch?.[k] != null) ensure(choices.includes(p.patch[k]))
    }
    let result
    const decision = ['approve', 'reject', 'submitReview', 'withdraw'].includes(op)
    if (decision || (foreign && op === 'action')) {
      const row = s.store.read(p.id, p.rev)
      check(Number.isSafeInteger(p.rev), '请刷新项目版本')
      check(![...s.queue.live.values()].some((x) => x.job.pid === p.id), '请等待项目任务完成')
      const t = this.ticket(uid, row)
      if (op === 'submitReview') this.setTicket(uid, row, 'pending', null)
      else if (op === 'withdraw') {
        ensure(t)
        this.db.prepare('DELETE FROM tickets WHERE pid=? AND owner=?').run(row.id, uid)
      } else if (op === 'approve') {
        ensure(foreign && t?.status === 'pending')
        validateTask('export', row.doc)
        check(!voiceReview(row.doc)?.pending, '请先逐镜试听并核对口播差异', 'REVIEW_REQUIRED')
        this.setTicket(uid, row, 'approved', user.id, p.note)
      } else if (op === 'reject') {
        ensure(foreign && t && p.note?.trim())
        this.setTicket(uid, row, 'returned', user.id, p.note)
      } else {
        ensure(foreign && t?.status === 'pending')
        await s.action(row.doc, p)
        ensure(this.ticket(uid, s.store.read(row.id, row.rev))?.status === 'pending')
        s.store.save(row, '审核员核实 · ' + user.name)
        const next = s.store.read(row.id)
        if (current(next.doc, 'check')) this.setTicket(uid, next, 'pending', user.id)
        else this.db.prepare('DELETE FROM tickets WHERE pid=?').run(row.id)
      }
      result = s.view(p.id)
    } else {
      if (op === 'run' || op === 'retry') {
        const kind = op === 'retry' ? s.store.job(p.jobId)?.kind : p.kind
        if (kind === 'export') ensure(this.ticket(uid, s.store.read(p.id, p.rev))?.status === 'approved')
      }
      if (op === 'create') ensure(p.file && !p.sample)
      result = await s.dispatch(op, p)
      if (op === 'removeProject')
        this.db.prepare('DELETE FROM tickets WHERE pid=? AND owner=?').run(p.id, uid)
    }
    if (!result?.doc) return result
    const row = s.store.read(result.id)
    const ticket = this.ticket(uid, row)
    if (foreign) {
      ensure(op === 'reject' || ticket || op === 'action')
      result.projects = []
      result.doc.candidates = []
      result.jobs = []
      result.allJobs = []
      result.draftFlow = null
      const used = referenced(row.doc)
      for (const image of result.images) {
        delete image.captionPreview
        delete image.plainPreview
      }
      result.images = result.images.filter((x) => used.includes(x.id))
      result.artifacts = result.artifacts.filter(
        (x) => used.includes(x.id) || [result.reportId, result.videoId].includes(x.id)
      )
    }
    result.team = {
      owner: uid,
      role: user.role,
      name: user.name,
      demo: this.demo,
      ticket,
      foreign,
      policy: this.a.policy().enabled,
    }
    if (!ticket || ticket.status !== 'approved' || foreign || result.pack?.rev !== ticket.rev)
      result.pack = null
    result.artifacts = result.artifacts.filter((x) => x.kind !== 'export' || x.id === result.pack?.id)
    if (op === 'version') result.pack = null
    if (result.rev !== row.rev && !foreign && op !== 'version') result.team.ticket = null
    // Only mapped project-relative paths can be presented to the HTTP client.
    const root = join(s.store.home, 'projects')
    const rewrite = (obj) => {
      if (!obj || typeof obj !== 'object') return
      if (obj.path && obj.url?.startsWith('file:')) {
        const parts = relative(root, obj.path).split(sep)
        ensure(parts.length > 1 && !parts.includes('..'))
        const media = origin + '/media/' + uid + '/' + parts.map(encodeURIComponent).join('/')
        obj.url = media
        obj.path =
          obj.kind === 'export' ? origin + '/download/' + uid + '/' + obj.id + '/' + result.id : media
      }
      for (const v of Object.values(obj)) rewrite(v)
    }
    for (const item of result.projects)
      item.source.path = join(root, item.id, s.store.read(item.id).doc.assets[0].file)
    rewrite(result)
    return result
  }
  media(user, uid, pid, name) {
    const s = this.access(user, uid, pid)
    const d = s.store.read(pid).doc
    const allowed = new Set(d.assets.flatMap((a) => [a.file, a.cut]).filter(Boolean))
    const used = new Set([...referenced(d), current(d, 'check')?.id, current(d, 'video')?.id])
    for (const a of d.artifacts) {
      if (a.kind === 'export' || (uid !== user.id && !used.has(a.id))) continue
      allowed.add(a.file)
      if (uid === user.id)
        for (const file of a.previewFiles || []) if (file) allowed.add(join(dirname(a.file), file))
      if (a.gridName) allowed.add(join(dirname(a.file), a.gridName))
      if (a.directory)
        for (const pair of a.frames || [])
          for (const key of ['first', 'last']) allowed.add(join(dirname(a.file), a.directory, pair[key]))
      for (const item of a.report?.samples || [])
        if (item.evidenceFile) allowed.add(join(dirname(a.file), item.evidenceFile))
    }
    ensure(allowed.has(name))
    return join(s.store.dir(pid), name)
  }
  pack(user, uid, pid, id) {
    ensure(user.id === uid)
    const s = this.access(user, uid, pid)
    const row = s.store.read(pid),
      p = current(row.doc, 'export'),
      t = this.ticket(uid, row)
    ensure(t?.status === 'approved' && t.reviewer !== uid && p && p.id === id && p.rev === t.rev)
    validateTask('export', row.doc)
    ensure(
      p.files.every((f) => typeof f === 'string' && /^[^./\\-][^/\\]*\.(txt|mp4|json|png|jpe?g)$/.test(f))
    )
    return { dir: join(s.store.dir(pid), p.file), files: p.files, ticket: t }
  }
}
