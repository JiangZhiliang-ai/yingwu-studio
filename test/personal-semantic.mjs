// Exercise actual personal projects. Never read the live catalog or request an API.
import { Studio } from '../src/studio.mjs'
import { shutdown } from '../engines/local-vlm/index.mjs'
import { mkdtemp, readFile, writeFile, mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'

const data = JSON.parse(await readFile(process.argv[2] || new URL('./personal-cases.json', import.meta.url)))
const out = join(import.meta.dirname, '../验证/协调待办')
await mkdir(out, { recursive: true })
const folder = await mkdtemp(join(tmpdir(), 'personal-check-'))
const studio = new Studio(folder)
const product = {
  name: '保湿面霜',
  category: '普通',
  registration: '测试编号',
  evidence: '测试资料',
  effects: ['保湿', '舒缓'],
  facts: '保湿、舒缓',
  spec: '50克',
}
const rows = []
try {
  const run = async (kind) => {
    const { jobId } = await studio.execute('run', { id: v.id, rev: v.rev, kind })
    await studio.queue.idle()
    v = studio.view(v.id)
    const job = v.jobs.find((j) => j.id === jobId)
    assert.equal(job.status, 'done', job.message)
  }
  let v = await studio.create({ file: join(import.meta.dirname, '../assets/mori.png') })
  for (const platform of ['douyin', 'xiaohongshu']) {
    for (const [index, text] of [...data.risk, ...data.clean].entries()) {
      v = await studio.execute('change', {
        id: v.id,
        rev: v.rev,
        patch: { product, platform, draft: text, unreleased: true },
      })
      assert.ok(!v.doc.assist?.check && v.doc.unreleased)
      await run('check')
      const report = v.report
      assert.equal(report.semantic?.status, 'local', JSON.stringify(report.semantic))
      assert.equal(report.semantic.checked, 1)
      for (const h of report.hits) assert.equal(text.slice(h.start, h.end), h.word)
      const model = report.hits.some((h) => h.ruleId === 'SEMANTIC')
      const rules = report.hits.some((h) => h.ruleId !== 'SEMANTIC')
      if (report.hits.length)
        await assert.rejects(studio.execute('run', { id: v.id, rev: v.rev, kind: 'export' }), {
          code: 'REVIEW_REQUIRED',
        })
      rows.push({
        platform,
        text,
        expected: index < data.risk.length,
        rules,
        model,
        added: model && !rules,
        hit: rules || model,
        modelName: report.semantic.model,
        words: report.hits.map((h) => h.word),
      })
    }
    const group = rows.filter((x) => x.platform === platform)
    console.log(
      platform,
      '风险句',
      data.risk.length,
      '规则命中',
      group.filter((x) => x.expected && x.rules).length,
      '模型新增',
      group.filter((x) => x.expected && x.added).length,
      '合并命中',
      group.filter((x) => x.expected && x.hit).length,
      '正常句',
      data.clean.length,
      '误报',
      group.filter((x) => !x.expected && x.hit).length
    )
  }
  if (!process.argv[2]) assert.ok(rows.some((x) => x.expected && x.added))
  await writeFile(
    join(out, process.argv[2] ? '另测个人版.json' : '个人版逐句.json'),
    JSON.stringify(rows, null, 2)
  )
  if (!v.report.hits.length) {
    await run('export')
    for (const file of ['检查报告.json', '产出清单.json']) {
      const record = JSON.parse(await readFile(join(v.pack.path, file)))
      assert.equal(record.semantic.status, 'local')
    }
    assert.match(await readFile(join(v.pack.path, '用词检查.txt'), 'utf8'), /本机语义复核/)
    console.log('已验证个人版导出包内三份复核记录')
  }
} finally {
  await studio.close()
  shutdown()
  await rm(folder, { recursive: true, force: true })
}
