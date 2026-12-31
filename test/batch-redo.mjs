// End-to-end Excel production test inside a new, temporary personal library.
import { mkdtemp, readFile, writeFile, rm, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { DesktopBatch } from '../src/desktop-batch.mjs'
const home = await mkdtemp(join(tmpdir(), '单行重做-'))
const batch = new DesktopBatch(home)
try {
  const file = batch.template()
  const resume = async () => {
    const { token, errors } = await batch.handle('batchPreview', { file })
    assert.equal(errors, 0)
    await batch.handle('batchStart', { token })
    await batch.finished
    return batch.status().records[0]
  }
  const first = await resume()
  assert.equal(first.totals.done, 2, JSON.stringify(first))
  const folder = first.folder
  const state = async () => JSON.parse(await readFile(join(folder, '批量汇总.json'), 'utf8'))
  const a = await state()
  const edit = join(folder, a.entries[0].folder, '手动补充.txt')
  await writeFile(edit, '保留原始修改')
  const changed = await resume()
  const redoId = changed.entries[0].redoId
  assert.ok(redoId && changed.ready && changed.entries[1].reused)
  await assert.rejects(batch.handle('batchRedo', { folder: home, redoId }))
  await batch.handle('batchRedo', { folder, redoId })
  await batch.finished
  const b = await state()
  assert.equal(b.totals.done, 2, JSON.stringify(b.entries))
  assert.match(b.entries[0].folder, /重做1$/)
  assert.equal(b.entries[1].folder, a.entries[1].folder)
  assert.equal(b.totals.callsThisRun, b.entries[0].usage.calls)
  assert.equal(await readFile(edit, 'utf8'), '保留原始修改')
  assert.ok((await readdir(join(folder, b.entries[0].folder))).length > 0)
  await assert.rejects(batch.handle('batchRedo', { folder, redoId }))
  const again = await resume()
  assert.equal(again.totals.skipped, 2)
  assert.equal(again.totals.callsThisRun, 0)
  console.log(
    JSON.stringify(
      {
        initial: a.entries.map((e) => e.folder),
        modified: changed.entries[0].error,
        after: b.entries.map((e) => e.folder),
        manual: await readFile(edit, 'utf8'),
        redoCalls: b.totals.callsThisRun,
        reused: again.totals.skipped,
        nextCalls: again.totals.callsThisRun,
      },
      null,
      2
    )
  )
} finally {
  await batch.close()
  await rm(home, { recursive: true, force: true })
}
