import { check, semanticVersion } from './domain.mjs'
import { localReview, localModel } from './local-assist.mjs'

// The personal workspace has no credentials, account or network adapter.
// A local failure leaves the rules and their evidence visible for a retry.
export function reviewOnDevice(report, d, signal) {
  return reviewWithModel(report, d, signal, {
    status: 'local',
    model: () => localModel,
    request: ({ sources, product }, stop) => localReview(sources, stop, product),
  })
}

// Model output can only add a finding at a verified span of the original.
// Commit additions only after the entire response has been validated.
export async function reviewWithModel(report, d, signal, { status, model, request }) {
  const sources = report.sources
    .filter((s) => s.text?.trim())
    .map(({ key, label, text, platform }) => ({ key, label, text, platform }))
  try {
    signal.throwIfAborted()
    const { hits } = await request(
      {
        platform: d.platform,
        product: {
          name: d.product.name,
          category: d.product.category,
          effects: d.product.effects,
          facts: d.product.facts,
        },
        sources,
      },
      signal
    )
    signal.throwIfAborted()
    check(Array.isArray(hits) && hits.length <= 500, '复核格式不完整')
    const extra = []
    for (const h of hits) {
      const src = sources[h?.index]
      check(
        Number.isInteger(h?.index) &&
          src &&
          typeof h.word === 'string' &&
          h.word.trim() &&
          ['拦截', '复核'].includes(h.level) &&
          typeof h.reason === 'string' &&
          h.reason.trim(),
        '复核位置无效'
      )
      const start = status !== 'done' && Number.isInteger(h.start) ? h.start : src.text.indexOf(h.word)
      check(start >= 0 && src.text.slice(start, start + h.word.length) === h.word, '原文已变化')
      const end = start + h.word.length
      if (
        [...report.hits, ...extra].some(
          (x) =>
            x.key === src.key &&
            x.start === start &&
            x.end === end &&
            (x.level === '拦截' || h.level === '复核')
        )
      )
        continue
      extra.push({
        key: src.key,
        label: src.label,
        start,
        end,
        word: h.word,
        level: h.level,
        source: status === 'local' ? '本机语义复核' : status === 'demo' ? '本地演练' : '云端语义复核',
        category: '语义复核',
        reason: h.reason.slice(0, 320),
        basis:
          d.product.category === '非化妆品'
            ? '请对照商品标签、说明、原始凭据和发布语境核实'
            : '请对照注册备案资料、功效依据与原始语境核实',
        ruleId: 'SEMANTIC',
      })
    }
    const usedModel = model()
    report.hits.push(...extra)
    if (!report.missing?.length && extra.length)
      report.result = report.hits.some((x) => x.level === '拦截') ? '拦截' : '复核'
    report.semantic = {
      status,
      checked: sources.length,
      ...(status === 'done' ? {} : { version: semanticVersion }),
      added: extra.length,
      model: usedModel,
    }
  } catch (error) {
    signal.throwIfAborted()
    report.semantic = {
      status: 'failed',
      message:
        error.code === 'BUDGET'
          ? error.message
          : status !== 'done'
            ? error.message === '待检查内容过长，请分批处理'
              ? error.message
              : '本机语义复核未完成，请检查本机文案模型后重新检查'
            : '未完成审核，请核对配置后重新检查',
    }
    report.result = '未完成审核'
  }
  return report
}
