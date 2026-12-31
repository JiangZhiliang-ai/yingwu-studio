import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import sharp from 'sharp'
import { renderImage, renderVideo } from '../media/index.mjs'
import { executable } from '../media/ffmpeg.mjs'

const source = join(import.meta.dirname, '..', 'assets', 'mori.png')
const exec = promisify(execFile)
async function workspace(t) {
  const dir = await mkdtemp(join(tmpdir(), "产出 空格'abc-"))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

test('商品图：预设场景、透明主体、中文排版和白底图', async (t) => {
  const root = await workspace(t)
  const before = await readFile(source)
  for (const [scene, ratio, height] of [
    ['orange', '1:1', 1080],
    ['beach', '3:4', 1440],
    ['garden', '9:16', 1920],
    ['white', '1:1', 1080],
  ]) {
    const output = join(root, scene + '.png')
    const title = scene === 'white' ? '' : '鲜橙 & <冰镇> 330mL'
    const subtitle = scene === 'white' ? '' : '新鲜上市 '.repeat(8)
    const result = await renderImage({ source, output, scene, ratio, title, subtitle })
    assert.deepEqual(result, { width: 1080, height, output })
    const image = sharp(output)
    const meta = await image.metadata()
    assert.equal(meta.format, 'png')
    assert.equal(meta.width, 1080)
    assert.equal(meta.height, height)
    const pixels = await image.removeAlpha().raw().toBuffer()
    const center = 3 * ((height / 2) * 1080 + 540)
    assert.ok(pixels[center] - pixels[center + 2] > 60, '主体的橙色区域需要真实存在')
    if (scene === 'white') assert.deepEqual([...pixels.subarray(0, 3)], [255, 255, 255])
  }
  assert.deepEqual(await readFile(source), before)
  assert.equal((await readdir(root)).length, 4)
})

test('静音短片：多镜头精确时长、中文与特殊字符、三种比例、全帧可解码', async (t) => {
  const root = await workspace(t)
  const image = join(root, '首图.png')
  await renderImage({ source, scene: 'beach', ratio: '3:4', output: image })
  for (const [ratio, width, height] of [
    ['9:16', 720, 1280],
    ['1:1', 720, 720],
    ['16:9', 1280, 720],
  ]) {
    const output = join(root, '样片-' + height + '.mp4')
    const shots = [{ image, caption: "果汁 <夏天> & '100%' [a]:$1", seconds: 2 }]
    if (ratio === '9:16') shots.push({ image: source, caption: '', seconds: 3 })
    const progress = []
    const result = await renderVideo({ shots, output, ratio, onProgress: (p) => progress.push(p) })
    assert.equal(progress.at(0), 0)
    assert.equal(progress.at(-1), 1)
    assert.ok(progress.length >= 3 && progress.every((n, i) => !i || n > progress[i - 1]))
    const seconds = shots.length === 2 ? 5 : 2
    assert.deepEqual(result, { width, height, fps: 24, seconds, output })
    const { stdout } = await exec(executable('ffprobe'), [
      '-v',
      'error',
      '-count_frames',
      '-show_entries',
      'stream=codec_name,nb_read_frames,width,height,r_frame_rate,duration',
      '-of',
      'json',
      output,
    ])
    const { streams } = JSON.parse(stdout)
    assert.equal(streams.length, 1)
    const [stream] = streams
    assert.equal(stream.codec_name, 'h264')
    assert.equal(stream.width, width)
    assert.equal(stream.height, height)
    assert.equal(Number(stream.duration), seconds)
    assert.equal(stream.r_frame_rate, '24/1')
    assert.equal(Number(stream.nb_read_frames), seconds * 24)
  }
})

test('视频取消及失败：原文件完整、无半成品和遗留工作目录', async (t) => {
  const root = await workspace(t)
  const output = join(root, '之前的成片.mp4')
  await writeFile(output, '保留此文件')
  const control = new AbortController()
  const shots = [{ image: source, caption: '测试中途取消', seconds: 8 }]
  let frameProgress = 0
  await assert.rejects(
    renderVideo({
      shots,
      output,
      signal: control.signal,
      onProgress: (p) => {
        if (p > 0) {
          frameProgress = p
          control.abort()
        }
      },
    }),
    { name: 'AbortError' }
  )
  assert.ok(frameProgress > 0 && frameProgress < 1)
  await assert.rejects(renderImage({ source, output, signal: control.signal }), { name: 'AbortError' })
  await assert.rejects(renderVideo({ shots: [{ image: join(root, '不存在.png'), seconds: 2 }], output }))
  assert.deepEqual(await readdir(root), ['之前的成片.mp4'])
  assert.equal(await readFile(output, 'utf8'), '保留此文件')
})

test('无效比例、镜头、超长标题、覆盖输入时拒绝产出', async (t) => {
  const dir = await workspace(t)
  const output = join(dir, '商品图.png')
  const empty = join(dir, '空白主体.png')
  await sharp({ create: { width: 32, height: 32, channels: 4, background: '#00000000' } })
    .png()
    .toFile(empty)
  await assert.rejects(renderImage({ source: empty, output }), /完全透明/)
  await assert.rejects(renderImage({ source, output, scene: '../scenes' }), /场景/)
  await assert.rejects(renderImage({ source, output, ratio: 'toString' }), /比例/)
  await assert.rejects(renderImage({ source, output, title: '橙'.repeat(21) }), /标题/)
  await assert.rejects(renderImage({ source, output: source }), /覆盖原图/)
  await assert.rejects(renderVideo({ shots: [], output }), /镜头/)
  await assert.rejects(renderVideo({ shots: [{ seconds: 1, image: source }], output }), /时长/)
  await assert.rejects(
    renderVideo({ shots: [{ caption: '夏'.repeat(49), seconds: 2, image: source }], output }),
    /字幕/
  )
  assert.deepEqual(await readdir(dir), ['空白主体.png'])
})
