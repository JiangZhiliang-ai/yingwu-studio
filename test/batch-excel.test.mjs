import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, mkdir, writeFile, readFile, copyFile, readdir } from 'node:fs/promises'
import { join, dirname, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { DesktopBatch } from '../src/desktop-batch.mjs'
import { inspectOrders } from '../src/excel-orders.mjs'
import { runBatch } from '../src/batch.mjs'

const root = resolve(import.meta.dirname, '..')
async function playground(t) {
  const dir = await mkdtemp(join(tmpdir(), 'excel-order-'))
  const app = new DesktopBatch(dir)
  t.after(async () => {
    await app.close()
    await rm(dir, { force: true, recursive: true })
  })
  return { app, dir }
}

// Small, intentionally incomplete OOXML inputs exercise reader failures
// independently of the shipped workbook and without Excel automation.
async function sample(dir, body, extra = {}) {
  const source = join(dir, 'sample')
  const parts = {
    'xl/workbook.xml': '<workbook><sheets><sheet r:id="one" name="订单"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels':
      '<Relationships><Relationship Id="one" Type="test/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml': '<worksheet><sheetData>' + body + '</sheetData></worksheet>',
    ...extra,
  }
  for (const [file, value] of Object.entries(parts)) {
    const path = join(source, file)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, value)
  }
  const file = join(dir, '单品.xlsx')
  execFileSync('/usr/bin/zip', ['-q', '-r', file, '.'], { cwd: source })
  return file
}
const line = (n, values) =>
  '<row r="' +
  n +
  '">' +
  values
    .map(
      (x, i) => '<c r="' + String.fromCharCode(65 + i) + n + '" t="inlineStr"><is><t>' + x + '</t></is></c>'
    )
    .join('') +
  '</row>'
