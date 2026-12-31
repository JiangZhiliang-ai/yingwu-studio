// Compare explicit quantities in the user's text. Measurements from OCR or speech
// are evidence for review only. Keep this function synchronous for pre-export checks.
import { informationalMatch } from '../content/general.mjs'
import { referenced } from './domain.mjs'
import { globSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const normalize = (s) =>
  String(s ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .trim()
const compact = (s) => normalize(s).replace(/\s+/gu, '')
const units = new Map([
  ['ml', ['volume', 1]],
  ['毫升', ['volume', 1]],
  ['l', ['volume', 1000]],
  ['升', ['volume', 1000]],
  ['g', ['mass', 1]],
  ['克', ['mass', 1]],
  ['mg', ['mass', 0.001]],
  ['毫克', ['mass', 0.001]],
  ['kg', ['mass', 1000]],
  ['千克', ['mass', 1000]],
  ['公斤', ['mass', 1000]],
  ['斤', ['mass', 500]],
  ['mm', ['length', 1]],
  ['毫米', ['length', 1]],
  ['cm', ['length', 10]],
  ['厘米', ['length', 10]],
  ['m', ['length', 1000]],
  ['米', ['length', 1000]],
  ['gb', ['storage', 1]],
  ['tb', ['storage', 1000]],
  ['mah', ['charge', 1]],
  ['毫安时', ['charge', 1]],
])
const measurement =
  /(?<![\d.])(\d{1,9}(?:\.\d{1,6})?)\s*(毫升|升|毫克|千克|公斤|克|斤|毫米|厘米|毫安时|米(?!饭|粉)|(?:ml|l|mg|kg|gb|tb|mah|g|mm|cm|m)(?![a-wyz]|x(?!\d)))/gu
const currency =
  /(?:[¥]|(?:价格|售价|单价|到手价|标价|现价)\s*:?)\s*(\d{1,8}(?:\.\d{1,2})?)(?![\d.])\s*元?|(?<![\d.])(\d{1,8}(?:\.\d{1,2})?)\s*元(?!素|件|气)/gu
const round = (n) => Math.round(n * 1e9) / 1e9
function numericText(text) {
  const digits = '零一二三四五六七八九'
  const convert = (s) => {
    const [whole, fraction] = s.replaceAll('两', '二').replaceAll('〇', '零').split('点')
    let sum = 0,
      part = 0,
      num = 0
    for (const c of whole) {
      const digit = digits.indexOf(c)
      if (digit >= 0) num = num * 10 + digit
      else if (c === '万') {
        sum += (part + num || 1) * 10000
        part = num = 0
      } else {
        part += (num || 1) * { 十: 10, 百: 100, 千: 1000 }[c]
        num = 0
      }
    }
    return (
      String(sum + part + num) + (fraction ? '.' + [...fraction].map((c) => digits.indexOf(c)).join('') : '')
    )
  }
  return normalize(text)
    .replace(
      /[零〇一二两三四五六七八九十百千万]+(?:点[零〇一二两三四五六七八九]+)?(?=\s*(?:元|块|角|毛|分(?:钱|$)|毫升|升|毫克|千克|公斤|克|斤|毫米|厘米|米|毫安时|ml|mg|kg|g|l|瓶|支|罐|盒|袋|包|片|杯|套|件|个|枚|粒|管|对|组|[×x*]|$))/gu,
      convert
    )
    .replace(
      /(\d+)[元块](\d)(?:角|毛)?(?:(\d)分)?(?!\d|毫升|瓶|件|支|罐|盒)/gu,
      (_, n, a, b) => n + '.' + a + (b || '') + '元'
    )
    .replace(/(\d+)\s*块(?:钱)?/gu, '$1元')
}
function parse(text, field, allowBarePrice = false) {
  // Only the dedicated price field accepts an amount without a currency marker.
  // A numeric model name, shot number or OCR fragment must not become a price.
  const value = numericText(text).replace(/(?<=\d),(?=\d{3}(?:[^\d]|$))/g, '')
  const items = []
  const price = field === 'price'
  if (price && allowBarePrice && /^\d+(\.\d{1,2})?$/.test(value))
    return [{ kind: 'price', value: Number(value), raw: value, count: 1 }]
  for (const m of value.matchAll(price ? currency : measurement)) {
    const before = value.slice(Math.max(0, m.index - 16), m.index)
    const after = value.slice(m.index + m[0].length, m.index + m[0].length + 16)
    const [kind, ratio] = price ? ['price', 1] : units.get(m[2])
    const n = round(Number(m[1] ?? m[2]) * ratio)
    const count = price
      ? null
      : (after.match(/^\s*[×*x]\s*(\d{1,4})(?![\d.])/u)?.[1] ?? before.match(/(\d{1,4})\s*[×*x]\s*$/u)?.[1])
    // Discounts, comparisons and dietary quantities are not package labels.
    const ambiguous = price
      ? /(?:优惠|直降|减|满|省|赠|抵|邮费|返|券|立省|原价|划线价|贵|低至|每件|单瓶|每瓶|每罐|均价|折合|约|起|[~至-])\s*$/u.test(
          before
        ) || /^\s*(?:券|起|以内|以上|以下|优惠|补贴|减|返|[~至/-])/u.test(after)
      : /(?:每|约|糖|钠|盐|脂肪|蛋白质|维生素|添加|倒入|补充|对比|加量|赠送|多|少|[~至-])\s*[:约为]?\s*$/u.test(
          before
        ) || /^\s*(?:以上|以下|左右|以内|含有|[~至-])/u.test(after)
    const scope = price
      ? 'price'
      : /(?:共计|合计|总计|总净含量|总量|总容量|总重|共)\s*[:为]?\s*$/.test(before)
        ? 'total'
        : count ||
            /(?:单|每)(?:瓶|支|罐|盒|袋|包|件|管|片|个)(?:净含量|容量|装)?\s*[:为]?\s*$/.test(before) ||
            /^\s*\/\s*(?:瓶|支|罐|盒|袋|包|件|管|片)/.test(after)
          ? 'unit'
          : 'unspecified'
    items.push({
      kind,
      value: n,
      raw: m[0].trim(),
      ambiguous: ambiguous && scope !== 'unit',
      count: Number(count) || 1,
      multiple: !!count,
      scope,
    })
  }
  if (!price) {
    const counts = [
      ...value.matchAll(
        /(?<![\d.])(\d{1,4})\s*(瓶|支|罐|盒|袋|包|片|杯|套|件|个|枚|粒|管|对|组)(?:装|组合|套装)?(?!月|人|小时|事|钟|星期|工作|地址|原因)/gu
      ),
    ]
    for (const m of counts) {
      const before = value.slice(0, m.index)
      const after = value.slice(m.index + m[0].length)
      const explicit =
        /(?:装|组合)$/.test(m[0]) ||
        /(?:共|整箱|一共|内含|合计|包含|套装|数量|规格|[x*×])\s*:?$/.test(before) ||
        /^\s*[x*×]/.test(after)
      if (
        !explicit &&
        field === 'spec' &&
        !allowBarePrice &&
        (/(?:买|送|赠|加|减|试|限购|喝|取|用|每天|每次|每人|第|起订量|拍|再来|每满|满|约|剩|下单)\s*$/.test(
          before
        ) ||
          /^\s*(?:起|送|可|为|能|半|就|优惠|左右|以上|以下|元)/.test(after) ||
          ['个', '片', '件', '对', '组', '套'].includes(m[2]) ||
          +m[1] === 1)
      )
        continue
      if (/(?:买|送|赠|减|限购|满|第|起订量)\s*$/.test(before)) continue
      items.push({
        kind: 'count',
        value: +m[1],
        unit: m[2],
        raw: m[0],
        ambiguous: !explicit && !allowBarePrice,
        count: 1,
      })
    }
    for (const m of items.filter((m) => m.count > 1)) {
      if (!items.some((c) => c.kind === 'count' && c.value === m.count))
        items.push({ kind: 'count', value: m.count, raw: '×' + m.count, count: 1 })
    }
    const sizes = items.filter((m) => ['volume', 'mass'].includes(m.kind)),
      packs = items.filter((m) => m.kind === 'count')
    if (sizes.length === 1 && packs.length === 1 && sizes[0].scope !== 'total' && !sizes[0].multiple)
      sizes[0].count = packs[0].value
  }
  return items
}
function sameField(field, a, b) {
  if (compact(a) === compact(b)) return true
  if (field === 'price') {
    const price = (s) => numericText(s).replace(/[¥元,\s]/g, '')
    return !!price(a) && !!price(b) && Number(price(a)) === Number(price(b))
  }
  if (field !== 'spec') return false
  const canonical = (s) =>
    numericText(s)
      .replace(measurement, (raw, v, u) => {
        const [kind, ratio] = units.get(u)
        return String(round(Number(v) * ratio)) + kind
      })
      .replace(/[\s]/g, '')
      .replace(/[x×*]/g, '×')
  return canonical(a) === canonical(b)
}

const fields = { name: '名称', brand: '品牌', spec: '规格', price: '售价', facts: '卖点' }
// A single changed glyph is useful evidence even when OCR returns no numbers.
// Longer differences (line breaks, slogans, omitted text) are not diagnosed as typos.
// For visual comparison only. Preserve the original OCR transcript and
// skip ambiguous character mappings in the installed OpenCC dictionary.
let forms
function comparable(s) {
  if (!forms) {
    forms = new Map()
    try {
      const lib = join(import.meta.dirname, '../engines/audio/.venv/lib')
      const [path] = globSync('python*/site-packages/opencc/dictionary/TSCharacters.txt', { cwd: lib })
      if (path)
        for (const line of readFileSync(join(lib, path), 'utf8').split(/\r?\n/)) {
          const [a, b] = line.split('\t')
          if (a && b && Array.from(b).length === 1) forms.set(a, b)
        }
    } catch {
      // Standalone text-only deployments can still compare the original text.
    }
  }
  return Array.from(s, (c) => forms.get(c) ?? c).join('')
}
const bare = (s) => comparable(compact(s).replace(/[\p{P}]/gu, ''))
function oneEdit(a, b) {
  if (!a || !b || a === b || Math.abs(a.length - b.length) > 1) return false
  let i = 0
  while (i < Math.min(a.length, b.length) && a[i] === b[i]) i++
  return a.slice(i + Number(a.length >= b.length)) === b.slice(i + Number(a.length <= b.length))
}
function compareLines(img, s, record) {
  const lines = s.text.split('\n').map(bare).filter(Boolean)
  for (const field of ['title', 'subtitle']) {
    const expected = bare(img.style?.[field])
    if (expected.length < 4 || lines.join('').includes(expected)) continue
    const actual = lines.find((line) => oneEdit(line, expected))
    if (actual)
      record(
        'OCR_TEXT_MISMATCH',
        'warning',
        '画面识别「' + actual + '」与排版「' + img.style[field] + '」相差一字，请对照图片核实',
        { actual, expected: img.style[field], field }
      )
  }
}
const unsupported =
  /零添加|无添加|零糖|无糖|低糖|0糖|零脂|无脂|低脂|0脂|低卡|纯天然|天然|有机(?:认证)?|通过.{0,6}认证|国家级|销量第一|销量冠军|全网最低|包邮|终身保修|降糖|治愈|减脂|抗衰老|\d+(?:\.\d+)?%/gu
const errors = new Map([
  ['净含亮', '净含量'],
  ['净合量', '净含量'],
  ['毫生', '毫升'],
  ['豪升', '毫升'],
  ['保质其', '保质期'],
  ['生厂日期', '生产日期'],
  ['生产曰期', '生产日期'],
  ['配科表', '配料表'],
  ['食品添家剂', '食品添加剂'],
])
// Compare what the two statements affirm, not whether one is a substring.
function incidental(key, rest) {
  if (key === '有机') return /^(?:会|制|器|遇|油|体|硅|玻璃|溶剂|化学|械|票|型|场|动)/.test(rest.trimStart())
  if (key === '天然') return /^气/.test(rest.trimStart())
  return false
}

function polarity(text) {
  const result = new Map()
  const value = compact(text)
  for (const m of value.matchAll(
    /(不含有?|未含有?|不添加|未添加|没有添加|无添加|零添加|0添加|没有|并无|含有|富含|添加了?|含|无|有)(?:任何)?(酒精|乙醇|香精|香料|色素|防腐剂|硅油|激素|乳糖|蔗糖|糖分?|咖啡因|荧光剂|矿物油|皂基)/gu
  )) {
    const ingredient = m[2] === '乙醇' ? '酒精' : m[2] === '糖分' ? '糖' : m[2]
    result.set(ingredient, { positive: /^(含|富含|添加|有)/.test(m[1]), raw: m[0] })
  }
  for (const m of value.matchAll(
    /(不支持|不提供|不是|并非|没有|非|不|无)?(包邮|有机|零糖|无糖|0糖|零脂|无脂|0脂|低糖|低脂|天然|零添加|无添加|保修)/gu
  )) {
    const key = m[2]
    if (incidental(key, value.slice(m.index + m[0].length))) continue
    if (key === '无添加' && /^(酒精|香精|色素|防腐剂)/.test(value.slice(m.index + m[0].length))) continue
    const inverse = /^(零|无|0)(糖|脂)$/.test(key)
    result.set(inverse ? key.slice(1) : key, { positive: inverse ? !!m[1] : !m[1], raw: m[0] })
  }
  return result
}
function addTextChecks(d, s, record) {
  const f = d.product
  const value = normalize(s.text)
  const data = compact([...Object.keys(fields).map((k) => f[k]), ...(f.effects || [])].join(' '))
  if (!s.key.startsWith('product.')) {
    const facts = polarity([f.name, f.spec, f.facts].join('，'))
    for (const [key, claim] of polarity(s.text)) {
      const truth = facts.get(key)
      if (truth && truth.positive !== claim.positive)
        record(
          'CLAIM_CONFLICT',
          'error',
          '「' + claim.raw + '」与资料「' + truth.raw + '」意思相反，请修改',
          { actual: claim.raw, expected: truth.raw, field: 'facts' }
        )
    }
    for (const [field, re] of [
      ['brand', /品牌(?:名称)?\s*:\s*([^,，。、|;；!\n]{1,40})/gu],
      ['name', /(?:商品名称|品名|产品名称)\s*:\s*([^,，。、|;；!\n]{1,60})/gu],
    ]) {
      if (!f[field]) continue
      for (const [, part] of value.matchAll(re)) {
        if (compact(part) !== compact(f[field]))
          record(
            'IDENTITY_MISMATCH',
            'warning',
            fields[field] + '「' + part.trim() + '」与资料「' + f[field] + '」不一致',
            { field }
          )
      }
    }
    const seen = new Set()
    for (const m of value.matchAll(unsupported)) {
      const match = m[0]
      const end = m.index + match.length
      if (seen.has(match) || incidental(match, value.slice(end))) continue
      if ((!f.category || f.category === '非化妆品') && informationalMatch(value, m.index, end)) continue
      seen.add(match)
      if (!data.includes(compact(match)))
        record('UNVERIFIED_CLAIM', 'warning', '资料中没有「' + match + '」的依据，需核实或删除', {
          actual: match,
        })
    }
  }
  for (const [word, suggestion] of errors)
    if (value.includes(word))
      record('POSSIBLE_TYPO', 'warning', '请核对「' + word + '」，可能为「' + suggestion + '」', {
        actual: word,
        suggestion,
      })
  if (/\{\{[^}]+\}\}|待填写|待补充|请在此输入|x{2,}\s*(?:元|克|ml)/iu.test(value))
    record('PLACEHOLDER', 'warning', '含未替换的占位文字')
  if (s.key === 'draft') {
    if (
      ['douyin', 'xiaohongshu'].includes(d.platform) &&
      [...value.matchAll(/https?:\/\/|扫码|私加|加微|微信号|vx\s*[:号]/giu)].some(
        (m) =>
          m[0].startsWith('http') ||
          (f.category && f.category !== '非化妆品') ||
          !informationalMatch(value, m.index, m.index + m[0].length)
      )
    )
      record('CHANNEL_LINK', 'warning', '含站外链接或联系方式，发布前请复核渠道要求')
    if (['taobao', 'jd'].includes(d.platform) && /(?:直播间|点击小黄车|下方链接|主页橱窗)/u.test(value))
      record('CHANNEL_MISMATCH', 'warning', '含短视频引导语，请核对商城使用场景')
    if (['taobao', 'jd'].includes(d.platform) && !compact(value).includes(compact(f.name)))
      record('CHANNEL_NAME', 'warning', '商城文案未出现完整品名，请核对')
  }
}

export function consistency(d, sources = []) {
  const issues = []
  const ids = referenced(d)
  const images = ids.map((id) => d.artifacts.find((a) => a.kind === 'image' && a.id === id)).filter(Boolean)
  const text = new Map()
  const replacedNames = new Map()
  const add = (key, label, str) => {
    if (str?.trim()) text.set(key, { key, label, text: str })
  }
  add('draft', '发布文案', d.draft)
  for (const [field, label] of Object.entries(fields))
    add('product.' + field, '商品' + label, d.product[field])
  d.shots.forEach((shot, i) => {
    const label = '镜头 ' + (i + 1)
    add('shot.' + i, label + ' 字幕', shot.caption)
    if (shot.narration !== shot.caption) add('narration.' + i, label + ' 配音稿', shot.narration)
  })
  for (const [i, img] of images.entries()) {
    const key = img.id,
      label = key === d.selected ? '主图' : (img.label || '商品图') + ' ' + (i + 1)
    add(key + '.title', label + ' · 标题', img.style?.title)
    add(key + '.subtitle', label + ' · 副标题', img.style?.subtitle)
    const reviewed = d.reviewedSnapshots?.[key]
    const confirmed = !!(
      reviewed && Object.keys(fields).every((k) => String(reviewed[k] ?? '') === String(d.product[k] ?? ''))
    )
    const old = img.productSnapshot
    if (!old) {
      if (confirmed) continue
      issues.push({
        key,
        label,
        severity: 'warning',
        code: 'UNKNOWN_PRODUCT',
        message: '该图片未保存制作时的商品资料，请核对当前版本',
      })
      continue
    }
    for (const [field, name] of Object.entries(fields)) {
      if (sameField(field, old[field], d.product[field])) continue
      if (
        ['name', 'brand'].includes(field) &&
        compact(old[field]).length >= 2 &&
        !compact(d.product[field]).includes(compact(old[field]))
      ) {
        replacedNames.set(compact(old[field]), { field, actual: old[field], expected: d.product[field] })
      }
      if (confirmed) continue
      const conflict =
        ['price', 'spec'].includes(field) && !!compact(old[field]) && !!compact(d.product[field])
      const relatedShots = d.shots.flatMap((shot, n) => (shot.imageId === key ? [n + 1] : []))
      issues.push({
        key,
        label,
        code: 'STALE_PRODUCT',
        severity: conflict ? 'error' : 'warning',
        field,
        relatedShots,
        message:
          name +
          '已变更' +
          (relatedShots.length ? '，影响镜头 ' + relatedShots.join('、') : '') +
          '，请核对原图或重新制作',
        expected: d.product[field] || '',
        actual: old[field] || '',
      })
    }
  }
  for (const s of sources) if (!text.has(s.key)) add(s.key, s.label, s.text)
  const expected = [...parse(d.product.spec, 'spec', true), ...parse(d.product.price, 'price', true)]
  const first = new Map()
  const emitted = new Set()
  for (const s of text.values()) {
    const inferred = /\.ocr$|^ocr(?:\.|$)|^voice\.|^frame\./.test(s.key)
    const record = (code, severity, message, extra = {}) => {
      const id = [s.key, code, message].join('\0')
      if (emitted.has(id)) return
      emitted.add(id)
      issues.push({
        key: s.key,
        label: s.label,
        code,
        severity: inferred ? 'warning' : severity,
        message,
        ...extra,
      })
    }
    addTextChecks(d, s, record)
    for (const [word, change] of replacedNames) {
      if (!s.key.startsWith('product.') && compact(s.text).includes(word))
        record(
          'OLD_IDENTITY',
          'warning',
          '仍出现旧' + fields[change.field] + '「' + change.actual + '」，请核对',
          change
        )
    }
    if (s.key.endsWith('.ocr')) {
      const img = images.find((i) => s.key === i.id + '.ocr')
      if (img) compareLines(img, s, record)
    }
    for (const field of ['spec', 'price']) {
      if (s.key === 'product.' + field) continue
      const entries = parse(s.text, field)
      for (const item of entries) {
        const refs = expected.filter((m) => m.kind === item.kind)
        if (item.kind === 'count') {
          if (
            refs.length &&
            !refs.some((m) => m.value === item.value && (!m.unit || !item.unit || item.unit === m.unit))
          ) {
            const uncertain =
              refs.length > 1 ||
              item.ambiguous ||
              refs.some((m) => m.unit && item.unit && m.unit !== item.unit)
            record(
              'PACK_SIZE',
              uncertain ? 'warning' : 'error',
              '「' + item.raw + '」与商品规格「' + d.product.spec + '」的件数或包装单位不一致',
              { field, actual: item.raw, expected: d.product.spec }
            )
          }
          continue
        }
        const packs = expected.filter((m) => m.kind === 'count')
        const accepted = new Set()
        for (const ref of refs) {
          const total = ref.scope === 'total' ? ref.value : round(ref.value * ref.count)
          const unit =
            ref.scope === 'total'
              ? packs.length === 1
                ? round(ref.value / packs[0].value)
                : null
              : ref.value
          if (item.scope !== 'unit') accepted.add(total)
          if (item.scope !== 'total' && unit != null) accepted.add(unit)
        }
        if (accepted.has(item.value)) {
          continue
        }
        const other = first.get(item.kind)
        if (!refs.length) {
          if (other && other.value !== item.value && other.key !== s.key && !item.ambiguous) {
            record(
              'CROSS_SOURCE',
              'warning',
              '「' + item.raw + '」与' + other.label + '「' + other.raw + '」不同，请核对' + fields[field],
              { field, actual: item.raw, expected: other.raw }
            )
          } else if (!other && !item.ambiguous) first.set(item.kind, { ...item, key: s.key, label: s.label })
          if (
            field === 'spec' &&
            expected.some((m) => ['volume', 'mass'].includes(m.kind)) &&
            ['volume', 'mass'].includes(item.kind) &&
            !item.ambiguous
          )
            record(
              'SPEC_UNIT',
              'warning',
              '「' + item.raw + '」与规格「' + d.product.spec + '」使用不同计量类型，请核实',
              { field, actual: item.raw, expected: d.product.spec }
            )
          if (field === 'price' && !d.product.price && !item.ambiguous)
            record('UNVERIFIED_PRICE', 'warning', '「' + item.raw + '」缺少已确认售价，请核对', {
              field,
              actual: item.raw,
            })
          continue
        }
        const ambiguous =
          (item.kind === 'storage' && refs.some((m) => m.raw.slice(-2) !== item.raw.slice(-2))) ||
          item.ambiguous ||
          item.count > 1 ||
          refs.length > 1 ||
          refs.some((m) => m.ambiguous || m.count > 1) ||
          entries.filter((e) => e.kind === item.kind).length > 1
        const rule = field === 'price' ? 'PRICE_MISMATCH' : 'SPEC_MISMATCH'
        const msg = '「' + item.raw + '」与商品' + fields[field] + '「' + d.product[field] + '」不同，请核对'
        const explicitUnit =
          ['unit', 'total'].includes(item.scope) &&
          refs.length === 1 &&
          !item.ambiguous &&
          !refs[0].ambiguous &&
          !entries.some((e) => e !== item && e.kind === item.kind && e.scope === item.scope)
        record(rule, ambiguous && !explicitUnit ? 'warning' : 'error', msg, {
          field,
          expected: d.product[field],
          actual: item.raw,
        })
      }
    }
  }
  return issues
}
