import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { existsSync, renameSync, rmSync } from 'node:fs'
import { current, check, keyFor, tasks, validateTask, stamp, patchDoc } from './domain.mjs'
import { execute } from './pipeline.mjs'
import { motionPlan, requireMotion } from './motion-plan.mjs'

// Different projects can run concurrently. Jobs keep snapshots, never a
// mutable pointer to the editor. Status changes don't advance document revision.
export class Queue {
  constructor(store, executor = execute, meter) {
    this.meter = meter
    this.store = store
    this.executor = executor
    this.running = new Map()
    this.waiting = []
    this.live = new Map()
  }
  submit(row, kind, refresh = {}) {
    check(refresh && typeof refresh === 'object' && !Array.isArray(refresh), '重做参数无效')
    const motion = kind === 'video' && (row.doc.videoEngine || process.env.STUDIO_DRAMA_VIDEO) === 'motion'
    if (kind === 'video' && row.doc.assist?.video)
      check(!Object.hasOwn(refresh, 'shots'), '空景模式只支持整片生成，单镜重做请选择本机运镜')
    for (const field of Object.keys(refresh)) {
      if (kind === 'storyboard' && field === 'count')
        check(Number.isInteger(refresh.count) && refresh.count >= 1 && refresh.count <= 9, '镜头数量不正确')
      else if (kind === 'storyboard' && field === 'coverOnly')
        check(
          refresh.coverOnly === true && row.doc.selected && Number.isInteger(refresh.count),
          '初稿需要一张已选主图'
        )
      else if (kind === 'image' && field === 'image')
        check(typeof refresh.image === 'boolean', '重做图片参数无效')
      else if (motion && field === 'prepareMotion')
        check(
          typeof refresh.prepareMotion === 'string' && /^[a-f0-9]{64}$/.test(refresh.prepareMotion),
          '请核对动态背景方案'
        )
      else if (kind === 'video' && field === 'shots') {
        check(
          Array.isArray(refresh.shots) &&
            refresh.shots.length <= 9 &&
            refresh.shots.every((i) => Number.isInteger(i) && i >= 0 && i < row.doc.shots.length),
          '重做镜头编号有误'
        )
      } else check(false, '该任务不支持此重做参数')
    }
    validateTask(kind, row.doc)
    if (kind === 'storyboard')
      check(row.doc.draft.trim() && row.doc.artifacts.some((a) => a.kind === 'image'), '请先准备图片和文案')
    this.guard?.(row, kind)
    if (motion) requireMotion(motionPlan(row.doc, this.store.dir(row.id)), refresh.prepareMotion)
    const inputKey = keyFor(kind, row.doc)
    // Two reviews can have the same editor snapshot but wait for different
    // renders. Bind the render before comparing against already queued work.
    const videoKey = kind === 'check' ? keyFor('video', row.doc) : null
    const videoDependency = videoKey
      ? [...this.live.values()].findLast(
          (t) =>
            !t.controller.signal.aborted &&
            t.job.pid === row.id &&
            t.job.kind === 'video' &&
            t.job.inputKey === videoKey
        )?.job.id
      : undefined
    for (const item of this.live.values()) {
      if (
        !item.controller.signal.aborted &&
        item.job.videoDependency === videoDependency &&
        item.job.pid === row.id &&
        item.job.kind === kind &&
        item.job.inputKey === inputKey &&
        stamp(item.job.refresh) === stamp(refresh)
      )
        return item.job.id
    }
    check(!this.closing && this.live.size < 12, '队列已满，请等候现有任务完成')
    const job = {
      id: randomUUID(),
      kind,
      pid: row.id,
      inputKey,
      rev: row.rev,
      refresh: structuredClone(refresh),
    }
    if (videoDependency) job.videoDependency = videoDependency
    this.store.tx(() => this.store.createJob(job))
    const item = { job, doc: row.doc, controller: new AbortController(), progress: 0 }
    this.live.set(job.id, item)
    this.waiting.push(item)
    this.pump()
    return job.id
  }
  jobs(pid) {
    return this.store
      .jobs(pid)
      .map((j) => ({ ...j, progress: this.live.get(j.id)?.progress ?? (j.status === 'done' ? 1 : 0) }))
  }
  allJobs() {
    return this.store.db
      .prepare(
        `SELECT j.*, p.name AS projectName FROM jobs j
      JOIN projects p ON j.pid=p.id LEFT JOIN trash t ON t.pid=j.pid WHERE t.pid IS NULL
      ORDER BY j.status IN ('running','queued') DESC, j.started DESC, j.rowid DESC LIMIT 60`
      )
      .all()
      .map((j) => ({ ...j, progress: this.live.get(j.id)?.progress ?? (j.status === 'done' ? 1 : 0) }))
  }
  retry(row, id) {
    const j = this.store.job(id)
    check(j?.pid === row.id && ['failed', 'cancelled', 'interrupted'].includes(j.status), '该任务无法重试')
    check(j.inputKey === keyFor(j.kind, row.doc), '输入已改变，请在对应页面发起新任务', 'STALE')
    return this.submit(row, j.kind, this.store.options(id))
  }
  cancel(pid, id) {
    const item = this.live.get(id)
    check(item && item.job.pid === pid, '该任务已结束')
    item.controller.abort()
    if (this.waiting.includes(item)) {
      this.waiting = this.waiting.filter((x) => x !== item)
      this.store.status(id, 'cancelled', '已取消')
      this.live.delete(id)
      item.after?.()
    }
  }
  pump() {
    while (!this.closing && this.running.size < 3) {
      const i = this.waiting.findIndex((x) => !this.running.has(x.job.pid))
      if (i < 0) return
      const [item] = this.waiting.splice(i, 1)
      const { pid, id } = item.job
      const work = this.run(item).finally(() => {
        this.live.delete(id)
        this.running.delete(pid)
        if (!this.closing) item.after?.()
        this.pump()
      })
      this.running.set(pid, work)
    }
  }
  async run(item) {
    const { job, doc, controller } = item,
      { signal } = controller
    const { pid, id, kind, rev } = job
    let stage, published
    try {
      this.store.status(id, 'running')
      this.guard?.(this.store.read(pid), kind, job)
      const base = this.store.dir(pid)
      stage = join(base, '.work-' + id)
      if (job.videoDependency) {
        const requested = this.store.read(pid).doc.artifacts.find((a) => a.id === job.videoDependency)
        check(requested, '待检查的成片没有合成成功，请先处理视频任务')
        if (!doc.artifacts.some((a) => a.id === requested.id)) doc.artifacts.unshift(requested)
        delete job.videoDependency
        job.inputKey = keyFor('check', doc)
        this.store.db.prepare('UPDATE jobs SET inputKey=? WHERE id=?').run(job.inputKey, id)
      }
      if (kind === 'export') {
        // Keep the submitted files and report unchanged, but never publish a
        // known defective file if its inspection finished while awaiting export.
        const checks = this.store.read(pid).doc.artifacts.filter((a) => a.kind === 'check')
        const snapshot = {
          ...doc,
          artifacts: [...checks, ...doc.artifacts.filter((a) => a.kind !== 'check')],
        }
        validateTask(kind, snapshot)
        check(
          current(snapshot, 'check')?.id === current(doc, 'check')?.id,
          '已有新的检查报告，请重新核对后导出',
          'STALE'
        )
      }
      const { inputKey } = job
      const perform = () =>
        this.executor({
          job,
          doc,
          base,
          stage,
          signal,
          progress: (p) => {
            item.progress = Math.min(0.99, Math.max(0, Number(p) || 0))
          },
        })
      const result = this.meter
        ? await this.meter.track({ id: pid, rev, doc }, kind, perform, id)
        : await perform()
      signal.throwIfAborted()
      const row = this.store.read(pid),
        d = row.doc
      let note = '',
        selected = true
      const keyMatches = keyFor(kind, d) === inputKey
      const dir = this.store.artifactDir(job)
      const editorial = kind === 'compose' || kind === 'storyboard'
      if (editorial) {
        if (kind === 'storyboard') check(result.shots?.length, '未生成有效分镜')
        else check(result.draft?.trim() || result.choices?.length === 3, '未生成有效文案')
        const candidate = { id, kind, created: Date.now(), ...result }
        d.candidates = [candidate, ...(d.candidates || [])]
        if (keyMatches && !result.choices) {
          if (kind === 'compose') {
            patchDoc(d, { draft: result.draft })
            d.copyOrigin = { engine: result.engine, model: result.model }
          } else {
            patchDoc(d, { shots: result.shots })
            d.board = {
              engine: result.engine,
              mode: result.mode,
              warnings: result.warnings,
              preflight: result.preflight,
            }
          }
        } else
          note = result.choices?.some((c) => c.result === '未完成审核')
            ? '候选稿未完成审核，请重新生成'
            : result.choices
              ? '三版文案已检查，请在候选稿中选择'
              : '编辑已变化，结果保存在候选稿中'
      } else if (kind === 'ocr') {
        const asset = d.assets.find((a) => a.id === doc.assetId)
        if (result.warning) {
          note = result.warning
          if (asset) asset.ocrNotice = note
        } else if (asset && asset.ocr === doc.ocr) {
          delete asset.ocrNotice
          asset.ocr = result.text
          if (d.assetId === doc.assetId) d.ocr = result.text
          else note = '文字已保存到提交时的素材'
        } else note = '识别期间文字已修改，已保留手动输入'
      } else {
        const { filename, ...metadata } = result
        const file = filename ? join(dir, filename) : dir
        if (kind === 'cutout') {
          const asset = d.assets.find((a) => a.id === doc.assetId)
          if (asset && asset.cut === doc.cut) asset.cut = file
          if (keyMatches) d.cut = file
        }
        if (kind === 'image') {
          selected = keyMatches && d.selected === doc.selected
          if (selected) {
            if (result.automaticCut && d.assetId === doc.assetId && !d.cut) {
              d.cut = join(dir, '自动提取主体.png')
              d.assets.find((a) => a.id === d.assetId).cut = d.cut
            }
            d.selected = id
            d.pendingImage = false
          }
        }
        const artifact = {
          id,
          kind,
          key: inputKey,
          rev,
          created: Date.now(),
          file,
          label: tasks[kind],
          assetId: doc.assetId,
          ...(kind === 'image'
            ? { productSnapshot: doc.product, creative: doc.creative, platform: doc.platform }
            : {}),
          ...metadata,
        }
        d.artifacts.unshift(artifact)
        if (!keyMatches || !selected) note = '已保留提交时的版本，当前编辑未被覆盖'
      }
      if (kind === 'export' || kind === 'check')
        check(keyFor(kind, doc) === inputKey, '词库已更新，请重新检查后再导出', 'STALE')
      if (kind === 'export') this.guard?.(row, kind, job)
      if (result.fallback) note = result.fallback
      if (result.report?.semantic?.status === 'failed') note = '未完成审核，请重新检查'
      // Do all fallible database writes before exposing the directory. A
      // failed rename rolls the transaction back, including the history row.
      this.store.tx(() => {
        this.store.save(row, tasks[kind])
        this.store.status(id, 'done', note)
        if (kind !== 'ocr' && !editorial) {
          const dest = join(base, dir)
          check(!existsSync(dest), '交付目录已存在，未覆盖原文件')
          renameSync(stage, dest)
          published = dest
        }
      })
    } catch (error) {
      // A commit can still fail after the rename, e.g. on a full volume.
      if (published && this.store.job(id)?.status !== 'done') renameSync(published, stage)
      const status = this.closing ? 'interrupted' : signal.aborted ? 'cancelled' : 'failed'
      const message =
        status === 'cancelled'
          ? '已取消'
          : status === 'interrupted'
            ? '上次运行中断，可重新执行'
            : String(error.stderr?.trim() || error.message || '执行失败').slice(0, 360)
      this.store.status(id, status, message)
    } finally {
      if (stage) {
        try {
          rmSync(stage, { recursive: true, force: true })
        } catch {
          // Keep the original result. Store.initialize retries stale stages.
          this.store.db
            .prepare('UPDATE jobs SET message=message||? WHERE id=?')
            .run(' 临时目录清理未完成，将在重新打开时重试', id)
        }
      }
    }
  }
  async idle() {
    while (this.running.size) await Promise.all(this.running.values())
  }
  async close() {
    this.closing = true
    for (const item of this.live.values()) {
      item.controller.abort()
      if (this.waiting.includes(item))
        this.store.status(item.job.id, 'interrupted', '上次运行中断，可重新执行')
    }
    this.waiting = []
    await this.idle()
    this.live.clear()
  }
}
