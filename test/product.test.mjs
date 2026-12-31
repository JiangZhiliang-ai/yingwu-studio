import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { grid } from '../engines/product/index.mjs'

const src = join(import.meta.dirname, '../assets/mori.png')
test('本机合成器生成九格构图和九张独立图片', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), '产品网格-'))
  t.after(() => rm(dir, { force: true, recursive: true }))
  const result = await grid({ source: src, keepCells: true, output: join(dir, 'grid.png') })
  assert.equal(result.cells.length, 9)
  const sheet = await sharp(result.output).metadata()
  assert.equal(sheet.width, 1568)
  for (const [i, cell] of result.cells.entries()) {
    const fragment = await sharp(result.output)
      .extract({ left: 8 + (i % 3) * 520, top: 8 + Math.floor(i / 3) * 520, width: 512, height: 512 })
      .raw()
      .toBuffer()
    assert.ok(fragment.equals(await sharp(cell).raw().toBuffer()))
  }
})
test('GRSAI 的两段提交、查询、读回和引用经过本机桩验证，未配置时拒绝出网', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), '本机收发-'))
  t.after(() => rm(dir, { force: true, recursive: true }))
  delete process.env.STUDIO_GRID_CLOUD
  const req = {
    source: src,
    cloud: true,
    output: join(dir, 'grid.png'),
    scenes: [join(import.meta.dirname, '../media/scenes/beach.jpg')],
    prompt: '夏季促销',
    ratio: '3:4',
  }
  await assert.rejects(grid(req), /未启用/)
  const image = await sharp(src).resize(48, 64).png().toBuffer()
  let url
  const submissions = [],
    retrieved = []
  const server = createServer(async (request, response) => {
    if (request.url === '/output') {
      response.writeHead(200, { 'Content-Type': 'image/png' })
      response.end(image)
      return
    }
    let input = ''
    for await (const chunk of request) input += chunk
    const data = JSON.parse(input)
    if (request.headers.authorization !== 'Bearer sample-only') return response.writeHead(401).end()
    if (request.url === '/v1/draw/nano-banana') {
      submissions.push(data)
      response.end(JSON.stringify({ code: 0, data: { id: 't' + submissions.length } }))
    } else if (request.url === '/v1/draw/result') {
      retrieved.push(data.id)
      response.end(
        JSON.stringify({ code: 0, data: { status: 'succeeded', results: [{ url: url + '/output' }] } })
      )
    } else response.writeHead(404).end()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  url = 'http://127.0.0.1:' + server.address().port
  Object.assign(process.env, { GRSAI_API_BASE: url, GRSAI_API_KEY: 'sample-only', STUDIO_GRID_CLOUD: '1' })
  const result = await grid(req)
  assert.equal(submissions.length, 2)
  assert.deepEqual(retrieved, ['t1', 't2'])
  assert.ok(submissions[0].urls[0].startsWith('data:image/png;base64,'))
  assert.equal(submissions[1].urls.length, 2)
  assert.ok(submissions[1].urls.every((url) => url.startsWith('data:image/')))
  assert.equal(submissions[1].aspectRatio, '3:4')
  assert.ok(submissions[1].prompt.includes('夏季促销'))
  assert.equal((await sharp(result.cells[0]).metadata()).height, 64)
})
