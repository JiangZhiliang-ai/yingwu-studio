// These local checks flag claims for a person to verify. They never invent
// eligibility or substitute text that could change the merchant's promise.
import { createHash } from 'node:crypto'

const common = [
  [
    '01',
    '站外交易',
    /加(?:我)?(?:微信|微[信芯]|vx|v信|weixin|wechat|qq)|扫码(?:私聊|转账|付款|下单)|私下(?:付款|交易|转账)|(?:微信|支付宝)(?:直接)?(?:转账|收款|下单)|站外(?:购买|下单|支付)/gu,
    '核对联系方式和付款路径，使用店铺内的客服及下单入口。',
  ],
  [
    '02',
    '评价激励',
    /(?:五星|五分|5星|[晒好]评|好评|晒单)(?:好评|带图|后|有|即|可|就|截图){0,3}(?:返(?:现|利|款|钱|红包|[0-9]+元)|送(?:礼|券|红包)|领(?:券|红包|现金)|奖励)|(?:返现|红包)换好评/gu,
    '核对赠品、红包是否与好评或指定评价挂钩，避免用利益换取特定评价。',
  ],
  [
    '03',
    '活动价格',
    /(?:全店|全场|全员|人人|无门槛)(?:均可|都能|立享|可享)?(?:券后价|到手价|满减|半价|立减|领券)|(?:到手价|券后价|定金抵扣|预售到手)[¥￥]?\d+(?:\.\d{1,2})?元?/gu,
    '核对优惠门槛、适用规格、时段和结算价，区分预付定金与完整成交价。',
  ],
  [
    '04',
    '店铺资质',
    /(?:品牌)?官方旗舰店|厂家唯一授权|品牌官方授权|官方指定(?:店铺|经销商|代理商)/gu,
    '核对店铺类型、商标授权范围和有效期，不要将经销资格写成平台背书。',
  ],
]
const policies = {
  taobao: [
    [
      '11',
      '淘宝会员权益',
      /88vip(?:会员)?(?:95折|九五折|折扣|价格?|专享|立减|红包|包邮|优惠|可用|免单)?|淘气值(?:专享|抵扣|兑换)/gu,
      '对照淘宝会员权益页，核对本商品是否参加、会员范围和实际折扣。',
    ],
    [
      '12',
      '淘宝优惠叠加',
      /(?:淘宝|天猫|平台|满减)?消费券|消费金(?:抵扣|叠加|可用)|跨店满减|官方立减|淘宝红包|淘金币(?:抵扣|可用|返还)|聚划算(?:补贴|专享|价)|百亿补贴/gu,
      '核对淘宝活动报名结果、指定商品、券的使用期和叠加条件，按实际结算说明。',
    ],
    [
      '13',
      '淘宝店铺与服务',
      /(?:淘宝|天猫)(?:官方(?:认证|推荐|直营|旗舰店)|自营|直营|认证|极速退款)|天猫超市直供|淘宝心选|假一赔(?:十|四|三|10|4|3)/gu,
      '核对店铺主体、活动标识和实际服务承诺，保留资质或服务依据。',
    ],
    [
      '14',
      '淘宝互动激励',
      /(?:收藏加购|加购收藏|收藏店铺|关注店铺|收藏宝贝|点淘关注)(?:就|即|可|后)?(?:送|返|抽|领|得)(?:红包|现金|赠品|礼品|优惠券|券|礼|奖|现)/gu,
      '核对互动活动的参与条件及兑现方式，检查是否以不实奖励换取关注或收藏。',
    ],
    [
      '15',
      '淘宝退换保障',
      /(?:淘宝|天猫|全店|无条件)?(?:退货包运费|退货免运费|上门取件全免费|无条件退换货)|(?:全场|全店|免费)送运费险/gu,
      '对照订单保障标识，核对退换条件、运费补偿限额、地区及件数。',
    ],
  ],
  jd: [
    [
      '11',
      '京东经营主体',
      /京东(?:自营(?:旗舰店|店)?|官方(?:认证|推荐|直供|旗舰店)|直营|直供|自有品牌)|自营旗舰店/gu,
      '对照商品页的销售方和店铺类型，区分京东自营、第三方店铺与京东物流。',
    ],
    [
      '12',
      '京东配送时效',
      /211限时达|京准达|京东(?:物流|配送|快递|秒送|小时达|次日达|当日达)|(?:全国|全境|全区|保证|承诺)(?:包邮)?(?:当日达|次日达|隔日达|次日送达)/gu,
      '核对库存、配送方、可达地区和截单时间，具体时效看当前地址的订单提示。',
    ],
    [
      '13',
      '京东价保',
      /(?:京东|全程|无条件|自动|永久)?(?:\d{1,3}天)?(?:价保|价格保护)(?:\d{1,3}天)?|保价\d{1,3}天|降价(?:必赔|退差价|补差价)/gu,
      '查看京东商品的价保标识，核对起算时间、期限及不适用情形。',
    ],
    [
      '14',
      '京东会员与支付',
      /(?:京东)?plus(?:会员)?(?:专享(?:立减|价)?|立减|价|优惠|免邮|返利|权益|折扣)|京东plus会员|京豆(?:抵扣|返还|翻倍)|(?:京东)?白条(?:分期)?(?:免息|立减|优惠)|京东秒杀价/gu,
      '核对收货账号对应的会员或支付权益、活动商品、额度和有效期。',
    ],
    [
      '15',
      '京东售后',
      /京东(?:售后|上门换新|免费安装|只换不修|放心购)|只换不修|免费上门取退|全国联保/gu,
      '核对当前商品的服务提供方、地区、售后标识、期限和费用。',
    ],
  ],
}
const names = { taobao: '淘宝', jd: '京东' }
const negated =
  /(?:不含|不接受|不允许|不提供|不进行|不享受|不支持|不参与|不适用|并非|不是|非|不承诺|不可|请勿|禁止|拒绝|严禁|谨防|无需)$/u
