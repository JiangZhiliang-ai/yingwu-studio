import {dictionaryVersion} from './dictionary.mjs'
import {screen} from './cosmetics.mjs'
import {commerceHits,ruleVersion} from './commerce.mjs'
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const worker = fileURLToPath(new URL('./guard_scan.py', import.meta.url))
const channels = {
  douyin: '抖音', xiaohongshu: '小红书', taobao: '淘宝', jd: '京东'
}
function channel(platform) {
  if (!Object.hasOwn(channels, platform)) throw new RangeError('请选择支持的内容平台')
  return channels[platform]
}

function runDetector(input) {
  return new Promise((resolve, reject) => {
    const args = ['-I', '-B', '-S', '-X', 'utf8', worker]
    const task = execFile(process.env.STUDIO_PYTHON || '/usr/bin/python3', args,
      { timeout: 15000, maxBuffer: 8 * 1024 * 1024, encoding: 'utf8' },
      (error, output) => {
        if (error) {
          const message = error.code === 'ENOENT' ? '找不到 Python 3 运行环境' :
            error.killed ? '检查超时，请缩短内容后重试' : '无法完成本地检查，请核对词库与 Python 运行环境'
          reject(new Error(message, { cause: error }))
          return
        }
        try { resolve(JSON.parse(output)) }
        catch (cause) { reject(new Error('无法读取本地检查结果', { cause })) }
      })
    task.stdin.on('error', error => {
      if (error.code !== 'EPIPE') reject(error)
    })
    task.stdin.end(input)
  })
}

// Editorial alternatives require review. A missing alternative is intentional.
const alternatives = new Map([
  ['最佳', '好'], ['最优', '可选'], ['最便宜', '实惠'], ['独一无二', '别具一格'],
  ['最高级', '精致'], ['最好用', '好用'], ['全球第一', '值得关注'],
  ['全网最低', '本期价格'], ['销量第一', '商品介绍'], ['第一品牌', '品牌'],
  ['顶级产品', '产品'], ['爆款', '推荐款']
])

/** All ranges are [start,end) UTF-16 offsets into the untouched source string. */
export async function inspect({ platform, sources, customWords = [], product }) {
  const name = channel(platform)
  if (!Array.isArray(customWords) || !customWords.every(w => typeof w === 'string')) {
    throw new TypeError('自定义词库需要使用词语列表')
  }
  if (!Array.isArray(sources)) throw new TypeError('检查内容需要使用列表')
  const originals = new Map()
  const items = sources.map(({ key, label, text }) => {
    if (!key || ![key, label, text].every(v => typeof v === 'string') || originals.has(key)) {
      throw new TypeError('每项检查内容需要独立标识、名称和文字')
    }
    originals.set(key, text)
    return { key, label, text }
  })
  const custom = [...new Set(customWords.map(w => w.trim()).filter(Boolean))]
  const dictionary=dictionaryVersion(platform)
  if(!dictionary)throw Error('本地词库无法读取，请恢复文件后重新检查')
  const base = await runDetector(JSON.stringify({ platform, sources: items, customWords: custom }))
  if(dictionary!==dictionaryVersion(platform))throw Error('词库已更新，请重新检查')
  const version=ruleVersion(platform)
  const review=screen(items,commerceHits(platform,items,base.hits),product,custom)
  const hits=review.hits
  const supported=base.supported||!!version
  const scope = (version ? '通用词库、'+name+'场景规则（本地预检）' : '通用词库、' + name + '词库')
    + (custom.length ? '和自定义词库' : '')
  return {
    ...review, platform, supported, scope, dictionaryVersion:dictionary, ...(version?{ruleVersion:version}:{}),
    hits: hits.map(hit => {
      const word = originals.get(hit.key).slice(hit.start, hit.end)
      return { ...hit, word, suggestion: hit.ruleId || hit.related || hit.source === '自定义' ? null : alternatives.get(word) ?? null }
    })
  }
}

function fields(product) {
  const name = product.name?.trim() || '这款商品'
  const spec = product.spec?.trim() || ''
  const facts = product.facts?.trim().replace(/[。！；\s]+$/u, '') || ''
  return { name, spec, facts }
}

function join(parts, separator) { return parts.filter(Boolean).join(separator) }

/** Local drafts only. The input is the only source of product attributes. */
export function compose({ product, platform, variant = 0 }) {
  channel(platform)
  if (!Number.isInteger(variant) || variant < 0 || variant > 2) throw new RangeError('请选择文案版本 0 到 2')
  const { name, spec, facts } = fields(product)
  const details = join([facts, spec], '，')
  const title = join([name, spec], '  ')
  const feature = facts && '特点  ' + facts
  const size = spec && '规格  ' + spec
  const styles = {
    douyin: [
      '来看看' + name + '。' + (details ? details + '。' : ''),
      join([facts && facts + '。', '这就是' + name + '。', spec && '规格是 ' + spec + '。'], '\n'),
      join(['今天聊聊' + name + '。', size, facts && '值得留意的细节有' + facts + '。'], '\n')
    ],
    xiaohongshu: [
      join([name + '的选购笔记', facts, size], '\n'),
      join(['今天分享 ' + title, facts && '想记下的细节有' + facts + '。'], '\n'),
      join(['一起看细节｜' + name, size, feature], '\n')
    ],
    taobao: [
      join([name, facts, spec], '  '),
      join([title, feature], '\n'),
      join([facts, name, size], '\n')
    ],
    jd: [
      join([title, facts], '\n'),
      join([name, size, feature], '\n'),
      join([name, facts, spec], ' ｜ ')
    ]
  }
  return styles[platform][variant]
}

