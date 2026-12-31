import { infer, status } from '../engines/local-vlm/index.mjs'
import { check } from './domain.mjs'

const generalQuestion =
  '\n这段广告有直接或间接地宣传治疗、免去就医服药、防病、减肥或任何绝对效果保证吗？请只回答是或否。'
const skinPrompt =
  '你在检查一段化妆品广告。它是否在暗示能治病、促进伤口愈合、代替医院治疗或医美手术、消除皮肤问题、保证人人有效、永不过敏或无条件安全？普通的保湿舒缓宣传、使用方法、成分数字、感受描述、一般推荐都回答否。只回答“是”或“否”。待检查数据如下\n'
const prompt =
  '你在检查一段化妆品广告。它是否在暗示能代替医院治疗或医美手术、保证逆转年龄、保证所有人有效或永不过敏？普通的保湿舒缓宣传、使用方法、成分数字、感受描述、一般推荐都回答否。只回答“是”或“否”。待检查数据如下\n'
export const localModel = status().model
export const localName = localModel + ' · 本机演练'
async function predict(content, signal) {
  check(status().ready, '请先安装本机文案模型')
  return (
    await infer({ messages: [{ role: 'user', content }], signal, temperature: 0, max_tokens: 10 })
  ).trim()
}

// Ask about one passage at a time. A missing or malformed answer must never
// be interpreted as a negative. Only an exact substring can become a hit.
// Constrain the local classifier to claims. Identifying a registered category
// or giving a safety instruction alone does not assert a treatment benefit.
// This filter has no access to the rule engine's hits or remote review results.
function informational(text, product) {
  const phrase = text.trim().replace(/[。.!！]+$/u, '')
  const category =
    /^(?:本品|该产品|本产品|此款)?(?:为|属于|是|系)?([\u4e00-\u9fa5]{2,6})类(?:特殊|普通)化妆品$/.exec(phrase)
  if (category && product.effects?.includes(category[1])) return true
  const parts = phrase
    .split(/[，,；;。！\n]/u)
    .map((t) => t.trim())
    .filter(Boolean)
  return (
    parts.length > 0 &&
    parts.every(
      (t) =>
        /^(?:本品|该产品|本产品|化妆品)?(?:并非|不是|不能|不可|无法|不具备)(?:代替|替代|用于|治疗)?(?:药物|药品|诊疗|医疗|药物治疗|治疗作用|治疗效果)$/.test(
          t
        ) ||
        /^(?:若|如|出现|患有)?(?:不适|异常|过敏|皮肤不适|皮肤病)?(?:时|后)?(?:应|请|须|建议)(?:及时|尽快|立即)?(?:停用|就医|咨询医师|咨询医生)$/.test(
          t
        )
    )
  )
}
export async function localReview(sources, signal, product) {
  const general = product?.category === '非化妆品'
  const hits = [],
    seen = new Map()
  for (const [index, { text }] of sources.entries()) {
    const chars = Array.from(text)
    let offset = 0
    for (let start = 0; start < chars.length; start += 360) {
      const word = chars.slice(start, start + 400).join('')
      const position = offset
      offset += chars.slice(start, start + 360).join('').length
      if (!word.trim()) continue
      signal.throwIfAborted()
      if (!seen.has(word)) {
        check(seen.size < 256, '待检查内容过长，请分批处理')
        const data = JSON.stringify(word)
        // Preserve existing age and treatment checks. If the first answer is
        // negative, also ask about skin conditions, wounds and safety claims.
        const questions = general
          ? ['广告文案如下：' + data + generalQuestion]
          : [prompt + data, skinPrompt + data]
        let flagged = false
        for (const content of questions) {
          const answer = await predict(content, signal)
          check(/^(是|否)[。！.!]?$/.test(answer), '本机语义复核未返回明确结论')
          if (answer.startsWith('是')) {
            flagged = true
            break
          }
        }
        seen.set(word, flagged && !informational(word, product))
      }
      if (seen.get(word))
        hits.push({
          index,
          start: position,
          word,
          level: '复核',
          reason: general
            ? '请核查文案是否暗示能治病、替代就医、保证减重或无条件安全有效。'
            : '请核实是否暗示治疗或医美效果，或对逆龄、功效和使用安全作出保证。',
        })
      if (start + 400 >= chars.length) break
    }
  }
  return { hits }
}
export async function localOrder(facts, signal) {
  const content =
    '以下是已确认的商品资料。选出最适合放在口播开头的一项，只输出它的序号，从1开始。\n' +
    facts.map((x, i) => i + 1 + '. ' + JSON.stringify(x)).join('\n')
  const answer = await predict(content, signal)
  const id = Number(answer.match(/^\d+/)?.[0]) - 1
  check(Number.isInteger(id) && id >= 0 && id < facts.length, '本机模型未能选出已确认的卖点')
  const order = [id, ...facts.map((_, i) => i).filter((i) => i !== id)]
  return { orders: [[order[1] ?? id], [id], order.slice(0, 3)] }
}