const compiled = Object.fromEntries(
  Object.entries(policies).map(([k, rules]) => {
    const id = k === 'jd' ? 'JD' : 'TB'
    const list = [...common, ...rules].map(([n, category, pattern, advice]) => ({
      ruleId: id + '-' + n,
      category,
      pattern,
      advice,
    }))
    const digest = createHash('sha256')
      .update(negated.source)
      .update(JSON.stringify(list, (_k, v) => (v instanceof RegExp ? v.toString() : v)))
      .digest('hex')
      .slice(0, 8)
    return [k, { list, version: id + '-1.' + digest }]
  })
)
export const ruleVersion = (platform) =>
  Object.hasOwn(compiled, platform) ? compiled[platform].version : null

// Ignore whitespace, zero-width separators and full-width forms for matching
// while preserving UTF-16 ranges for find/edit and the exported evidence.
function folded(text) {
  let str = '',
    pos = 0
  const from = [],
    to = []
  for (const c of text) {
    const normalized = c.normalize('NFKC').toLowerCase()
    if (!/^[\s\u200b-\u200f\ufeff]+$/u.test(normalized)) {
      for (let i = 0; i < normalized.length; i++) {
        from.push(pos)
        to.push(pos + c.length)
      }
      str += normalized
    }
    pos += c.length
  }
  return { str, from, to }
}
export function commerceHits(platform, items, base) {
  if (!ruleVersion(platform)) return base
  const grouped = Map.groupBy(base, (h) => h.key)
  const result = []
  for (const { key, label, text } of items) {
    const { str, from, to } = folded(text)
    const hits = grouped.get(key) || []
    for (const { ruleId, category, pattern, advice } of compiled[platform].list) {
      for (const m of str.matchAll(pattern)) {
        const start = from[m.index],
          end = to[m.index + m[0].length - 1]
        if (negated.test(str.slice(Math.max(0, m.index - 6), m.index))) continue
        hits.push({ key, label, start, end, category, ruleId, advice, source: names[platform] + '场景预检' })
      }
    }
    // One selectable range per overlapping region. Retain every source and
    // custom term, and suppress automated edits when a claim needs evidence.
    hits.sort((a, b) => a.start - b.start || b.end - a.end || Number(!!b.ruleId) - Number(!!a.ruleId))
    for (const hit of hits) {
      const last = result.at(-1)
      if (last?.key === key && hit.start < last.end) {
        last.end = Math.max(last.end, hit.end)
        if (!last.related)
          last.related = [{ source: last.source, category: last.category, ruleId: last.ruleId }]
        last.related.push({ source: hit.source, category: hit.category, ruleId: hit.ruleId })
        if (hit.ruleId && !last.ruleId)
          Object.assign(last, {
            ruleId: hit.ruleId,
            advice: hit.advice,
            source: hit.source,
            category: hit.category,
          })
        if (hit.ruleId && hit.ruleId !== last.ruleId && hit.advice !== last.advice)
          last.advice += ' ' + hit.advice
      } else result.push({ ...hit })
    }
  }
  return result
}
