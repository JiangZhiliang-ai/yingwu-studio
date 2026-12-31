import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { resolve } from 'node:path'
import { plan, copyGuide, status, analyze, generateCopy, renderPoster } from './index.mjs'
const product = { name: 'MORI 鲜橙气泡水', spec: '330 mL', facts: '清爽口感，玻璃瓶' }
const source = resolve(import.meta.dirname, '../../assets/mori.png')
test('本地八段摄影方案响应画幅、海报和平台', async () => {
  const a = await plan({ product, platform: 'douyin', ratio: '3:4', scene: 'beach' })
  assert.equal(a.category, '食品')
  assert.equal(a.usage, 'scene')
  assert.equal(Object.keys(a.modules).length, 8)
  assert.ok(a.reference.ref.includes('美食'))
  assert.match(a.prompt, /3:4/)
  assert.match(a.prompt, /液体透亮/)
  assert.match(a.prompt, /海边/)
  assert.doesNotMatch(a.prompt, /厨房/)
  const b = await plan({ product, platform: 'jd', ratio: '9:16', title: '鲜橙入夏', scene: 'garden' })
  assert.equal(b.usage, 'selling_point')
  assert.match(b.prompt, /鲜橙入夏/)
  assert.match(b.prompt, /京东/)
  assert.match(b.prompt, /阳光果园/)
  assert.doesNotMatch(b.prompt, /厨房/)
  const c = await plan({ product: { name: '包装盒' }, platform: 'taobao', scene: 'white' })
  assert.equal(c.usage, 'main')
  assert.equal(c.categorySource, 'generic')
  assert.match(c.prompt, /纯白/)
})
test('平台规则和空洞词提示，明确小红书边界', async () => {
  const a = await copyGuide({ product: { ...product, facts: '好用、限时' }, platform: 'jd' })
  assert.equal(a.supported, true)
  assert.ok(a.warnings.includes('好用') && a.warnings.includes('限时'))
  assert.ok(a.role.includes('京东'))
  const b = await copyGuide({ product, platform: 'xiaohongshu' })
  assert.equal(b.supported, false)
})
test('化妆品按商品名细分拍摄方案，备案类别不当作拍摄品类', async () => {
  for (const [name, sub] of [
    ['玻尿酸面霜', '护肤'],
    ['哑光口红', '彩妆'],
    ['木质香水', '香水'],
    ['清爽防晒乳', '防晒'],
    ['牛奶沐浴露', '洗护'],
  ]) {
    const a = await plan({ product: { name, category: '普通' }, platform: 'taobao' })
    assert.deepEqual([a.category, a.subcategory], ['美妆', sub])
  }
  const coat = await copyGuide({ product: { name: '防晒衣' }, platform: 'jd' })
  assert.equal(coat.category, '服饰')
  const drink = await copyGuide({ product: { ...product, category: '非化妆品' }, platform: 'jd' })
  assert.equal(drink.category, '食品')
})
test('缺少配置不得请求云端，错误不会包含凭证', async () => {
  // Restrict this test unconditionally, including on configured machines.
  const old = process.env.STUDIO_POSTER_CLOUD
  delete process.env.STUDIO_POSTER_CLOUD
  try {
    assert.equal(status().render, false)
    for (const fn of [renderPoster, analyze, generateCopy]) {
      await assert.rejects(fn({ source, product }), { code: 'POSTER_NOT_CONFIGURED' })
    }
  } finally {
    if (old !== undefined) process.env.STUDIO_POSTER_CLOUD = old
  }
})
test('识别与三平台文案流程，注入合成的推理响应验证接口', async () => {
  const calls = []
  const infer = async ({ messages, max_tokens }) => {
    calls.push(messages)
    if (Array.isArray(messages.at(-1).content)) {
      assert.equal(max_tokens, 384)
      assert.match(messages.at(-1).content[1].image_url.url, /^data:image\/png;base64,/)
      return JSON.stringify({
        category: '食品 > 饮料 > 气泡水',
        product_name: '鲜橙气泡水',
        selling_points: [{ dimension: '包装', description: '橙色罐装' }],
      })
    }
    assert.equal(max_tokens, 128)
    return '1. 橙色罐装，MORI 鲜橙气泡水 330 mL。\n2. 这款 MORI 鲜橙气泡水，清爽口感，橙色罐装。'
  }
  const a = await analyze({ source, infer })
  assert.equal(calls.length, 4)
  assert.equal(a.product.name, '饮料')
  for (const k of ['taobao', 'jd', 'douyin']) assert.ok(a.copies[k].length > 0)
  const copy = await generateCopy({ product, platform: 'taobao', infer })
  assert.equal(copy.length, 2)
  assert.equal(calls.length, 5)
  await assert.rejects(analyze({ source, infer: async () => 'invalid' }), { code: 'POSTER_EXECUTION' })
  await assert.rejects(generateCopy({ product, platform: 'xiaohongshu', infer }), { code: 'POSTER_INPUT' })
  assert.equal(calls.length, 5)
})
test('内存拦截网络层，验证识别、三平台文案、合成和参考图生图六次请求', async () => {
  const { stdout } = await promisify(execFile)(
    resolve(import.meta.dirname, '.venv/bin/python'),
    ['-I', '-B', 'mock_cloud.py'],
    { cwd: import.meta.dirname, env: { PATH: '/usr/bin:/bin' } }
  )
  assert.match(stdout, /verified 6 requests/)
})
test('取消会回收等待本地推理的 Python 进程', async () => {
  const controller = new AbortController()
  const infer = () => {
    setTimeout(() => controller.abort(), 15)
    return new Promise(() => {})
  }
  await assert.rejects(generateCopy({ product, platform: 'jd', infer, signal: controller.signal }), {
    name: 'AbortError',
  })
})
test('未证实的配方、价格、认证和饮料子类不能进入输出', async () => {
  const infer = async ({ messages }) =>
    Array.isArray(messages.at(-1).content)
      ? JSON.stringify({
          category: '食品 > 果汁',
          product_name: 'mori 低糖鲜橙汁',
          selling_points: [
            { dimension: '成分', description: '有机认证，低糖配方，99元' },
            { dimension: '口味', description: '新鲜橙汁，健康果饮，含维生素' },
            { dimension: '包装', description: '橙色罐装330mL' },
          ],
        })
      : '橙色罐装，健康果饮仅99元！低糖配方，有机认证。\n330 mL 新鲜橙汁，健康清爽，低糖配方。'
  const out = await analyze({ infer, source, ocr: 'mori\nORANGE\n330mL' })
  assert.equal(out.product.name, 'mori 饮料')
  assert.ok(out.requiresConfirmation)
  const copy = await generateCopy({ platform: 'jd', product, infer })
  assert.doesNotMatch(JSON.stringify([out, copy]), /低糖|配方|健康|认证|维生素|有机|橙汁|99元|果汁/)
  assert.equal(copy[0], 'MORI 鲜橙气泡水 ｜ 330 mL')
})