const scenes = {
  white: '纯白无缝背景，正面平视，柔光均匀照亮主体，保留自然接触阴影',
  orange: '橙色渐变背景，侧逆光照亮飞溅水珠，定格水花，保持包装正面清晰',
  beach: '晴朗海岸，远景海面虚化，浅色台面托住主体，阳光从左上方照入',
  garden: '果园自然光，远处树叶形成柔焦光斑，木质台面，枝叶不遮挡主体',
  water: '浅水中的浅色石台，清晨侧光，水面波光细密，画面清透',
  rock: '深色岩石台面，一束暖色硬光从右上照入，暗部保留层次',
  shore: '白沙与清透海水，正午阳光，水影落在商品后方',
  velvet: '深红丝绒环绕低矮展台，侧逆光勾出织物高光',
  mist: '晨雾花园中的石质栏台，逆光柔和，白色花瓣点缀远处',
  stone: '暖调层次石台，斜射光影，背景干净留白'
}
const framing = {
  douyin: '短视频封面，主体突出，底部留出字幕空间',
  xiaohongshu: '笔记封面，保留生活场景的自然质感，顶部留白',
  taobao: '商品主图，主体轮廓完整清晰，减少背景干扰',
  jd: '商品详情图，准确表现比例、材质与包装细节'
}

export function promptFor({ product, platform, scene, ratio }) {
  const name = channel(platform)
  if (!Object.hasOwn(scenes, scene)) throw new RangeError('请选择图片场景')
  if (!['1:1', '3:4', '9:16', '16:9', '4:5'].includes(ratio)) throw new RangeError('请选择画面比例')
  const data = fields(product)
  return join([
    '为' + name + '拍摄' + ratio + '商品摄影图。' + framing[platform] + '。',
    '以参考图中的「' + data.name + '」为主体。' + (data.spec ? '规格为' + data.spec + '。' : ''),
    data.facts && '商品资料为「' + data.facts + '」，仅表现其中可见的特征。',
    scenes[scene] + '。',
    '保持原图商品外形、色彩、商标和包装文字。画面不添加新文字、价格、标章或其他商品。'
  ], '\n')
}

const graphemes = new Intl.Segmenter('zh', { granularity: 'grapheme' })
const words = new Intl.Segmenter('zh', { granularity: 'word' })
const captionLimit = 48

// Pack the suffix backwards. A locally balanced cut can otherwise strand a
// multi-codepoint emoji against the next shot's 48-character boundary.
function suffixSlots(units) {
  const slots = Array(units.length + 1).fill(0)
  let size = 0, count = 1
  for (let i = units.length - 1; i >= 0; i--) {
    const width = [...units[i]].length
    if (size + width > captionLimit) {
      count++
      size = 0
    }
    size += width
    slots[i] = count
  }
  return slots
}

/** Keep every character. The caller can ask the editor to shorten excess copy. */
export function splitCaptions(text, count) {
  if (!Number.isInteger(count) || count < 1 || count > 9) throw new RangeError('请选择 1 到 9 个镜头')
  if (typeof text !== 'string') throw new TypeError('字幕内容需要文字')
  const output = Array(count).fill('')
  const units = Array.from(graphemes.segment(text), ({ segment }) => segment)
  const suffix = suffixSlots(units)
  const wordEnds = new Set(Array.from(words.segment(text), token => token.index + token.segment.length))
  let pos = 0
  let offset = 0
  let remaining = [...text].length
  for (let shot = 0; shot < count && remaining; shot++) {
    const slots = count - shot
    if (slots === 1) {
      output[shot] = units.slice(pos).join('')
      break
    }
    const ideal = remaining / slots
    const max = Math.max(captionLimit, Math.ceil(ideal))
    let end = pos + 1
    let best = Infinity
    let length = 0
    let cursor = offset
    for (let index = pos; index < units.length; index++) {
      const unit = units[index]
      const next = units[index + 1] ?? ''
      length += [...unit].length
      cursor += unit.length
      if (length > max) break
      if (suffix[0] <= count && suffix[index + 1] >= slots) continue
      const splitsAmount = /\d\s*$/u.test(text.slice(Math.max(0, cursor - 4), cursor)) &&
        /^(?:mL|kg|g|mg|L|mm|cm|毫升|千克|克|升|毫米|厘米|元)/iu.test(text.slice(cursor, cursor + 3))
      const cost = !next || /[。！？!?\n]/u.test(unit) ? 0 :
        splitsAmount || /[。！？!?，、,；;\s]/u.test(next) ? 12 :
        /[，、,；;：:\s]/u.test(unit) ? 1 :
        !wordEnds.has(cursor) ? 10 : 4
      const score = Math.abs(ideal - length) + cost
      if (score < best) {
        end = index + 1
        best = score
      }
    }
    output[shot] = units.slice(pos, end).join('')
    offset += output[shot].length
    remaining -= [...output[shot]].length
    pos = end
  }
  return output
}
