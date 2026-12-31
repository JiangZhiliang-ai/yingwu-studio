// Only confirmed creative fields override upstream defaults. Keep any product
// wording out of the background layer: the source photo supplies the package.
const materials = {
  食品: 'fresh natural textures',
  美妆: 'luxury satin texture',
  服饰: 'editorial textile texture',
  '3C数码': 'sleek metallic surface',
  家居: 'minimal natural materials',
  母婴: 'gentle pastel tones',
  运动户外: 'athletic energetic colors',
  图书: 'matte paper texture',
  珠宝配饰: 'polished reflective surface',
}
const lighting = [
  [/逆光|轮廓|rim[ -]?light|backlit/i, 'soft rim light', 1.02],
  [/冷|蓝光|cool|cold/i, 'cool studio light', 0.94],
  [/黄昏|夕阳|金色|暖|warm|sunset/i, 'warm golden light', 1.03],
  [/低调|暗|夜|low[ -]?key|dark/i, 'moody low-key lighting', 0.78],
  [/强光|高调|明亮|bright|high[ -]?key/i, 'bright high-key lighting', 1.12],
  [/日光|太阳|daylight|sun/i, 'natural angled daylight', 1.04],
  [/柔光|柔和|soft/i, 'soft diffused lighting', 1.08],
]
const motifs = [
  [/冰块|冰晶|冷饮|冰镇/i, 'ice crystals'],
  [/薄荷/, 'mint foliage'],
  [/柠檬/, 'lemon yellow'],
  [/鲜橙|橙色|柑橘/, 'citrus tones'],
  [/气泡|水珠/, 'water droplets'],
  [/木质|木纹/, 'wood grain'],
  [/大理石/, 'marble surface'],
  [/花瓣/, 'soft petals'],
  [/浅粉|粉色/, 'pastel pink'],
  [/奶油色|米白/, 'warm ivory'],
  [/天蓝|蓝色/, 'sky blue'],
  [/水面|水波|涟漪/, 'water ripples'],
  [/绿叶|树叶|草木/, 'green leaves'],
  [/玻璃/, 'glass reflections'],
  [/丝绸|丝缎/, 'satin drape'],
  [/沙滩|海滩/, 'sandy beach'],
  [/海浪/, 'ocean waves'],
  [/散景|虚化/, 'bokeh'],
]
function motif(text, limit = 2) {
  return motifs
    .filter(([re]) => re.test(text))
    .map(([, name]) => name)
    .slice(0, limit)
    .join(' ')
}
const words = (s, n) => s.trim().split(/\s+/).slice(0, n).join(' ')

export function direct(plan, { product, creative = {}, style }) {
  const modules = { ...plan.modules }
  const composition = modules.composition_text || modules.subject_text
  const preferred = /商品[^，。]{0,14}左侧/.test(composition)
    ? 'left'
    : /商品[^，。]{0,14}右侧/.test(composition)
      ? 'right'
      : 'center'
  const layout =
    creative.layout && creative.layout !== 'auto'
      ? creative.layout
      : style && !style.title?.trim() && !style.subtitle?.trim()
        ? 'center'
        : preferred
  const lightingText = creative.lighting?.trim() || modules.lighting_text
  const [, illumination, brightness] = lighting.find(([re]) => re.test(lightingText)) || [
    null,
    words(lightingText || 'soft light', 3),
    1,
  ]
  const finish = materials[plan.category.split('>')[0].trim()] || 'clean commercial photography'
  const description = creative.prompt?.trim() || ''
  const cues = motif([product.name, product.facts, plan.reference?.atmosphere, modules.style_text].join(' '))
  // The offline scene adapter accepts 16 additional words. Prioritize the
  // editor's own prompt and use only the remaining space for automatic cues.
  const direction = /[\u3400-\u9fff]/.test(description)
    ? [
        motif(description, 4),
        lighting.find(([re]) => re.test(description))?.[1],
        description.replace(/[^a-zA-Z0-9 -]+/g, ' ').trim(),
      ]
        .filter(Boolean)
        .join(', ')
    : description
  const scenePrompt = words([direction, illumination, finish, cues].filter(Boolean).join(', '), 16).replace(
    /,$/,
    ''
  )
  const renderPlan = { layout, lighting: lightingText, brightness, scenePrompt, category: plan.category }
  const positions = {
    left: '商品在左侧 56% 区域，右侧预留给标题与副标题',
    right: '商品在右侧 56% 区域，左侧预留给标题与副标题',
    center: '商品水平居中，标题和副标题位于上方独立区域',
  }
  modules.subject_text = '保持商品原图的轮廓、比例、标签、商标和颜色。' + positions[layout]
  modules.composition_text = positions[layout]
  modules.lighting_text = lightingText
  if (description) modules.background_text += '，' + description
  let prompt = plan.prompt
  for (const [label, key] of [
    ['主体', 'subject_text'],
    ['构图', 'composition_text'],
    ['布光', 'lighting_text'],
    ['背景', 'background_text'],
  ]) {
    prompt = prompt.replace('【' + label + '】' + plan.modules[key], () => '【' + label + '】' + modules[key])
  }
  return { ...plan, modules, prompt, renderPlan }
}