const header = line(1, [
  '订单编号',
  '商品名称',
  '素材路径',
  '规格',
  '发布文案',
  '产出类型',
  '镜头图片序号',
  '镜头秒数',
])
test('模板及其图片在本资料库中可直接预览，模板被修改后再次获取不覆盖原件', async (t) => {
  const { dir, app } = await playground(t)
  const file = app.handle('batchTemplate')
  assert.equal(app.handle('batchTemplate'), file)
  const b = await app.handle('batchPreview', { file })
  assert.equal(b.errors, 0)
  assert.ok(b.token)
  assert.equal(b.rows[0].platform, '京东')
  assert.equal(b.rows[1].files.length, 2)
  assert.equal(b.rows[1].line, '第 3 行')
  assert.equal(app.status().busy, false)
  assert.deepEqual(await readdir(dir), ['订单模板'])
  const { orders } = await inspectOrders(file)
  assert.equal(orders[0].assets[0].file, '../assets/mori.png')
  assert.deepEqual(
    orders[1].shots.map((s) => s.image),
    [1, 2]
  )
  await writeFile(file, '修改后的原件')
  await assert.rejects(app.handle('batchStart', { token: b.token }), /订单已修改/)
  await assert.rejects(app.handle('batchStart', { token: b.token }), { code: 'STALE' })
  assert.notEqual(app.handle('batchTemplate'), file)
  assert.equal(await readFile(file, 'utf8'), '修改后的原件')
})
test('逐行定位缺失素材、规格或价格冲突、重复行、镜头序号与秒数，预检失败禁止启动', async (t) => {
  const { dir, app } = await playground(t)
  await copyFile(join(root, 'assets/mori.png'), join(dir, '正面.png'))
  const valid = ['01', '鲜橙水', '正面.png', '330 mL']
  const file = await sample(
    dir,
    header +
      line(2, valid) +
      line(4, ['02', '鲜橙水', '无图.jpg', '330 mL', '500 mL']) +
      line(5, ['03', '鲜橙水', '正面.png', '330 mL', '', '图文和视频', '2']) +
      line(6, valid) +
      line(7, ['07', '鲜橙水', '正面.png', '330 mL', '', '图文和视频', '1', '9']) +
      line(8, ['08', '鲜橙水', 'https://example.invalid/test.png', '330 mL'])
  )
  const b = await app.handle('batchPreview', { file })
  assert.equal(b.errors, 5, JSON.stringify(b))
  assert.equal(b.token, null)
  assert.equal(b.rows[1].line, '第 4 行')
  assert.match(b.rows[1].errors.join(), /找不到图片/)
  assert.match(b.rows[1].errors.join(), /500 ml/iu)
  assert.match(b.rows[2].errors.join(), /镜头 1/)
  assert.match(b.rows[3].errors.join(), /编号与第 2 行重复/)
  assert.match(b.rows[4].errors.join(), /2 到 8 秒/)
  assert.match(b.rows[5].errors.join(), /本机/)
  await assert.rejects(app.handle('batchStart', { file }), { code: 'STALE' })
  assert.equal(app.status().base, null)
})
test('读取 Excel 共享文本，拒绝公式、隐藏行和外部链接', async (t) => {
  const { dir } = await playground(t)
  await copyFile(join(root, 'assets/mori.png'), join(dir, 'a.png'))
  const body =
    header +
    '<row r="2"><c r="A2" t="s"><v>0</v></c><c r="B2" t="str"><v>茶</v></c><c r="C2" t="str"><v>a.png</v></c></row>' +
    '<row r="3"><c r="A3"><f>SUM(1,1)</f><v>2</v></c></row>' +
    '<row r="4" hidden="1"><c r="A4"><v>2</v></c></row>'
  const file = await sample(dir, body, {
    'xl/sharedStrings.xml': '<sst><si><r><t>00</t></r><r><t>1</t></r></si></sst>',
  })
  const result = await inspectOrders(file)
  assert.equal(result.rows[0].id, '001')
  assert.match(result.rows[1].errors.join(), /A3.*公式/)
  assert.match(result.rows[2].errors.join(), /隐藏/)
  await sample(dir, body, {
    '_rels/.rels':
      '<Relationships><Relationship TargetMode="External" Target="https://example.invalid/"/></Relationships>',
  })
  await assert.rejects(inspectOrders(file), /外部链接/)
})
test('损坏、过大、无表头或重复表头均不能启动，旧预览凭证随新订单失效', async (t) => {
  const { app, dir } = await playground(t)
  const previous = await app.preview(app.template())
  const file = join(dir, '错误.xlsx')
  await writeFile(file, 'a')
  await assert.rejects(app.preview(file), /另存/)
  await assert.rejects(app.start(previous.token), { code: 'STALE' })
  await writeFile(file, Buffer.alloc(8 * 1024 * 1024))
  await assert.rejects(app.preview(file), /8 MB/)
  await assert.rejects(app.preview(await sample(dir, line(1, ['编号']))), /缺少表头/)
  await assert.rejects(app.preview(await sample(dir, line(1, ['平台', '平台']))), /表头不能重复/)
  assert.equal(app.status().base, null)
})
test('原 JSON 方案与相对路径保持不变，预览后素材替换和排队期间换图均阻止误用', async (t) => {
  const { app, dir } = await playground(t)
  const source = join(root, 'docs/批量任务示例.json')
  const preview = await inspectOrders(source)
  assert.deepEqual(preview.orders, JSON.parse(await readFile(source, 'utf8')).orders)
  assert.equal(preview.errors, 0)
  assert.equal(preview.rows.length, 3)
  const file = app.template()
  const b = await app.preview(file)
  const { orders, hashes } = await inspectOrders(file)
  await copyFile(join(root, 'assets/beach.png'), b.rows[0].files[0])
  await assert.rejects(app.start(b.token), /素材已在预览后修改/)
  const result = await runBatch({
    orders,
    dir: dirname(file),
    out: join(dir, 'run'),
    expectedAssets: hashes,
    signal: new AbortController().signal,
  })
  assert.equal(result.totals.failed, 2)
  assert.match(result.entries[0].error, /预览后修改/)
  assert.equal(result.totals.callsThisRun, 0)
})

