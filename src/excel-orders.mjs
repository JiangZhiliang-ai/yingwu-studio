import { createHash } from 'node:crypto'
import { constants, open, realpath } from 'node:fs/promises'
import { resolve, dirname, extname, isAbsolute } from 'node:path'
import sharp from 'sharp'
import { check, platforms, scenes, makeDoc, patchDoc } from './domain.mjs'
import { consistency } from './quality-text.mjs'
import { missingProfile } from '../content/cosmetics.mjs'
import { prepareOrder } from './batch-order.mjs'
import { xlsxRows } from './xlsx.mjs'

const digest = (value) => createHash('sha256').update(value).digest('hex')
const headers =
  '订单编号 商品名称 素材路径 平台 产出类型 规格 品牌 售价 卖点 发布文案 场景 图片比例 主标题 副标题 主图序号 视频比例 镜头图片序号 镜头秒数 镜头字幕 识别包装 类别 注册或备案编号 备案功效 功效依据'.split(
    ' '
  )
const split = (value) => (value ? value.split(/[|｜\n]/u).map((s) => s.trim()) : [])
const numeric = (value) => (/^\d+$/u.test(value) ? Number(value) : 0)
const choice = (items, value) => Object.keys(items).find((k) => k === value || items[k] === value)

function fromCells(c, errors) {
  for (const key of headers.slice(0, 3)) if (!c[key]) errors.push('请填写' + key)
  const platform = choice(platforms, c.平台 || '抖音'),
    scene = choice(scenes, c.场景 || '纯白背景')
  const video = c.产出类型 === '图文和视频'
  if (!platform) errors.push('平台可选抖音、小红书、京东或淘宝')
  if (!scene) errors.push('场景可选' + Object.values(scenes).join('、'))
  if (c.产出类型 && !video && c.产出类型 !== '图文') errors.push('产出类型请选择图文或图文和视频')
  if (c.识别包装 && !['是', '否'].includes(c.识别包装)) errors.push('识别包装请填写是或否')
  if (c.图片比例 && !['1:1', '3:4', '9:16', '16:9'].includes(c.图片比例))
    errors.push('图片比例请用文本填写，例如 3:4')
  if (c.视频比例 && !['1:1', '9:16', '16:9'].includes(c.视频比例))
    errors.push('视频比例请用文本填写，例如 9:16')
  const files = split(c.素材路径)
  check(files.length <= 100, '每行最多 100 张素材')
  const order = {
    id: c.订单编号,
    product: {
      name: c.商品名称,
      spec: c.规格 || '',
      facts: c.卖点 || '',
      brand: c.品牌 || '',
      price: c.售价 || '',
      ...(c.类别 ? { category: c.类别 } : {}),
      ...(c.注册或备案编号 ? { registration: c.注册或备案编号 } : {}),
      ...(c.备案功效 ? { effects: split(c.备案功效.replace(/[，、,]/g, '|')) } : {}),
      ...(c.功效依据 ? { evidence: c.功效依据 } : {}),
    },
    platform,
    video,
    analyze: c.识别包装 === '是',
    imageEngine: 'local',
    assets: files.map((file) => ({ file })),
    images: files.map((_, i) => ({
      asset: i + 1,
      scene,
      ratio: c.图片比例 || '3:4',
      title: c.主标题 || '',
      subtitle: c.副标题 || '',
    })),
    cover: numeric(c.主图序号 || '1'),
  }
  if (c.发布文案) order.draft = c.发布文案
  if (c.视频比例) order.ratio = c.视频比例
  const refs = split(c.镜头图片序号),
    seconds = split(c.镜头秒数),
    captions = split(c.镜头字幕)
  if (refs.length || seconds.length || captions.length || c.视频比例) {
    if (!video) errors.push('图文订单请清空视频比例和镜头设置')
    if (!refs.length && (seconds.length || captions.length)) errors.push('请先填写镜头图片序号')
    if (refs.length > 9) errors.push('每条短片最多 9 镜')
    if (seconds.length > 1 && seconds.length !== refs.length)
      errors.push('镜头秒数请填一个时长或与镜头逐项对应')
    if (captions.length && captions.length !== refs.length) errors.push('镜头字幕数应与镜头数一致')
    if (refs.length)
      order.shots = refs.slice(0, 9).map((n, i) => {
        const image = numeric(n)
        if (image < 1 || image > files.length)
          errors.push('镜头 ' + (i + 1) + ' 的图片序号应在 1 至 ' + files.length + ' 之间')
        return {
          image,
          seconds: seconds.length ? numeric(seconds.length === 1 ? seconds[0] : seconds[i]) : 3,
          caption: captions[i] || '',
        }
      })
  }
  return order
}

