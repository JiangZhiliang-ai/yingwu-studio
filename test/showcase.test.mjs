import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import sharp from 'sharp'
import { Studio } from '../src/studio.mjs'
import { showcase } from '../src/samples.mjs'
import { cleanEdge } from '../media/edge.mjs'
import { inspect } from '../content/index.mjs'

test('旧资料库可补充示例，原项目保留，重复载入不会多出项目', async () => {
  const home = mkdtempSync(join(tmpdir(), 'showcase-'))
  const studio = new Studio(home)
  try {
    const old = await studio.dispatch('create', { sample: true })
    const first = await studio.dispatch('examples')
    assert.equal(first.doc.product.name, showcase[0].product.name)
    assert.equal(first.doc.shots.length, 2)
    const names = (await studio.dispatch('list')).map((p) => p.name)
    assert.equal(names.length, 6)
    assert.ok((await studio.dispatch('list')).some((p) => p.id === old.id))
    await assert.rejects(studio.dispatch('examples'), /都已在/)
    assert.equal((await studio.dispatch('list')).length, 6)
  } finally {
    await studio.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('示例文案、字幕和口播在两个平台都不触发用词提示', async () => {
  for (const { product, draft, shots } of showcase)
    for (const platform of ['douyin', 'xiaohongshu'])
      for (const text of [draft, ...shots.flatMap((s) => s.slice(1))]) {
        const { hits } = await inspect({
          platform,
          product,
          sources: [{ key: 'draft', label: '发布文案', text }],
        })
        assert.deepEqual(
          hits.map((h) => h.word),
          [],
          text
        )
      }
})

test('抠图边缘不残留白底颜色，主体内部和大片半透明区域不变', async () => {
  const w = 60,
    data = Buffer.alloc(w * w * 4)
  const put = (x, y, ...v) => data.set(v, (y * w + x) * 4)
  for (let y = 0; y < w; y++)
    for (let x = 0; x < w; x++) {
      const edge = Math.min(x - 10, 49 - x, y - 10, 49 - y)
      if (edge < 0) put(x, y, 255, 255, 255, 0)
      else if (edge === 0) put(x, y, 230, 200, 200, 140)
      else put(x, y, 150, 10, 20, 255)
    }
  const out = cleanEdge(data, w, w),
    at = (x, y) => [...out.subarray((y * w + x) * 4, (y * w + x) * 4 + 4)]
  assert.deepEqual(at(10, 30).slice(0, 3), [150, 10, 20])
  assert.ok(at(10, 30)[3] < 140)
  assert.deepEqual(at(30, 30), [150, 10, 20, 255])
  const glass = await sharp({
    create: { width: 80, height: 80, channels: 4, background: { r: 200, g: 220, b: 255, alpha: 0.5 } },
  })
    .raw()
    .toBuffer()
  assert.ok(cleanEdge(glass, 80, 80).equals(glass))
})
