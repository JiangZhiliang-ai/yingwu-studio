import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile, readdir, copyFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { cachedFiles, contentId } from '../src/render-cache.mjs'
import { campaign, produce, film, board } from '../src/engines.mjs'
import { keyFor, makeDoc, patchDoc } from '../src/domain.mjs'
import { plan } from '../engines/drama/index.mjs'
import { quickCamera } from '../media/video.mjs'

const source = join(import.meta.dirname, '../assets/mori.png')
async function sandbox(t) {
  const base = await mkdtemp(join(tmpdir(), '工作台 渲染-'))
  t.after(() => rm(base, { force: true, recursive: true }))
  const next = async () => ({
    base,
    stage: await mkdtemp(join(base, 'stage-')),
    progress: () => {},
    signal: new AbortController().signal,
  })
  return { base, next }
}

test('项目内缓存核验内容和校验值，损坏、取消与跨项目访问不会复用错误文件', async (t) => {
  const { base } = await sandbox(t)
  const root = join(base, '.render-cache')
  const run = async (value, other = base, refresh = false) => {
    const files = [join(base, 'file' + value), join(base, 'other' + value)]
    return cachedFiles({ base: other, key: ['test', 42], files, refresh }, async () => {
      await Promise.all(files.map((file) => writeFile(file, '内容' + value)))
      return { value }
    })
  }
  assert.equal((await run(1)).hit, false)
  const target = join(root, (await readdir(root))[0])
  const hit = await run(2)
  assert.equal(hit.hit, true)
  assert.equal(hit.value.value, 1)
  assert.equal(await readFile(join(base, 'other2'), 'utf8'), '内容1')
  const bytes = await readFile(target)
  bytes[bytes.length - 1] ^= 1
  await writeFile(target, bytes)
  assert.equal((await run(3)).hit, false)
  assert.equal((await run(4, join(base, 'other'))).hit, false)
  assert.equal((await run(5, base, true)).hit, false)
  const controller = new AbortController()
  await assert.rejects(
    cachedFiles(
      { base, key: ['test', 42], files: [join(base, 'file1')], refresh: true, signal: controller.signal },
      async () => controller.abort()
    ),
    { name: 'AbortError' }
  )
  assert.equal((await run(6)).value.value, 5)
})

test('摄影方案落实到构图、光线、场景和商品像素，切换文案复用九格图', async (t) => {
  const { base, next } = await sandbox(t)
  const doc = makeDoc('', true)
  await copyFile(source, join(base, doc.source))
  doc.imageEngine = 'local'
  doc.style = { scene: 'beach', ratio: '3:4', title: '鲜橙入夏', subtitle: 'MORI 330 mL' }
  const a = await next()
  const first = await produce({ ...a, doc })
  assert.equal(first.renderPlan.layout, 'left')
  assert.equal(first.cache.grid, false)
  assert.ok(first.textBoxes.every((b) => b.left > first.productBox.left + first.productBox.width))
  doc.creative = { layout: 'right', lighting: '冷光', category: '美妆', prompt: '木纹 white marble' }
  doc.style.title = '新海报'
  const b = await next()
  const second = await produce({ ...b, doc })
  const plan = await campaign(doc)
  assert.equal(plan.renderPlan.category, '美妆')
  assert.match(plan.renderPlan.scenePrompt, /cool studio light/)
  assert.match(plan.renderPlan.scenePrompt, /satin texture/)
  assert.match(plan.renderPlan.scenePrompt, /wood grain/)
  assert.match(plan.prompt, /商品在右侧/)
  assert.equal(second.cache.grid, true)
  assert.equal(second.renderPlan.layout, 'right')
  assert.ok(second.textBoxes.every((r) => r.left + r.width < second.productBox.left))
  assert.equal(
    await contentId(join(a.stage, first.gridName)),
    await contentId(join(b.stage, second.gridName))
  )
  for (const [params, info] of [
    [a, first],
    [b, second],
  ]) {
    const box = info.productBox
    const { data } = await sharp(join(params.stage, info.filename))
      .extract({
        left: Math.round(box.left + box.width / 2),
        top: Math.round(box.top + box.height / 2),
        width: 1,
        height: 1,
      })
      .raw()
      .toBuffer({ resolveWithObject: true })
    assert.ok(data[0] - data[2] > 50, '实际商品位置未跟随摄影方案')
  }
})

