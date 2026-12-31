// Never use the live studio, its cloud configuration or existing delivery folders.
import { readFile } from 'node:fs/promises'
import { resolve, dirname } from 'node:path'
import { runBatch, runSingle } from './batch.mjs'

const [, , file, target, ...options] = process.argv
if (!file || !target || options.some((o) => o !== '--resume' && !/^--redo=[a-f0-9]{64}-\d+$/.test(o))) {
  console.log('用法  npm run produce -- 订单文件.json或.xlsx 输出文件夹 [--resume [--redo=汇总中的redoId]]')
  process.exit(file === '--help' ? 0 : 2)
}
const out = resolve(target)
const resume = options.includes('--resume')
const redoId = options.find((o) => o.startsWith('--redo='))?.slice(7)
if (redoId && !resume) throw Error('重做需要同时指定 --resume')
process.env.STUDIO_HOME = out
process.env.STUDIO_OFFLINE = '1'
const { Studio } = await import('./studio.mjs')
const controller = new AbortController()
for (const [name, code] of [
  ['SIGINT', 130],
  ['SIGTERM', 143],
]) {
  process.once(name, () => {
    controller.abort()
    process.exitCode = code
    console.error('已请求取消，将在当前任务停止后退出。')
  })
}
let config, expectedAssets
const excel = /\.xlsx$/iu.test(file)
if (excel || process.env.STUDIO_ORDER_HASH) {
  const { inspectOrders } = await import('./excel-orders.mjs')
  const batch = await inspectOrders(resolve(file), process.env.STUDIO_ORDER_HASH, controller.signal)
  if (batch.errors) {
    for (const row of batch.rows) if (row.errors.length) console.error(row.line, row.errors.join('。'))
    process.exit(1)
  }
  if (process.env.STUDIO_ASSET_HASH && batch.assetHash !== process.env.STUDIO_ASSET_HASH)
    throw Error('素材已在预览后修改，请重新选择订单')
  config = { orders: batch.orders }
  expectedAssets = batch.hashes
} else config = JSON.parse(await readFile(resolve(file), 'utf8'))
const input = {
  expectedAssets,
  stableIds: excel,
  Studio,
  dir: dirname(resolve(file)),
  out,
  signal: controller.signal,
  progress: (message) => console.log(message),
}
if (Object.hasOwn(config, 'orders')) {
  const batch = await runBatch({ ...input, orders: config.orders, resume, redoId })
  console.log(JSON.stringify({ output: out, ...batch.totals }))
  if (batch.totals.failed) process.exitCode ??= 1
} else {
  if (resume || config.variants) throw new Error('续跑或多版本生产请使用 orders 批量任务格式')
  const result = await runSingle({ ...input, order: config })
  console.log(JSON.stringify(result))
}
