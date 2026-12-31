// Local editorial screening. An empty field is unknown, never evidence of registration.
import { generalHits, generalVersion, informationalMatch } from './general.mjs'
export const cosmeticsVersion = 'COS-2026.12.31.3'
export const effectiveDate = '2026-12-31'
export const disclaimer = '未命中不代表合规，发布前须人工审核'
export const categories = ['普通', '特殊', '儿童', '儿童特殊', '非化妆品']
const special = ['染发', '烫发', '祛斑美白', '防晒', '防脱发', '新功效']
const effects = {
  祛斑美白:
    /[祛去淡]斑|淡化(?:色斑|斑点)|美(?:白|bai)|mei(?:白|bai)|亮白|提亮肤色|净白|祛黄|抑制黑色素|焕白|淡化黑斑|[祛去]色斑/g,
  防晒: /防(?:晒|紫外线)|抵御紫外线|spf\d+|pa\++/g,
  防脱发: /防(?:止)?(?:脱发|掉发|脱(?!妆|色))|减少脱发/g,
  染发: /染发|染黑头发/g,
  烫发: /烫发/g,
  祛痘: /[祛去抗消](?:痘|dou)|qu(?:dou|痘)|淡化痘印/g,
  滋养: /滋养/g,
  修护: /修护|修复屏障/g,
  保湿: /保湿|补水|锁水/g,
  抗皱: /抗皱|抗衰老?|淡纹|[去祛]皱|(?:抚平|淡化)(?:干纹|细纹|皱纹)/g,
  紧致: /紧致|紧肤/g,
  舒缓: /舒缓/g,
  控油: /控油/g,
  去角质: /[去祛]角质/g,
  防断发: /防断发/g,
  去屑: /[去祛]屑/g,
  清洁: /清洁|深层洁净/g,
  卸妆: /卸妆/g,
  护发: /护发/g,
  芳香: /芳香|留香/g,
  除臭: /除臭/g,
  美容修饰: /遮瑕|修饰肤色/g,
  爽身: /爽身/g,
  发色护理: /发色护理|护色/g,
  脱毛: /脱毛/g,
  辅助剃须剃毛: /辅助剃(?:须|毛)/g,
  新功效: /新功效/g,
}
export const effectOptions = Object.keys(effects)
const labelLaw = '《化妆品标签管理办法》第十九条'
const adLaw = '《广告法》第九条'
const evidence = '《化妆品功效宣称评价规范》及产品注册备案资料'
const rules = [
  [
    'MED',
    '医疗作用',
    /消炎|抗炎|xiao炎|消yan|抗菌|抑菌|杀菌|治疗|治愈|疗效|痤疮|毛囊炎|湿疹|皮炎|抗过敏|脱敏|疤痕|[祛去]疤|生肌|细胞再生|生发|白发(?:转|变)黑|根治|修复创面/g,
    '化妆品文案可能暗示疾病治疗或生理改变，请删除相关表述。',
    '《化妆品监督管理条例》第四十三条',
  ],
  [
    'CLINIC',
    '药妆与医美',
    /药妆|药zhuang|yao(?:妆|zhuang)|医学(?:护肤|美容)|医美|医用级|医疗级|水光针|微针疗法|械字号|(?:媲美|堪比|替代|等同于?)(?:手术|激光|注射)/g,
    '可能与药品、医疗器械或医疗项目混淆。',
    labelLaw,
  ],
  [
    'ABS',
    '绝对化表述',
    /国家级|最高级|最佳|顶级|(?:全国|全网|销量|行业|全球|国内)(?:销量|排名)?(?:第一|第1|首选|冠军|no1)|史上最[强好]|100%[有生]效|百分之百有效/g,
    '请核实排名依据，删除绝对化的品质或功效承诺。',
    adLaw + '及内部宣传核对要求',
  ],
  [
    'TIME',
    '时效与年龄承诺',
    /(?:\d+|[一二三四五六七八九十两半]+)(?:分钟|小时|天|日|周|夜|个月)(?:内|后|就|即可|可|见证|快速){0,3}(?:白|见效|变白|淡斑|祛痘|祛斑|淡化|美白|年轻|逆龄|去皱|消除)|(?:重返|回到|年轻|减龄|逆龄)\d+岁|(?:立即|瞬间|立刻|马上|即时)(?:见效|生效|变白|除皱)|永(?:久|不反弹)/g,
    '承诺具体见效时间、年龄逆转或永久效果，需改为有依据的客观描述。',
    '《广告法》第四条、第二十八条及内部宣传核对要求',
  ],
  [
    'SAFE',
    '安全保证',
    /(?:无|没有|不会产生|不产生)(?:任何|一点|丝毫)?(?:副作用|不良反应)|(?:零|0)(?:刺激|过敏|风险)|(?:绝不|绝无|完全无)(?:刺激|过敏|风险)|绝对安全|100%安全|(?:新生儿|宝宝|婴(?:幼)?儿|幼儿|儿童|孕妇|孕期|孕哺期|哺乳期|敏感肌).{0,8}?(?:(?:放心|安心|随便|随意|闭眼)(?:使)?用|(?:也|都|绝对|完全|肯定|一定)(?:很|是|能保证)?安全)|不会过敏/g,
    '避免对所有人或特殊人群作无条件安全承诺。',
    '《广告法》第四条及功效宣称评价规范',
  ],
  [
    'ENDORSE',
    '机构或专业背书',
    /(?:药监局|国家机关|央视|中央电视台|三甲医院|医院|医师|医生|专家|院士|皮肤科)(?:权威|联合|特别)?(?:认证|同款|推荐|背书|指定|力荐|监制|研制)/g,
    '请删除行政或医疗机构背书，核实其他推荐的授权及真实性。',
    labelLaw + '、' + adLaw,
  ],
  [
    'CITE',
    '数据与引证',
    /\d+(?:%|％)|(?:保湿|留香|控油|防晒|实测|补水|持妆)(?:长达|可达)?\d+(?:小时|天|h)|(?:热销|销量|售出|服务|回购)(?:超过?|达)?\d+[千万亿百]*[件瓶套人单支]|(?:临床|研究|调查|实验)(?:显示|证明|表明)/g,
    '请核对出处、试验条件、样本范围与有效期。',
    '《广告法》第十一条',
    '复核',
  ],
  [
    'INGREDIENT',
    '成分与概念',
    /干细胞|纳米渗透|真皮层|(?:含有?|富含|添加了?)(?:烟酰胺|维生素|玻尿酸|视黄醇|胶原蛋白|透明质酸|水杨酸|神经酰胺|多肽|[a-z]+醇)|(?:零|0|无)(?:添加|防腐剂|酒精|香精)/g,
    '请核对配方、成分和作用依据，原料特点不能直接推导产品功效。',
    labelLaw,
    '复核',
  ],
  [
    'PROMO',
    '营销依据',
    /(?:明星|名人|网红)(?:同款|推荐)|原价\d+|(?:仅剩|最后)\d+[瓶盒件套份]|(?:马上|即将)涨价|碾压同行/g,
    '请核实授权、价格记录、库存或比较依据。',
    '《广告法》第四条、第二十八条',
    '复核',
  ],
  [
    'TEST',
    '特定适用宣称',
    /无泪配方|适用(?:于)?敏感(?:肌|皮肤)|温和无刺激/g,
    '请核对适用人群和对应评价试验。',
    evidence,
    '复核',
  ],
]
export function missingProfile(p) {
  if (p.category === '非化妆品') return []
  const missing = []
  if (!p.category) missing.push('类别')
  if (!p.registration?.trim()) missing.push('注册或备案编号')
  if (!p.effects?.length) missing.push('备案功效')
  if (!p.evidence?.trim()) missing.push('功效依据')
  if (p.category && !p.category.includes('特殊') && p.effects?.some((x) => special.includes(x)))
    missing.push('类别与特殊功效不符')
  return missing
}
// Map normalized matches back to the original UTF-16 ranges, including intervening punctuation.
function fold(text) {
  let str = '',
    offset = 0
  const from = [],
    to = []
  for (const c of text) {
    for (const ch of c.normalize('NFKC').toLowerCase()) {
      if (!/[\p{L}\p{N}%+]/u.test(ch)) continue
      str += ch
      for (let i = 0; i < ch.length; i++) {
        from.push(offset)
        to.push(offset + c.length)
      }
    }
    offset += c.length
  }
  return { str, from, to }
}
function negated(text, start) {
  return /(?:不(?:能|可|应)?(?:代替|替代)(?:药品|药物)?|不具备|不能用于|不宣称|不属于|并非|不是|不含|不可|禁止|请勿|不能|非)$/u.test(
    text.slice(Math.max(0, start - 10), start).trimEnd()
  )
}
export function screen(items, base, product, custom) {
  const p = product || {}
  const general = !p.category || p.category === '非化妆品'
  const cosmetic = !!product && p.category !== '非化妆品'
  const hits = []
  const grouped = Map.groupBy(base, (h) => h.key)
  for (const { key, label, text } of items) {
    const { str, from, to } = fold(text)
    const ranges = [],
      checked = []
    function add(pattern, code, category, reason, basis, level = '拦截', allow = false) {
      for (const m of str.matchAll(pattern)) {
        const start = from[m.index],
          end = to[m.index + m[0].length - 1]
        if (code === 'EFFECT') {
          checked.push({ start, end })
          // Separate a preparation step from claims made about the product itself.
          const preparation =
            category === '清洁' &&
            (/^清洁(?:后|完毕后)/.test(str.slice(m.index, m.index + 6)) ||
              (/(?:先|首先|提前)$/.test(str.slice(0, m.index)) &&
                /^清洁(?:面部|皮肤|肌肤|双手)?(?:然后|之后|再|后再)(?:用|涂|抹|敷|取|按|使用|擦)/.test(
                  str.slice(m.index)
                )))
          if (allow || preparation) continue
        }
        if (negated(text, start) && code !== 'SAFE') continue
        ranges.push({
          key,
          label,
          start,
          end,
          category,
          reason,
          basis,
          level,
          ruleId: 'COS-' + code,
          source: '化妆品宣传规则',
        })
      }
    }
    if (cosmetic) {
      for (const [code, category, pattern, ...args] of rules) add(pattern, code, category, ...args)
      const child = p.category?.includes('儿童') || /儿童|婴幼儿|全人群/.test((p.name || '') + text)
      add(
        /食品级|可食用|可以吃|舔(?:到)?也?没事|小金盾(?:认证|背书)/g,
        'FOOD',
        child ? '儿童禁语' : '食用暗示',
        '避免暗示化妆品可以食用或将儿童标志作为认证。',
        child ? '《儿童化妆品监督管理规定》第十三条及儿童化妆品标志说明' : labelLaw,
        child ? '拦截' : '复核'
      )
      for (const [effect, re] of Object.entries(effects)) {
        const forbidden = special.includes(effect) && p.category && !p.category.includes('特殊')
        const covered = p.effects?.includes(effect) && !forbidden
        add(
          re,
          'EFFECT',
          effect,
          forbidden
            ? '普通化妆品不能宣称「' + effect + '」等特殊功效。'
            : '文案涉及「' + effect + '」，当前登记功效未包含此项。请核对产品资料和对应依据。',
          evidence,
          forbidden || p.effects?.length ? '拦截' : '复核',
          covered
        )
      }
    }
    const candidates = (grouped.get(key) || [])
      .filter((h) => {
        const word = text.slice(h.start, h.end)
        if (
          h.ruleId ||
          h.source === '自定义' ||
          h.related?.some((x) => x.source === '自定义') ||
          custom.includes(word)
        )
          return true
        if (general && informationalMatch(text, h.start, h.end)) return false
        const tail = text.slice(h.start)
        if (/^最后\d+[瓶盒件套份]/.test(tail) && cosmetic) return false
        if (
          /^(?:最近|最后(?:一步|一次|一遍|一层|阶段)|最好(?:在|于|先|用完)|第一(?:次|步|遍|天)|最初|最早于)/.test(
            tail
          )
        )
          return false
        if (negated(text, h.start) && /医疗|功效/.test(h.category)) return false
        if (
          ranges.some((c) => c.start <= h.start && c.end >= h.end && c.level === '复核') &&
          /极限/.test(h.category) &&
          word === '最'
        )
          return false
        return !checked.some((c) => c.start <= h.start && c.end >= h.end)
      })
      .map((h) => ({
        ...h,
        level: /极限|医疗/.test(h.category) ? '拦截' : '复核',
        reason: h.advice || '请核实「' + h.category + '」用语与发布语境。',
        basis: h.ruleId || h.source + ' · ' + h.category,
      }))
    for (const h of ranges) {
      const same = candidates.find(
        (x) => x.start === h.start && x.end === h.end && !x.ruleId && x.source !== '自定义'
      )
      if (same) Object.assign(same, { level: h.level, reason: h.reason, basis: h.basis })
      else candidates.push(h)
    }
    if (general) {
      for (const h of generalHits({ key, label, text }, p)) {
        // Keep an exact dictionary replacement, platform advice or a custom match intact.
        const same = candidates.find((x) => x.start === h.start && x.end === h.end)
        if (!same) candidates.push(h)
        else if (!same.ruleId && same.source !== '自定义') {
          same.reason = h.reason
          same.basis = h.basis
          if (h.level === '拦截') same.level = h.level
        }
      }
    }
    candidates.sort((a, b) => a.start - b.start || b.end - a.end)
    for (const h of candidates) {
      const last = hits.at(-1)
      if (last?.key === key && h.start < last.end) {
        last.end = Math.max(last.end, h.end)
        if (h.level === '拦截') last.level = h.level
        if (!last.reason.includes(h.reason)) last.reason += ' ' + h.reason
        if (!last.basis.includes(h.basis)) last.basis += '、' + h.basis
        ;(last.related ??= []).push({ category: h.category, source: h.source, ruleId: h.ruleId })
      } else hits.push(h)
    }
  }
  const missing = missingProfile(p)
  const result = missing.length
    ? '信息不足'
    : hits.some((h) => h.level === '拦截')
      ? '拦截'
      : hits.length
        ? '复核'
        : '放行'
  return {
    hits,
    missing,
    result,
    ...(cosmetic ? { cosmeticsVersion } : {}),
    ...(general ? { generalVersion } : {}),
    effectiveDate,
    disclaimer,
  }
}
