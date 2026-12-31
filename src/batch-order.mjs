// One variant owns a private Studio document. No model credentials or global app
// store are needed. In batch mode the caller journals each successful mutation.
import { resolve, join } from 'node:path'
import { cp, writeFile } from 'node:fs/promises'

function requireValue(ok, message) {
  if (!ok) throw new Error(message)
}

function index(value, array, label) {
  requireValue(
    Number.isInteger(value) && value >= 1 && value <= array.length,
    label + '序号须在 1 至 ' + array.length + ' 之间'
  )
  return value - 1
}

// Resolve the paths once, always relative to the JSON file. Asset and shot
// references in the public JSON are one-based so the filenames are unambiguous.
export function prepareOrder(order, dir, limit = 9) {
  const { images } = order
  requireValue(
    order.product?.name && Array.isArray(images) && images.length >= 1 && images.length <= limit,
    '请提供商品名和 1 至 ' + limit + ' 组图片参数'
  )
  requireValue(
    (order.posterEngine ?? 'local') === 'local' &&
      (order.storyEngine ?? 'local') === 'local' &&
      ['local', 'motion'].includes(order.videoEngine ?? 'local') &&
      ['diffusion', 'local'].includes(
        order.imageEngine ?? (order.videoEngine === 'motion' ? 'diffusion' : 'local')
      ),
    '生产命令仅允许本机引擎'
  )
  requireValue(order.video === undefined || typeof order.video === 'boolean', 'video 请使用 true 或 false')
  requireValue(
    order.analyze === undefined || typeof order.analyze === 'boolean',
    'analyze 请使用 true 或 false'
  )
  requireValue(!order.assets || !order.file, '请在 file 与 assets 中选择一种输入方式')
  const sources = order.assets ?? [{ file: order.file }]
  requireValue(
    Array.isArray(sources) && sources.length >= 1 && sources.length <= limit,
    '需提供 1 至 ' + limit + ' 张原图'
  )
  const assets = sources.map(({ file, label }, i) => {
    requireValue(typeof file === 'string' && file.trim() && !file.includes('\0'), '请输入有效图片路径')
    return { file: resolve(dir, file), label: label ?? '素材 ' + (i + 1) }
  })
  for (const image of images) index(image.asset ?? 1, assets, '素材')
  if (order.shots !== undefined) {
    requireValue(
      order.video !== false &&
        Array.isArray(order.shots) &&
        order.shots.length >= 1 &&
        order.shots.length <= 9,
      '请选择 1 至 9 个镜头，或设置 video 为 false 并移除 shots'
    )
    for (const shot of order.shots) index(shot.image, images, '图片')
  }
  if (order.video !== false && order.videoEngine === 'motion') {
    const frames = order.shots?.map((s) => images[s.image - 1]) ?? images
    requireValue(
      order.imageEngine !== 'local' && frames.every((i) => i.scene && i.scene !== 'white'),
      '动态模式需要彩色生成场景'
    )
  }
  index(order.cover ?? images.length, images, '主图')
  return { ...order, assets }
}

