import { showcase, sampleSource, sampleImage } from './samples.mjs'
import { eraseSubject } from './erase.mjs'
import { labelImage } from '../media/disclosure.mjs'
import { motionPlan } from './motion-plan.mjs'
import { contentId } from './render-cache.mjs'
import { reviewVoice, voiceReview } from './voice-review.mjs'
import { randomUUID } from 'node:crypto'
import { copyFileSync, existsSync, rmSync, statSync } from 'node:fs'
import { join, basename, extname, dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
import sharp from 'sharp'
import { personal } from './library.mjs'
import { Store } from './store.mjs'
import { Meter, routes, availability } from './models.mjs'
import { categories, effectOptions } from '../content/cosmetics.mjs'
import { issuesFor, referenced, stamp, wordReview, reviewHit } from './domain.mjs'
import { Queue } from './queue.mjs'
import {
  check,
  copyBase,
  copyChanged,
  current,
  delivery,
  dirtyStyle,
  fixHit,
  imageOf,
  makeDoc,
  patchDoc,
  platforms,
  scenes,
  tasks,
} from './domain.mjs'
import { dictionaryVersion } from '../content/dictionary.mjs'
import { splitCaptions } from '../content/index.mjs'
import { engines, campaign } from './engines.mjs'

const root = join(import.meta.dirname, '..')
export class Studio {
  constructor(home = process.env.STUDIO_HOME || personal, executor) {
    this.store = new Store(home)
    this.drafts = new Map()
    this.meter = new Meter(this.store)
    this.queue = new Queue(this.store, executor, this.meter)
  }
  async close() {
    await this.queue.close()
    this.store.close()
  }
  async create({ sample, file, name, label }) {
    check(sample === true || typeof file === 'string', '请先选取商品图片')
    const id = randomUUID(),
      dir = this.store.dir(id),
      src = sample ? join(root, 'assets/mori.png') : file
    try {
      const d = makeDoc(name || basename(src, extname(src)).slice(0, 60), !!sample)
      if (label !== undefined) {
        check(typeof label === 'string' && label.trim() && label.length <= 120, '素材名称无效')
        d.assets[0].label = label.trim()
      }
      const info = statSync(src)
      check(info.isFile() && info.size <= 50 * 1024 * 1024, '请选择 50 MB 以内的图片')
      if (sample) {
        copyFileSync(src, join(dir, d.source))
        const captions = ['一口鲜橙，气泡绽放', '把海风装进夏天', 'MORI 鲜橙气泡水']
        for (const [j, scene] of ['orange', 'beach', 'garden'].entries()) {
          const aid = randomUUID(),
            file = scene + '.png'
          const labelId = await labelImage(join(dir, file), {
            source: join(root, 'assets', file),
            sample: true,
          })
          d.artifacts.push({
            id: aid,
            kind: 'image',
            label: scenes[scene],
            labelId,
            file,
            style: { ...d.style, scene },
            sample: true,
            assetId: 'main',
            productSnapshot: { ...d.product },
            created: Date.now(),
            rev: 1,
          })
          d.shots.push({ imageId: aid, seconds: 3, caption: captions[j] })
        }
        d.selected = d.artifacts[0].id
      } else {
        await this.importImage(src, join(dir, d.source))
        d.style.scene = 'beach'
      }
      d.copyBase = copyBase(d)
      this.store.insert(id, d)
    } catch (e) {
      rmSync(dir, { recursive: true, force: true })
      if (e.code === 'INVALID') throw e
      throw new Error('不能导入该图片，请检查文件格式、读取权限和剩余空间。' + e.message.slice(0, 90))
    }
    return this.view(id)
  }
  // One ready-to-edit project per example product. Runs on first launch, and on
  // request in an existing library, where examples already present are kept.
  async showcase() {
    let first
    const present = new Set(this.store.list().map((p) => p.name))
    for (const item of [...showcase].reverse()) {
      if (present.has(item.product.name)) continue
      const id = randomUUID(),
        dir = this.store.dir(id),
        d = makeDoc(item.product.name, false)
      copyFileSync(sampleSource(item.id), join(dir, d.source))
      Object.assign(d, {
        sample: true,
        product: { ...item.product },
        platform: item.platform,
        draft: item.draft,
      })
      d.style.scene = item.shots[0][0]
      for (const [scene, caption, narration] of item.shots) {
        const aid = randomUUID(),
          file = scene + '.png'
        const labelId = await labelImage(join(dir, file), {
          source: sampleImage(item.id, scene),
          sample: true,
        })
        d.artifacts.push({
          id: aid,
          kind: 'image',
          label: scenes[scene],
          labelId,
          file,
          style: { ...d.style, scene },
          sample: true,
          sampleId: item.id,
          assetId: 'main',
          productSnapshot: { ...d.product },
          created: Date.now(),
          rev: 1,
        })
        d.shots.push({ imageId: aid, seconds: 3, caption, narration })
      }
      d.selected = d.artifacts[0].id
      d.copyBase = copyBase(d)
      this.store.insert(id, d)
      first = id
    }
    check(first, '五件示例都已在商品列表中')
    return this.view(first)
  }
  async importImage(src, output) {
    const info = statSync(src)
    check(info.isFile() && info.size <= 50 * 1024 * 1024, '请选择 50 MB 以内的图片')
    const img = sharp(src, { limitInputPixels: 64e6 })
    const metadata = await img.metadata()
    check(['png', 'jpeg', 'webp'].includes(metadata.format), '只支持 JPG、PNG、WebP 图片')
    await img.rotate().resize(3200, 3200, { fit: 'inside', withoutEnlargement: true }).png().toFile(output)
  }
  async addAsset(row, p) {
    const doc = row.doc
    if (p.fromProject)
      check(!this.store.read(p.fromProject).doc.unreleased || doc.unreleased, '请先开启新品保护')
    const src = p.fromProject
      ? join(this.store.dir(p.fromProject), this.store.read(p.fromProject).doc.source)
      : p.file
    check(typeof src === 'string' && src.length > 0, '请指定素材')
    check(doc.assets.length < 100, '每个商品最多 100 张原始素材')
    const label = p.label ?? basename(src, extname(src)).slice(0, 80)
    check(typeof label === 'string' && label.trim() && label.length <= 120, '素材名称无效')
    const id = randomUUID(),
      file = 'asset-' + id + '.png'
    const output = join(this.store.dir(row.id), file)
    try {
      await this.importImage(src, output)
      doc.assets.push({ id, file, label, ocr: '', cut: null })
      this.store.save(row, '添加素材')
    } catch (e) {
      rmSync(output, { force: true })
      throw e
    }
    return this.view(row.id)
  }
  async erase(row, p) {
    const d = row.doc
    check(d.assetId === p.assetId, '素材已变更，请重新打开擦除工具', 'STALE')
    const id = randomUUID(),
      file = 'mask-' + id + '.png',
      dir = this.store.dir(row.id)
    const source = d.cut || d.source
    try {
      await eraseSubject(join(dir, source), join(dir, file), p.strokes)
      d.assets.find((a) => a.id === d.assetId).cut = d.cut = file
      d.pendingImage = true
      d.artifacts.unshift({
        kind: 'cutout',
        file,
        id,
        rev: row.rev,
        assetId: d.assetId,
        source,
        label: '手动擦除',
        created: Date.now(),
      })
      this.store.save(row, '手动擦除')
    } catch (error) {
      rmSync(join(dir, file), { force: true })
      throw error
    }
    return this.view(row.id)
  }
  restore(row, targetRev) {
    check(
      ![...this.queue.live.values()].some((t) => t.job.pid === row.id),
      '请等本项目任务结束再恢复版本',
      'BUSY'
    )
    const doc = this.store.at(row.id, targetRev)
    doc.unreleased = row.doc.unreleased
    if (doc.unreleased) patchDoc(doc, { unreleased: true })
    const files = [
      ...doc.assets.flatMap((a) => [a.file, a.cut]),
      ...referenced(doc).map((id) => imageOf(doc, id).file),
      ...['video', 'check', 'export'].map((k) => current(doc, k)?.file),
    ].filter(Boolean)
    const base = this.store.dir(row.id)
    check(
      files.every((f) => existsSync(join(base, f))),
      '历史版本依赖的原图或成品已缺失，当前内容保持不变',
      'MISSING'
    )
    this.store.save({ ...row, doc }, '恢复自 v' + targetRev)
    return this.view(row.id)
  }
  taskState(id) {
    return {
      jobs: this.queue.jobs(id),
      allJobs: this.queue.allJobs(),
      draftFlow: this.drafts.get(id) ?? null,
    }
  }
  firstDraft(row) {
    const { id, doc } = row
    const busy = () => [...this.queue.live.values()].some((x) => x.job.pid === id)
    check(!busy(), '请等当前商品的任务结束后再出初稿')
    const plan = []
    if (!doc.selected || dirtyStyle(doc)) plan.push('image')
    if (!doc.draft.trim()) plan.push('compose')
    if (!doc.shots.length) plan.push('storyboard')
    if (!doc.shots.length || !current(doc, 'video')) plan.push('video')
    plan.push('check')
    const { estimates, selected } = this.meter.models(doc)
    check(
      !plan.some((k) => doc.assist?.[k] || estimates.find((x) => x.kind === k)?.cloud),
      '一键初稿只在本机制作，请先到模型设置切回本机模式'
    )
    check(
      !plan.includes('video') || selected.videoEngine !== 'motion',
      '一键初稿请选快速运镜，动态背景需在短片页单独确认'
    )
    // Each job saves exactly one revision. Check its owner and revision before
    // starting the next step, even if the editor has switched to another project.
    const advance = (snapshot, index) => {
      const kind = plan[index]
      const options = {}
      if (kind === 'storyboard') {
        const length = [...snapshot.doc.draft.trim()].length
        check(length <= 9 * 48, '文案超过九镜容量，请先精简文案或手动设置分镜')
        options.count = Math.min(9, Math.max(1, Math.ceil(length / 28)))
        options.coverOnly = true
      }
      const jobId = this.queue.submit(snapshot, kind, options)
      this.drafts.set(id, { kind, jobId, index, total: plan.length })
      this.queue.live.get(jobId).after = () => {
        const stop = (message) => this.drafts.set(id, { jobId, message })
        try {
          const job = this.store.job(jobId)
          if (job.status !== 'done') return stop('初稿已停止 · ' + job.message)
          const next = this.store.read(id)
          if (busy() || next.rev !== snapshot.rev + 1)
            return stop('商品已编辑或有新任务，初稿已暂停。核对后可再次生成。')
          if (kind === 'check' && current(next.doc, 'check')?.report.semantic?.status === 'failed')
            return stop('初稿已生成，语义复核未完成，请重新检查。')
          if (index + 1 === plan.length) {
            this.drafts.delete(id)
            return
          }
          advance(next, index + 1)
        } catch (e) {
          stop('初稿已暂停 · ' + e.message)
        }
      }
    }
    advance(row, 0)
    return this.view(id)
  }
  view(id, historical) {
    const { rev, doc: d } = historical ?? this.store.read(id)
    const base = this.store.dir(id)
    const locate = (f) => ({
      path: join(base, f),
      url: pathToFileURL(join(base, f)).href,
      missing: !existsSync(join(base, f)),
    })
    const artifacts = d.artifacts.map(({ report, ...item }) => ({
      ...item,
      ...(item.sample ? { label: '示例素材 · ' + item.label } : {}),
      ...locate(item.file),
    }))
    const { artifacts: _, ...editable } = d
    const images = artifacts.filter((a) => a.kind === 'image')
    const layouts = new Map()
    for (const video of artifacts) {
      if (video.kind !== 'video' || video.ratio !== d.ratio || !video.previewFiles) continue
      for (const [i, file] of video.previewFiles.entries()) {
        const shot = video.shots?.[i]
        if (!file || !shot) continue
        const key = shot.imageId + (shot.caption ? '-caption' : '-plain')
        if (layouts.has(key)) continue
        const preview = locate(join(dirname(video.file), file))
        if (!preview.missing) layouts.set(key, preview)
      }
    }
    for (const image of images) {
      image.captionPreview = layouts.get(image.id + '-caption')
      image.plainPreview = layouts.get(image.id + '-plain')
    }
    const active = (k) => {
      const id = current(d, k)?.id
      return artifacts.find((a) => a.id === id && !a.missing) || null
    }
    const video = active('video'),
      review = dirtyStyle(d) ? null : current(d, 'check'),
      pack = dirtyStyle(d) ? null : active('export')
    const lastWords = d.artifacts.find((a) => a.kind === 'check' && a.report?.platform === d.platform)?.report
      .dictionaryVersion
    const selected = images.find((a) => a.id === d.selected)
    const missingEvidence = (review?.report?.samples ?? [])
      .filter((s) => s.evidenceFile && !existsSync(join(base, dirname(review.file), s.evidenceFile)))
      .map((s) => s.key)
    return {
      id,
      rev,
      doc: editable,
      source: locate(d.source),
      assets: d.assets.map((a) => ({ ...a, ...locate(a.file) })),
      issues: issuesFor(d),
      models: this.meter.models(d),
      cut: d.cut ? locate(d.cut) : null,
      selected,
      images,
      video,
      report: review?.report || null,
      reportId: review?.id ?? null,
      missingEvidence,
      wordReview: wordReview(d),
      voiceReview: voiceReview(d),
      motionPlan: motionPlan(d, base),
      videoId: current(d, 'video')?.id ?? null,
      pack,
      artifacts,
      ...this.taskState(id),
      outdatedWords: !review && !!lastWords && lastWords !== dictionaryVersion(d.platform),
      projects: this.store.list().map((project) => ({
        ...project,
        source: {
          url: pathToFileURL(
            join(this.store.home, 'projects', project.id, this.store.read(project.id).doc.assets[0].file)
          ).href,
        },
      })),
      analysis: current(d, 'analyze')?.result ?? null,
      analysisId: current(d, 'analyze')?.id ?? null,
      dirtyStyle: dirtyStyle(d),
      copyChanged: copyChanged(d),
      warnings: delivery(d),
      labels: { tasks, platforms, scenes, categories, effectOptions },
    }
  }
  async action(d, p) {
    switch (p.action) {
      case 'confirmAnalysis': {
        const candidate = current(d, 'analyze')
        check(candidate && candidate.id === p.analysisId, '请使用当前素材的最新分析结果', 'STALE')
        const { product, category } = candidate.result
        check(Array.isArray(p.fields) && p.fields.length, '请指定要采用的候选字段')
        const accepted = {}
        for (const k of p.fields) {
          if (k === 'category' && category) patchDoc(d, { creative: { category } })
          else {
            check(['name', 'spec', 'facts'].includes(k) && product[k]?.trim(), '候选字段为空或无效')
            accepted[k] = product[k]
          }
        }
        patchDoc(d, { product: accepted })
        d.confirmedAnalysis = { id: candidate.id, assetId: d.assetId, fields: p.fields }
        break
      }
      case 'confirmImage': {
        const img = imageOf(d, p.imageId)
        check(typeof p.imageId === 'string', '请指定核对过的图片')
        d.reviewedSnapshots ??= {}
        d.reviewedSnapshots[img.id] = { ...d.product }
        break
      }
      case 'editShot': {
        check(Number.isInteger(p.index) && d.shots[p.index], '镜头编号无效')
        check(p.patch && typeof p.patch === 'object' && !Array.isArray(p.patch), '请指定修改字段')
        const shots = d.shots.map((s, i) => (i === p.index ? { ...s, ...p.patch } : s))
        for (const k of ['seed', 'narration', 'camera'])
          if (shots[p.index][k] === null) delete shots[p.index][k]
        patchDoc(d, { shots })
        break
      }
      case 'adopt': {
        const candidate = d.candidates?.find((x) => x.id === p.candidateId)
        check(candidate, '候选稿已失效')
        if (candidate.kind === 'compose') {
          const choice = candidate.choices?.[p.index] ?? (candidate.choices ? null : candidate)
          check(choice && choice.draft, '请指定文案版本')
          check(choice.result !== '未完成审核', '未完成审核，请重新生成')
          patchDoc(d, { draft: choice.draft })
          d.copyOrigin = { engine: candidate.engine, model: candidate.model }
        } else patchDoc(d, { shots: candidate.shots })
        break
      }
      case 'addFacts': {
        check(d.ocr.trim(), '请先识别并核对包装文字')
        patchDoc(d, {
          product: {
            facts: [d.product.facts, d.ocr.trim().replace(/\n+/g, '、')].filter(Boolean).join('、'),
          },
        })
        break
      }
      case 'title': {
        const title = d.draft.trim().split(/[。！!？?\n]/)[0]
        check(title && [...title].length <= 20, '请把文案首句调整为 1 到 20 个字')
        patchDoc(d, { style: { title } })
        break
      }
      case 'append': {
        const imageId = imageOf(d, p.imageId ?? d.selected).id
        patchDoc(d, { shots: [...d.shots, { imageId, seconds: 3, caption: '' }] })
        break
      }
      case 'split': {
        check(d.draft.trim() && d.shots.length, '请准备文案并至少添加一个镜头')
        const captions = splitCaptions(d.draft, d.shots.length)
        check(
          captions.every((v) => [...v].length <= 48),
          '每镜字幕最多 48 个字，请缩短文案或增加镜头'
        )
        patchDoc(d, { shots: d.shots.map((shot, i) => ({ ...shot, caption: captions[i] })) })
        break
      }
      case 'reviewHit':
        reviewHit(d, p)
        break
      case 'reviewVoice': {
        const vr = voiceReview(d)
        if (p.confirmed && vr?.digest) {
          const video = current(d, 'video')
          const file = join(this.store.dir(p.id), video.file)
          const actual = await contentId(file).catch(() => null)
          check(actual === vr.digest, '成片文件已移走或替换，请重新检查再试听。', 'STALE')
        }
        reviewVoice(d, p)
        break
      }
      case 'fix':
        check(!dirtyStyle(d), '请先制作当前图片再检查', 'STALE')
        fixHit(d, p.index)
        break
      default:
        check(false, '未知操作')
    }
  }
  async dispatch(method, p = {}) {
    if (method === 'engines') return engines()
    const result = await this.execute(method, p)
    if (result?.doc) {
      // A broken optional planner must never hide or undo a saved document.
      try {
        const plan = await campaign(result.doc)
        result.prompt = plan.prompt
        result.promptEngine = plan.engine
        result.renderPlan = plan.renderPlan
      } catch {
        result.prompt = '摄影方案生成失败，请检查海报引擎。'
        result.promptEngine = null
        result.renderPlan = null
      }
    }
    return result
  }
  async execute(method, p = {}) {
    if (method === 'create') return this.create(p)
    if (method === 'usage') {
      if (p.id !== undefined) this.store.read(p.id)
      return this.meter.usage(p.id)
    }
    if (method === 'setRates') return this.meter.setRates(p.rates)
    if (method === 'settleUsage') {
      this.store.read(p.id)
      this.meter.settle(p.id, p.usageId, p.costCny)
      return this.meter.usage(p.id)
    }
    if (method === 'trashList') return this.store.trashList()
    if (method === 'recover') {
      this.store.recycle(p.id, true)
      return this.view(p.id)
    }
    if (method === 'list') return this.store.list()
    if (method === 'busy') return this.queue.live.size > 0
    if (method === 'examples') return this.showcase()
    if (method === 'boot') {
      const id = this.store.last() || this.store.list()[0]?.id
      if (id) return this.view(id)
      return p?.showcase ? this.showcase() : this.create({ sample: true })
    }
    check(typeof p.id === 'string', '请选择项目')
    if (method === 'get') return this.view(p.id)
    if (method === 'models') {
      const inventory = await engines()
      return {
        ...this.meter.models(this.store.read(p.id).doc),
        engines: inventory,
        availability: availability(inventory),
      }
    }
    if (method === 'versions') {
      this.store.read(p.id)
      return this.store.versions(p.id, p)
    }
    if (method === 'version')
      return this.view(p.id, { rev: p.targetRev, doc: this.store.at(p.id, p.targetRev) })
    if (method === 'compare') {
      const a = this.store.at(p.id, p.fromRev)
      const b = p.toRev === undefined ? this.store.read(p.id).doc : this.store.at(p.id, p.toRev)
      const changes = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(
        (k) => k !== 'artifacts' && stamp(a[k] ?? null) !== stamp(b[k] ?? null)
      )
      const added = (d, other) => {
        const old = new Set(other.artifacts.map((x) => x.id))
        return d.artifacts.filter((x) => !old.has(x.id)).map((x) => x.id)
      }
      return { changes, added: added(b, a), removed: added(a, b) }
    }
    if (method === 'open') {
      const view = this.view(p.id)
      this.store.activate(p.id)
      return view
    }
    if (method === 'poll') {
      const { rev, doc } = this.store.read(p.id)
      return { rev, ...this.taskState(p.id), reportId: current(doc, 'check')?.id ?? null }
    }
    if (method === 'cancel') {
      this.queue.cancel(p.id, p.jobId)
      return this.view(p.id)
    }
    check(Number.isSafeInteger(p.rev), '缺少项目版本', 'CONFLICT')
    const row = this.store.read(p.id, p.rev),
      d = row.doc
    if (method === 'removeProject' || method === 'removeAsset') {
      check(![...this.queue.live.values()].some((x) => x.job.pid === row.id), '请先完成或取消本项目任务')
      if (method === 'removeProject') {
        this.store.recycle(row.id)
        return this.execute('boot')
      }
      const a = d.assets.find((x) => x.id === p.assetId)
      check(a && d.assets.length > 1, '至少保留一张原素材，如需移除全部请删除项目')
      check(
        !referenced(d).some((id) => (imageOf(d, id).assetId ?? 'main') === a.id),
        '当前主图、附加图或分镜正在使用这张素材，请先更换用图'
      )
      d.assets = d.assets.filter((x) => x !== a)
      if (d.assetId === a.id) patchDoc(d, { assetId: d.assets[0].id })
      d.artifacts = d.artifacts.filter((x) => x.assetId !== a.id)
      this.store.save(row, '删除素材')
      return this.view(row.id)
    }
    if (method === 'restore') return this.restore(row, p.targetRev)
    if (method === 'erase') return this.erase(row, p)
    if (method === 'addAsset') return this.addAsset(row, p)
    if (method === 'firstDraft') return this.firstDraft(row)
    if (method === 'run' || method === 'retry') {
      const jobId =
        method === 'run' ? this.queue.submit(row, p.kind, p.refresh) : this.queue.retry(row, p.jobId)
      return { jobId, ...this.view(row.id) }
    }
    const before = JSON.stringify(d)
    if (method === 'change' && p.patch?.unreleased !== undefined)
      check(
        ![...this.queue.live.values()].some((x) => x.job.pid === row.id),
        '请先取消或完成本项目运行中的任务，再切换新品保护'
      )
    if (method === 'change' && p.patch?.assist !== undefined) check(this.team, '请在团队版设置云端能力')
    if (method === 'change') patchDoc(d, p.patch)
    else if (method === 'configureModels') {
      check(
        p.patch && Object.keys(p.patch).every((k) => Object.hasOwn(routes, k) || k === 'voiceName'),
        '不支持的模型配置'
      )
      patchDoc(d, p.patch)
    } else if (method === 'action') {
      if (['compose', 'storyboard'].includes(p.action)) {
        const jobId = this.queue.submit(row, p.action, p.count == null ? {} : { count: p.count })
        return { jobId, ...this.view(row.id) }
      }
      await this.action(d, p)
    } else check(false, '未知命令')
    if (JSON.stringify(d) !== before)
      this.store.save(
        row,
        method === 'configureModels'
          ? '模型设置'
          : method === 'action'
            ? p.action === 'reviewVoice'
              ? p.confirmed
                ? '确认配音'
                : '撤回配音确认'
              : p.action === 'reviewHit'
                ? p.confirmed
                  ? '确认用词'
                  : '撤回用词确认'
                : p.action
            : Object.keys(p.patch).includes('product')
              ? '更新商品资料'
              : '编辑'
      )
    return this.view(row.id)
  }
}