async function sheetOrders(data) {
  const [header, ...rows] = await xlsxRows(data)
  check(header?.number === 1 && !header.errors.length, '请在 Excel 第一行填写中文表头，禁止使用公式')
  const keys = [...header.cells.values()]
  check(new Set(keys).size === keys.length, 'Excel 表头不能重复')
  for (const key of headers.slice(0, 3)) check(keys.includes(key), 'Excel 缺少表头「' + key + '」')
  for (const key of keys)
    check(headers.includes(key), '未识别表头「' + key.slice(0, 40) + '」，请使用 Excel 模板')
  check(rows.length, '请在表头下填写订单')
  const entries = rows.map(({ number, cells, errors }) => {
    const unsafe = errors.length > 0
    const record = Object.create(null)
    for (const [column, value] of cells) {
      const key = header.cells.get(column)
      if (!key) errors.push(column + ' 列没有表头')
      else record[key] = value
    }
    let order = {}
    try {
      order = fromCells(record, errors)
    } catch (e) {
      errors.push(e.message)
    }
    return { line: '第 ' + number + ' 行', order, errors, unsafe }
  })
  return { orders: entries.map((x) => x.order), entries }
}

function jsonOrders(data) {
  let orders
  try {
    orders = JSON.parse(data.toString('utf8')).orders
  } catch {
    throw Error('订单 JSON 格式有误，请核对后重试')
  }
  check(Array.isArray(orders) && orders.length, '请使用包含 orders 列表的批量订单')
  const entries = []
  for (const [i, item] of orders.entries()) {
    const { variants, ...base } = item ?? {}
    const versions =
      variants === undefined ? [{}] : Array.isArray(variants) && variants.length ? variants : [null]
    check(entries.length + versions.length <= 500, '每次最多预览 500 份方案')
    for (const [j, v] of versions.entries()) {
      const errors = []
      if (
        !v ||
        typeof v !== 'object' ||
        Array.isArray(v) ||
        ['file', 'assets', 'product', 'variants'].some((k) => Object.hasOwn(v, k))
      )
        errors.push('请在商品层填写商品资料和素材，在 variants 中填写方案')
      entries.push({
        line: '商品 ' + (i + 1) + (variants ? ' 方案 ' + (j + 1) : ''),
        order: { ...base, ...v },
        errors,
      })
    }
  }
  // Retain the original objects, order and relative paths for JSON checkpoints.
  return { orders, entries }
}

// Simulate the same editable fields as the studio, without a project, models
// or filesystem writes. This also applies its existing spec/price checks.
function validateFields(o) {
  const d = makeDoc(o.product.name)
  const patch = {}
  for (const key of [
    'product',
    'platform',
    'creative',
    'voice',
    'voiceName',
    'ratio',
    'draft',
    'customWords',
  ])
    if (o[key] !== undefined) patch[key] = o[key]
  patchDoc(d, patch)
  for (const [i, { asset, creative, seed, ...style }] of o.images.entries()) {
    patchDoc(d, {
      style: { scene: 'white', ratio: '3:4', title: '', subtitle: '', ...style },
      creative,
      sceneSeed: seed,
    })
    const id = String(i + 1)
    d.outputImages.push(id)
    d.artifacts.push({ id, kind: 'image', productSnapshot: d.product, style: d.style })
  }
  d.selected = String(o.cover ?? o.images.length)
  if (o.shots)
    patchDoc(d, {
      shots: o.shots.map(({ image, ...q }) => ({ seconds: 3, caption: '', ...q, imageId: String(image) })),
    })
  const issues = consistency(d)
  const missing = missingProfile(d.product)
  if (missing.length)
    issues.push({
      severity: 'warning',
      label: '信息不足',
      message: '导出前需补齐' + missing.join('、') + '。其他商品请明确选择非化妆品。',
    })
  return issues
}

// Check the same file handle we read, keep byte limits even if a writer
// replaces the path mid-check, and avoid blocking on named pipes.
async function boundedRead(path, limit, message) {
  const handle = await open(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW)
  try {
    const meta = await handle.stat()
    check(meta.isFile() && meta.size > 0 && meta.size <= limit, message)
    const bytes = Buffer.allocUnsafe(meta.size)
    let offset = 0
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset)
      check(bytesRead > 0, '文件读取期间发生变化，请重新选择')
      offset += bytesRead
    }
    return bytes
  } finally {
    await handle.close()
  }
}
async function imageHash(path) {
  const bytes = await boundedRead(path, 50 * 1024 * 1024, '请选择 50 MB 以内的图片')
  const magic = bytes.subarray(0, 12).toString('hex')
  check(/^(89504e470d0a1a0a|ffd8ff|52494646.{8}57454250)/u.test(magic), '仅支持 JPG、PNG 或 WebP 图片')
  let info
  try {
    info = await sharp(bytes, { limitInputPixels: 64e6 }).metadata()
  } catch {
    throw Error('无法读取图片，请检查格式和像素尺寸')
  }
  check(['png', 'jpeg', 'webp'].includes(info.format), '仅支持 JPG、PNG 或 WebP 图片')
  return digest(bytes)
}