// Completed step numbers include editor changes and queued jobs. An interruption
// between the SQLite commit and its checkpoint is resolved from the revision.
// There is only one writer and exactly one mutating command per step.
export async function executeOrder({ app, order, state, save, signal, progress = () => {} }) {
  const { assets, images } = order
  const existing = await app.dispatch('list')
  requireValue(existing.length <= 1, '任务工作区包含多个项目，请检查进度')
  const projectId = state.projectId ?? existing[0]?.id
  let view = projectId ? await app.dispatch('get', { id: projectId }) : null
  let committed = false
  if ((view?.rev ?? 0) !== (state.rev ?? 0)) {
    requireValue(state.active && view?.rev === (state.rev ?? 0) + 1, '工作区版本已改变，为避免混用已停止续跑')
    committed = true
  }
  let number = 0
  const step = async (label, method, params, capture) => {
    signal.throwIfAborted()
    if (++number <= state.completed) return
    requireValue(!state.active || state.active === label, '续跑步骤已变，请使用新的批次目录')
    state.active = label
    await save()
    progress(label)
    if (!committed) {
      signal.throwIfAborted()
      view = await app.dispatch(method, { id: view?.id, rev: view?.rev, ...params })
      if (method === 'run' || view.jobId) {
        const { id, jobId } = view
        const cancel = () => {
          app.dispatch('cancel', { id, jobId }).catch(() => {})
        }
        signal.addEventListener('abort', cancel, { once: true })
        if (signal.aborted) cancel()
        try {
          await app.queue.idle()
        } finally {
          signal.removeEventListener('abort', cancel)
        }
        view = await app.dispatch('get', { id })
        const job = view.jobs.find((j) => j.id === jobId)
        if (job?.status === 'done' && job.kind === 'ocr' && job.message) progress(job.message)
        if (job?.status !== 'done') {
          signal.throwIfAborted()
          throw new Error(job?.message || '任务未完成')
        }
      }
    }
    committed = false
    // A failed review still saved a new revision. Retry the check, not the export.
    if (method === 'run' && params.kind === 'check' && view.report?.semantic?.status === 'failed') {
      Object.assign(state, { projectId: view.id, rev: view.rev, active: null })
      await save()
      throw new Error(view.report.semantic.message || '未完成审核，请重新检查')
    }
    capture?.(view)
    Object.assign(state, { projectId: view.id, rev: view.rev, completed: number, active: null })
    await save()
  }
  const change = (label, patch) => step(label, 'change', { patch })
  const run = (kind, label = kind, capture) => step(label, 'run', { kind }, capture)
  await step(
    '创建商品',
    'create',
    { file: assets[0].file, label: assets[0].label, name: order.product.name },
    (v) => {
      state.assets = [v.doc.assetId]
      state.images = []
      state.cuts = []
    }
  )
  await change('确认商品资料', {
    product: order.product,
    platform: order.platform ?? 'douyin',
    voice: order.voice ?? 'none',
    videoEngine: order.videoEngine ?? 'local',
    imageEngine: order.imageEngine ?? (order.videoEngine === 'motion' ? 'diffusion' : 'local'),
    ratio: order.ratio ?? '9:16',
    customWords: order.customWords ?? [],
    ...(order.voiceName !== undefined ? { voiceName: order.voiceName } : {}),
    ...(order.creative ? { creative: order.creative } : {}),
  })
  if (order.analyze !== false) await run('ocr', '识别首张包装')
  for (const [i, asset] of assets.entries()) {
    if (i > 0) {
      await step('导入素材 ' + (i + 1), 'addAsset', asset, (v) => {
        const added = v.doc.assets.find((a) => !state.assets.includes(a.id))
        requireValue(added, '无法定位新增素材')
        state.assets[i] = added.id
      })
      await change('选用素材 ' + (i + 1), { assetId: state.assets[i] })
    }
    await run('cutout', '提取主体 ' + (i + 1), (v) => {
      state.cuts[i] = v.doc.cut
    })
  }
  if (assets.length > 1) await change('返回首张素材', { assetId: state.assets[0] })
  if (order.analyze !== false) {
    await run('analyze', '商品分析', (v) => {
      state.candidate = { ocr: v.doc.ocr, analysis: v.analysis }
    })
  }
  if (order.draft) await change('使用指定文案', { draft: order.draft })
  else await step('生成平台文案', 'action', { action: 'compose' })
  const perImage = images.some((image) => image.creative !== undefined)
  for (const [i, { asset = 1, seed, creative, ...style }] of images.entries()) {
    await change('图片参数 ' + (i + 1), {
      ...(assets.length > 1 ? { assetId: state.assets[asset - 1] } : {}),
      style: { scene: 'white', ratio: '3:4', title: '', subtitle: '', ...style },
      ...(seed !== undefined ? { sceneSeed: seed } : {}),
      ...(perImage
        ? {
            creative: {
              prompt: null,
              layout: null,
              lighting: null,
              category: null,
              ...order.creative,
              ...creative,
            },
          }
        : {}),
    })
    await run('image', '制作图片 ' + (i + 1), (v) => {
      requireValue(v.selected && !v.selected.missing, '图片未生成')
      state.images[i] = v.selected.id
    })
  }
  if (images.length > 1)
    await change('确定主图和全部交付图片', {
      selected: state.images[(order.cover ?? images.length) - 1],
      outputImages: state.images,
    })
  if (order.video !== false) {
    if (order.shots) {
      const shots = order.shots.map(({ image, ...s }) => ({
        seconds: 3,
        caption: '',
        ...s,
        imageId: state.images[image - 1],
      }))
      await change('使用指定分镜', { shots })
    } else {
      await step('自动分镜', 'action', { action: 'storyboard', count: Math.min(9, images.length) })
    }
    await run('video', '合成短片')
  }
  await run('check', '检查成品')
  await run('export', '导出作品包')
  signal.throwIfAborted()
  requireValue(view.pack && !view.pack.missing, '找不到当前版本的作品包')
  return view
}

export async function copyOrder(view, state, target, usage) {
  const options = { errorOnExist: true, force: false }
  await writeFile(join(target, '任务统计.json'), JSON.stringify(usage, null, 2), { flag: 'wx' })
  await cp(view.pack.path, join(target, '作品包'), { ...options, recursive: true })
  for (const [i, file] of state.cuts.entries()) {
    const artifact = view.artifacts.find((a) => a.kind === 'cutout' && a.file === file)
    requireValue(artifact && !artifact.missing, '找不到透明商品图 ' + (i + 1))
    await cp(artifact.path, join(target, i ? '透明商品-' + (i + 1) + '.png' : '透明商品.png'), options)
  }
  if (state.candidate)
    await writeFile(join(target, '商品分析候选.json'), JSON.stringify(state.candidate, null, 2), {
      flag: 'wx',
    })
}
