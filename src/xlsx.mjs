import { fromBufferPromise } from 'yauzl'
import { SaxesParser } from 'saxes'
import { crc32 } from 'node:zlib'
import { check } from './domain.mjs'

// Read only the order cells. No embedded objects, Office automation,
// formula evaluation, disk extraction or external resource resolution.
function xml(data, { open, close, text }) {
  const parser = new SaxesParser()
  let depth = 0
  const local = (name) => name.split(':').at(-1)
  parser.on('doctype', () => check(false, '请使用不含外部声明的 Excel 文件'))
  parser.on('opentag', (tag) => {
    check(++depth <= 40, 'Excel 文件结构过深')
    open?.(local(tag.name), tag.attributes)
  })
  parser.on('closetag', (tag) => {
    depth--
    close?.(local(tag.name))
  })
  if (text) {
    parser.on('text', text)
    parser.on('cdata', text)
  }
  parser.write(data).close()
}
async function parts(bytes) {
  const archive = await fromBufferPromise(bytes, { strictFileNames: true })
  const docs = new Map(),
    names = new Set()
  let total = 0
  try {
    check(archive.entryCount <= 256, 'Excel 文件内容过多，请仅保留订单和填写说明')
    for await (const entry of archive.eachEntry()) {
      const { fileName: name, uncompressedSize: size } = entry
      check(!names.has(name) && !entry.isEncrypted(), 'Excel 包含重复或加密的文件')
      names.add(name)
      check((total += size) <= 32 * 1024 * 1024 && size <= 12 * 1024 * 1024, 'Excel 解压内容过大，请精简表格')
      check(
        !/vbaProject|externalLinks|embeddings|activeX|macrosheets/iu.test(name),
        '请移除宏、嵌入对象和外部链接'
      )
      if (!/^(xl\/(sharedStrings|workbook|worksheets\/sheet\d+)\.xml|.*\.rels)$/u.test(name)) continue
      const chunks = []
      let count = 0
      const source = await archive.openReadStreamPromise(entry)
      for await (const bytes of source) {
        check((count += bytes.length) <= size, 'Excel 数据大小有误')
        chunks.push(bytes)
      }
      const raw = Buffer.concat(chunks)
      check(count === size && crc32(raw) === entry.crc32, 'Excel 文件内容不完整')
      const value = new TextDecoder('utf-8', { fatal: true }).decode(raw)
      if (name.endsWith('.rels'))
        xml(value, {
          open(tag, attr) {
            if (tag === 'Relationship')
              check(
                !attr.TargetMode || attr.TargetMode === 'Internal',
                '请移除 Excel 外部链接，图片请填写本机路径'
              )
          },
        })
      docs.set(name, value)
    }
  } finally {
    archive.close()
  }
  return docs
}
function orderSheet(docs) {
  const sheets = [],
    targets = new Map()
  xml(docs.get('xl/workbook.xml'), {
    open(tag, attr) {
      if (tag === 'sheet')
        sheets.push({
          name: attr.name,
          state: attr.state,
          id: attr[Object.keys(attr).find((k) => k.endsWith(':id'))],
        })
    },
  })
  const sheet = sheets.length === 1 ? sheets[0] : sheets.find((s) => s.name === '订单')
  check(sheet?.id && (!sheet.state || sheet.state === 'visible'), '请保留可见的「订单」工作表')
  xml(docs.get('xl/_rels/workbook.xml.rels'), {
    open(tag, attr) {
      if (tag === 'Relationship' && attr.Type?.endsWith('/worksheet')) {
        const name = attr.Target?.replace(/^\/?xl\//u, '')
        check(/^worksheets\/sheet\d+\.xml$/u.test(name) && !targets.has(attr.Id), '工作表路径无效')
        targets.set(attr.Id, 'xl/' + name)
      }
    },
  })
  const body = docs.get(targets.get(sheet.id))
  check(body, '找不到订单工作表')
  return body
}
function sharedStrings(data) {
  const strings = []
  if (!data) return strings
  let value = '',
    inText = false,
    phonetic = false
  xml(data, {
    open(tag) {
      if (tag === 'rPh') phonetic = true
      if (tag === 't') inText = !phonetic
    },
    text(t) {
      if (inText) value += t
    },
    close(tag) {
      if (tag === 'rPh') phonetic = false
      if (tag === 't') inText = false
      if (tag === 'si') {
        check(strings.length < 25000 && value.length <= 32767, 'Excel 文本过多，请精简表格')
        strings.push(value)
        value = ''
      }
    },
  })
  return strings
}
function readRows(data, strings) {
  const rows = []
  let row,
    cell,
    inside = false,
    phonetic = false,
    last = 0,
    total = 0,
    count = 0
  xml(data, {
    open(tag, attr) {
      if (tag === 'row') {
        const number = +attr.r
        check(!row && Number.isInteger(number) && number > last && number <= 1048576, 'Excel 行号异常')
        last = number
        row = { number, cells: new Map(), errors: [] }
        if (['1', 'true'].includes(attr.hidden)) row.errors.push('该行已隐藏，请取消筛选或删除该行')
      }
      if (tag === 'c') {
        const ref = /^([A-Z]{1,3})([1-9]\d*)$/u.exec(attr.r)
        check(
          !cell && row && ref && Number(ref[2]) === row.number && ++count <= 40000,
          'Excel 单元格过多或编号异常'
        )
        cell = { column: ref[1], type: attr.t, value: '' }
      }
      if (!cell) return
      if (tag === 'f') cell.invalid = '请将公式粘贴为值'
      if (tag === 'rPh') phonetic = true
      if (tag === 'v' || tag === 't') inside = !phonetic
    },
    text(t) {
      if (cell && inside) cell.value += t
    },
    close(tag) {
      if (tag === 'rPh') phonetic = false
      if (tag === 'v' || tag === 't') inside = false
      if (tag === 'c') {
        let { column, type, value, invalid } = cell
        if (type === 's') {
          check(/^\d+$/u.test(value) && strings[+value] !== undefined, 'Excel 文本索引无效')
          value = strings[+value]
        } else if (![undefined, 'str', 'n', 'inlineStr'].includes(type)) invalid = '请使用文本或数字'
        value = value.trim()
        check(value.length <= 32767 && (total += value.length) <= 2_000_000, 'Excel 订单文字过多，请拆分表格')
        if (invalid) row.errors.push(column + row.number + ' ' + invalid)
        if (value || invalid) {
          check(!row.cells.has(column), 'Excel 单元格重复')
          row.cells.set(column, invalid ? '' : value)
        }
        cell = null
      }
      if (tag === 'row') {
        if (row.cells.size) rows.push(row)
        check(rows.length <= 501, '每次最多导入 500 行订单')
        row = null
      }
    },
  })
  return rows
}
export async function xlsxRows(bytes) {
  try {
    const docs = await parts(bytes)
    return readRows(orderSheet(docs), sharedStrings(docs.get('xl/sharedStrings.xml')))
  } catch (e) {
    if (e.code === 'INVALID') throw e
    throw Error('Excel 文件无法读取，请另存为未加密的 .xlsx 文件')
  }
}
