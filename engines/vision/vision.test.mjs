import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { cutout, recognize, status, shutdown } from './index.mjs'

test(
  '中文、英文、透明包装识别与实际抠图，保留原文件并支持中止',
  { timeout: 210_000 },
  async (t) => {
    const tmp = await mkdtemp(join(import.meta.dirname, '.test-'))
    t.after(async () => {
      shutdown()
      await rm(tmp, { recursive: true, force: true })
    })
    const sample = join(import.meta.dirname, '../../assets/mori.png')
    const label = join(tmp, '中文包装.png')
    const original = join(tmp, '商品白底.png')
    const output = join(tmp, '提取主体.png')
    const state = await status()
    assert.equal(state.ocr.ready, true)
    assert.equal(state.cutout.ready, true)
    const words = await sharp({
      text: { text: '鲜橙气泡水\n净含量 330 mL', font: 'PingFang SC Bold 82', spacing: 26, rgba: true },
    })
      .png()
      .toBuffer()
    await sharp({ create: { width: 900, height: 400, channels: 3, background: 'white' } })
      .composite([{ input: words }])
      .png()
      .toFile(label)
    await sharp(sample).flatten({ background: '#fafafa' }).png().toFile(original)
    const [mori] = await Promise.all([recognize(sample), cutout(original, output)])
    assert.match(mori, /orange/iu)
    assert.match(mori, /330/iu)
    const text = await recognize(label)
    t.diagnostic(JSON.stringify({ mori, text }))
    assert.match(text, /鲜橙气泡水/u)
    const alpha = await sharp(output).extractChannel('alpha').raw().toBuffer({ resolveWithObject: true })
    const { width, height } = alpha.info
    const values = alpha.data
    assert.ok(values[0] < 40 && values[Math.floor(height / 2) * width + Math.floor(width / 2)] > 225)
    const initial = await readFile(original)
    await assert.rejects(cutout(original, original), { code: 'EEXIST' })
    assert.deepEqual(await readFile(original), initial)
    const token = new AbortController()
    const work = recognize(sample, token.signal)
    setTimeout(() => token.abort(), 5)
    await assert.rejects(work, { name: 'AbortError' })
    assert.match(await recognize(label), /鲜橙气泡水/u)
  }
)