async function inspectAsset(file, dir, hashes) {
  check(
    typeof file === 'string' &&
      file.length <= 1024 &&
      !/^(?:[a-z][a-z\d+.-]*:|\/\/|\\\\)|[\0\r\n]/iu.test(file) &&
      /\.(?:jpe?g|png|webp)$/iu.test(file),
    '请填写本机 JPG、PNG 或 WebP 图片路径'
  )
  const path = resolve(dir, file)
  const actual = await realpath(path)
  check(/\.(?:jpe?g|png|webp)$/iu.test(actual), '请直接选择图片文件')
  if (!hashes.has(path)) hashes.set(path, await imageHash(actual))
  return actual
}

async function orderBytes(file) {
  check(
    typeof file === 'string' && isAbsolute(file) && ['.json', '.xlsx'].includes(extname(file).toLowerCase()),
    '请选择 Excel 或 JSON 订单'
  )
  const bytes = await boundedRead(file, 8 * 1024 * 1024 - 1, '请选择小于 8 MB 的非空订单文件')
  return { bytes, orderHash: digest(bytes) }
}

export async function inspectOrders(file, expected, signal) {
  const { bytes, orderHash } = await orderBytes(file)
  check(!expected || expected === orderHash, '订单已修改，请重新选择并预览')
  const excel = extname(file).toLowerCase() === '.xlsx'
  const { orders, entries } = excel ? await sheetOrders(bytes) : jsonOrders(bytes)
  const hashes = new Map(),
    ids = new Map(),
    copies = new Map(),
    rows = []
  let totalAssets = 0
  for (const { line, order: o, errors, unsafe } of entries) {
    signal?.throwIfAborted()
    const id = String(o.id ?? '').trim()
    const files = [],
      warnings = []
    const row = {
      line,
      id,
      product: String(o.product?.name ?? ''),
      spec: String(o.product?.spec ?? ''),
      price: String(o.product?.price ?? ''),
      platform: platforms[o.platform ?? 'douyin'],
      video: o.video !== false,
      shots: Array.isArray(o.shots)
        ? o.shots
            .slice(0, 9)
            .map((s) => s?.image)
            .join('、')
        : '',
      images: o.images?.length,
      files,
      errors,
      warnings,
    }
    rows.push(row)
    if (unsafe) continue
    if (excel && id) {
      if (id.length > 80) errors.push('订单编号限 80 字以内')
      if (ids.has(id)) errors.push('订单编号与' + ids.get(id) + '重复')
      else ids.set(id, line)
      const { id: _, ...body } = o,
        key = digest(JSON.stringify(body))
      if (copies.has(key)) errors.push('商品和方案与' + copies.get(key) + '重复')
      else copies.set(key, line)
    }
    const assets = Array.isArray(o.assets) ? o.assets : [{ file: o.file }]
    check((totalAssets += assets.length) <= 2000, '每次预览最多引用 2000 张素材，请分批提交')
    for (const [i, a] of assets.entries()) {
      signal?.throwIfAborted()
      try {
        const path = await inspectAsset(a?.file, dirname(file), hashes)
        if (excel && files.includes(path)) errors.push('素材 ' + (i + 1) + ' 与前面的图片路径重复')
        files.push(path)
      } catch (e) {
        const msg =
          e.code === 'ENOENT' ? '找不到图片' : e.code && e.code !== 'INVALID' ? '无法读取本机图片' : e.message
        errors.push('素材 ' + (i + 1) + ' ' + msg + ' ' + String(a?.file ?? '').slice(0, 120))
      }
    }
    let checked
    try {
      checked = prepareOrder(o, dirname(file), 100)
    } catch (e) {
      errors.push(e.message)
      // A bad Excel shot index must not hide a separate conflict in the
      // product text. Validate the remaining cells with the same studio rules.
      if (!excel || !o.images?.length || !o.product?.name) continue
      checked = { ...o, shots: undefined, cover: 1 }
    }
    try {
      for (const issue of validateFields(checked)) {
        const list = issue.severity === 'error' ? errors : warnings
        const msg = issue.label + ' ' + issue.message
        if (!list.includes(msg)) list.push(msg)
      }
    } catch (e) {
      errors.push(e.message)
    }
  }
  signal?.throwIfAborted()
  const errors = rows.filter((r) => r.errors.length).length
  return { orders, rows, errors, orderHash, hashes, assetHash: digest(JSON.stringify([...hashes])) }
}