test('单镜重做只重建选中段，改配音复用画面，改字幕保留独立配音', async (t) => {
  const { next } = await sandbox(t)
  const doc = { ratio: '1:1', videoEngine: 'local', voice: 'say', voiceName: 'Tingting' }
  const shots = [
    { image: source, caption: '鲜橙', narration: '夏天', seconds: 2 },
    { image: source, caption: '夏天', seconds: 2, seed: 2 },
  ]
  const render = async (refresh) => film({ ...(await next()), doc: { ...doc, shots }, shots, refresh })
  const first = await render()
  assert.equal(first.cache.hits, 0)
  assert.equal(first.timeline[0].narration, '夏天')
  assert.equal(first.timeline[0].caption, '鲜橙')
  assert.equal(first.timeline[1].seed, 2)
  assert.equal((await render()).cache.hits, 2)
  const redo = await render({ shots: [1] })
  assert.deepEqual(
    redo.cache.shots.map((s) => s.segment),
    [true, false]
  )
  shots[0].narration = '水果'
  const revoice = await render()
  assert.equal(revoice.cache.shots[0].visual, true)
  assert.equal(revoice.cache.shots[0].narration, false)
  assert.equal(revoice.cache.shots[1].segment, true)
  shots[0].caption = '橙子'
  const caption = await render()
  assert.equal(caption.cache.shots[0].visual, false)
  assert.equal(caption.cache.shots[0].narration, true)
  assert.equal(caption.cache.shots[1].segment, true)
  shots[1].seed = 7
  const reseed = await render()
  assert.deepEqual(
    reseed.cache.shots.map((s) => s.segment),
    [true, false]
  )
  await assert.rejects(render({ shots: [10] }), /序号/)
})

test('只改字幕从动态帧缓存取图，保留时间线生成参数', async (t) => {
  // Prime a motion fixture directly. No video model or external provider is run.
  const { base, next } = await sandbox(t)
  const model = (await import('../engines/motion/index.mjs')).status()
  const sky = join(base, 'sky.png')
  const scene = 'beach',
    seed = 19
  const frame = (n) =>
    sharp({
      create: {
        width: model.width,
        height: model.height,
        channels: 3,
        background: { r: 38 + n * 4, g: 132, b: 220 },
      },
    })
  await frame(0).png().toFile(sky)
  const key = ['motion-v1', model, scene, seed, await contentId(sky)]
  const files = Array.from({ length: model.count }, (_, i) => join(base, i + '.png'))
  await cachedFiles({ base, key, files }, async () => {
    for (const [i, path] of files.entries()) await frame(i).png().toFile(path)
    return { mode: 'fixture', count: model.count, scene, seed, width: model.width, height: model.height }
  })
  const doc = { ratio: '9:16', videoEngine: 'motion', voice: 'none' }
  const shots = [
    {
      image: source,
      seconds: 2,
      caption: '第一版',
      motion: { source: sky, foreground: source, scene, seed },
    },
  ]
  const before = await film({ ...(await next()), doc: { ...doc, shots }, shots })
  assert.equal(before.cache.shots[0].motion, true)
  shots[0].caption = '替换字幕'
  const after = await film({ ...(await next()), doc: { ...doc, shots }, shots })
  assert.equal(after.cache.shots[0].motion, true)
  assert.equal(after.cache.shots[0].visual, false)
  assert.equal(after.timeline[0].motion.mode, 'fixture')
  assert.equal(after.timeline[0].motion.seed, seed)
  assert.equal(after.timeline[0].caption, '替换字幕')
})

test('分镜只选本次交付图，避免复用同一项目里其他活动的旧图', async () => {
  const d = makeDoc('', true)
  d.draft = '鲜橙水花。海岛晴空。'
  d.selected = 'beach'
  d.outputImages = ['beach', 'garden']
  d.artifacts = [
    { id: 'old', kind: 'image', label: '鲜橙水花' },
    { id: 'garden', kind: 'image', label: '阳光果园' },
    { id: 'beach', kind: 'image', label: '海岛晴空' },
  ]
  const result = await board(d, 2)
  assert.ok(result.shots.every((s) => d.outputImages.includes(s.imageId)))
})