test('表格插行、重排后复用原任务，清理后同名编号独立，改单行只重算单行', async (t) => {
  const { Studio } = await import('../src/studio.mjs')
  const { default: sharp } = await import('sharp')
  const { dir } = await playground(t)
  const out = join(dir, '成品')
  await sharp({ create: { width: 32, height: 32, channels: 3, background: 'green' } })
    .png()
    .toFile(join(dir, 'a.png'))
  // Keep real workflow state, revisions, usage, file checks, and input hashes.
  class Local extends Studio {
    constructor(home) {
      super(home, async ({ doc, stage, job }) => {
        await mkdir(stage)
        const filename = 'result.txt'
        await writeFile(join(stage, filename), doc.product.name)
        if (job.kind === 'image') return { filename, style: doc.style }
        if (job.kind === 'check')
          return {
            filename,
            report: { semantic: { status: 'local', added: 0 }, hits: [], ocr: [], supported: true },
          }
        if (job.kind === 'export') return { files: [filename], warnings: [] }
        return { filename }
      })
    }
  }
  const run = async (items, resume = true) => {
    const file = await sample(
      dir,
      header + items.map(([id, name], i) => line(i + 2, [id, name, 'a.png', '330 mL', name])).join('')
    )
    const { orders, errors, hashes } = await inspectOrders(file)
    assert.equal(errors, 0)
    const result = await runBatch({
      dir,
      out,
      orders,
      resume,
      stableIds: true,
      expectedAssets: hashes,
      Studio: Local,
      signal: new AbortController().signal,
    })
    assert.equal(result.totals.failed, 0, JSON.stringify(result.entries))
    return result
  }
  const a = ['A/1', '柠檬水'],
    b = ['A:1', '橙汁'],
    c = ['C', '雪梨汁']
  const first = await run([a, b], false)
  const reordered = await run([c, b, a])
  assert.notEqual(first.entries[0].folder, first.entries[1].folder)
  assert.equal(reordered.totals.skipped, 2)
  assert.equal(reordered.entries[2].folder, first.entries[0].folder)
  const edited = await run([['A/1', '葡萄汁'], c, b])
  assert.equal(edited.totals.skipped, 2)
  assert.notEqual(edited.entries[0].folder, first.entries[0].folder)
  assert.ok((await readdir(out)).includes(first.entries[0].folder))
  const repeated = await run([c, b, ['A/1', '葡萄汁']])
  assert.equal(repeated.totals.skipped, 3)
  assert.equal(repeated.totals.callsThisRun, 0)
})

test('同一行列出路径、镜头和价格问题，取消预检或确认后旧令牌不可重放', async (t) => {
  const { app, dir } = await playground(t)
  const file = await sample(
    dir,
    line(1, ['订单编号', '商品名称', '素材路径', '售价', '发布文案', '产出类型', '镜头图片序号']) +
      line(8, ['AA', '香瓜', '丢失.png', '9 元', '售价 19 元', '图文和视频', '2'])
  )
  const b = await app.preview(file)
  assert.equal(b.errors, 1)
  assert.match(b.rows[0].errors.join(), /找不到图片/)
  assert.match(b.rows[0].errors.join(), /镜头 1/)
  assert.match(b.rows[0].errors.join(), /19/)
  const path = app.template()
  const starting = app.preview(path)
  app.stop()
  await assert.rejects(starting, { name: 'AbortError' })
  const preview = await app.preview(path)
  const confirm = app.start(preview.token)
  await assert.rejects(app.start(preview.token), { code: 'BUSY' })
  app.stop()
  await assert.rejects(confirm, { name: 'AbortError' })
  await assert.rejects(app.start(preview.token), { code: 'STALE' })
  assert.equal(app.status().base, null)
})