test('横版图沿用创意排版，用户描述优先占用本机场景模型的 16 词', async (t) => {
  const { base, next } = await sandbox(t)
  const doc = makeDoc('', true)
  await copyFile(source, join(base, doc.source))
  const prompt =
    'lit wooden table by the ocean vibrant trees flowing rays of shimmering water silver foliage dappled'
  patchDoc(doc, {
    imageEngine: 'local',
    style: { scene: 'garden', ratio: '16:9', title: '鲜橙入夏'.repeat(5), subtitle: '清凉夏日'.repeat(12) },
    creative: { prompt, layout: 'right' },
  })
  const key = keyFor('image', doc)
  const right = await campaign(doc)
  assert.equal(right.renderPlan.scenePrompt, prompt)
  assert.ok(right.modules.background_text.includes(prompt))
  assert.match(right.prompt, /画幅16:9/)
  assert.match(right.prompt, /商品在右侧/)
  patchDoc(doc, { creative: { prompt: prompt.replace('dappled', 'dawn') } })
  assert.notEqual(keyFor('image', doc), key)
  assert.match((await campaign(doc)).renderPlan.scenePrompt, /dawn$/)
  for (const layout of ['left', 'center', 'right']) {
    patchDoc(doc, { creative: { layout } })
    const job = await next()
    const result = await produce({ ...job, doc })
    const { width, height } = await sharp(join(job.stage, result.filename)).metadata()
    assert.deepEqual([width, height], [1920, 1080])
    const product = result.productBox
    assert.equal(result.textBoxes.length, 2)
    for (const b of result.textBoxes) {
      assert.ok(b.left >= 0 && b.top >= 0 && b.left + b.width <= width && b.top + b.height <= height)
      if (layout === 'left') assert.ok(b.left > product.left + product.width)
      if (layout === 'right') assert.ok(b.left + b.width < product.left)
      if (layout === 'center') assert.ok(b.top + b.height < product.top)
    }
  }
})

test('兼容旧种子运镜，显式推进和默认推进可区分，非法运镜不会进入渲染器', () => {
  const doc = makeDoc('', true)
  doc.artifacts = [{ id: 'art', kind: 'image' }]
  const shot = { imageId: 'art', seconds: 2, caption: '', seed: 7 }
  patchDoc(doc, { shots: [shot] })
  const before = keyFor('video', doc)
  assert.deepEqual(doc.shots[0], shot)
  assert.deepEqual(quickCamera(shot), { camera: 'pull', amount: 0.02 })
  assert.equal(plan({ shots: doc.shots }).timeline[0].camera, 'pull')
  patchDoc(doc, { shots: [{ ...shot, camera: 'push' }] })
  assert.notEqual(keyFor('video', doc), before)
  assert.deepEqual(quickCamera(doc.shots[0]), { camera: 'push', amount: 0.022 })
  assert.equal(quickCamera({ seed: 0 }).camera, 'push')
  assert.equal(quickCamera({ seed: 0xffffffff }).camera, 'pull')
  const invalid = [{ ...shot, camera: 'extra' }]
  assert.throws(() => patchDoc(doc, { shots: invalid }))
  assert.throws(() => plan({ shots: invalid }), /运镜/)
})

test('首尾帧符合推进、拉远和横移预览，仅更改运镜的片段需要重新编码', async (t) => {
  const { base, next } = await sandbox(t)
  const image = join(base, 'marker.png')
  await sharp({ create: { width: 1280, height: 720, channels: 3, background: '#181818' } })
    .composite([{ input: { create: { width: 540, height: 330, channels: 3, background: '#ff0000' } } }])
    .png()
    .toFile(image)
  const cameras = ['push', 'pull', 'pan']
  const shots = cameras.map((camera) => ({ image, seconds: 2, caption: '', camera }))
  const doc = { ratio: '16:9', videoEngine: 'local', voice: 'none', shots }
  const job = await next()
  const result = await film({ ...job, shots, doc })
  assert.deepEqual(
    result.timeline.map((s) => s.camera),
    cameras
  )
  assert.equal(result.cache.hits, 0)
  async function marker(frame) {
    const row = await sharp(join(job.stage, result.directory, frame))
      .extract({ left: 0, top: 360, width: 1280, height: 1 })
      .removeAlpha()
      .raw()
      .toBuffer()
    const red = []
    for (let x = 0; x < 1280; x++) if (row[3 * x] > 185 && row[3 * x + 1] < 70) red.push(x)
    assert.ok(red.length > 430)
    return { center: (red.at(-1) + red[0]) / 2, width: red.length }
  }
  for (const [i, frame] of result.frames.entries()) {
    const start = await marker(frame.first)
    const end = await marker(frame.last)
    if (cameras[i] === 'pan') {
      assert.ok(Math.abs(start.width - end.width) <= 2)
      assert.ok(Math.abs(start.center - end.center - 1280 * 0.044) < 4)
    } else {
      const scale = cameras[i] === 'push' ? end.width / start.width : start.width / end.width
      assert.ok(Math.abs(scale - 1.044) < 0.008)
      assert.ok(Math.abs(start.center - end.center) < 2)
    }
  }
  shots[0] = { ...shots[0], seed: 7 }
  const changed = await film({ ...(await next()), shots, doc })
  assert.deepEqual(
    changed.cache.shots.map((s) => s.segment),
    [false, true, true]
  )
  delete shots[0].camera
  const legacy = await film({ ...(await next()), shots, doc })
  assert.deepEqual(
    legacy.cache.shots.map((s) => s.segment),
    [false, true, true]
  )
  assert.equal(legacy.timeline[0].camera, 'pull')
})
