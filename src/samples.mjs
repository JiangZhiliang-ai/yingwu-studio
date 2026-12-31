// Built-in example projects. Brand, products and filing data are fictional.
import { join } from 'node:path'
const assets = join(import.meta.dirname, '../assets')
const profile = { registration: '示例编号，非真实备案', evidence: '示例资料，仅供体验流程' }
export const showcase = [
  {
    id: 'cream',
    product: {
      ...profile,
      name: '澄屿 保湿面霜',
      spec: '50g',
      facts: '保湿、质地轻润、磨砂玻璃罐',
      category: '普通',
      effects: ['保湿'],
    },
    platform: 'xiaohongshu',
    draft:
      '换季脸上发干的时候，早晚取一点抹匀。澄屿保湿面霜质地轻润，推开不黏手，50g 磨砂小罐放在台面上也好看。',
    shots: [
      ['water', '换季，脸有点干？', '天气变干了，脸上是不是也跟着发干？'],
      ['stone', '轻轻一推就开', '这款面霜，质地轻轻的，一推就开，不黏手。'],
    ],
  },
  {
    id: 'serum',
    product: {
      ...profile,
      name: '澄屿 舒缓精华',
      spec: '30ml',
      facts: '舒缓、滴管取量、琥珀色玻璃瓶',
      category: '普通',
      effects: ['舒缓'],
    },
    platform: 'douyin',
    draft: '洁面以后，滴两滴在掌心，轻轻按压上脸。澄屿舒缓精华，30ml 滴管瓶，用量自己说了算。',
    shots: [
      ['rock', '夜里，慢下来', '忙完了，留几分钟给自己。'],
      ['stone', '两滴，按压上脸', '洗完脸，滴两滴在手心，轻轻按压上脸。'],
    ],
  },
  {
    id: 'sun',
    product: {
      ...profile,
      name: '澄屿 轻盈防晒乳',
      spec: '50ml',
      facts: '防晒、乳液质地、软管包装',
      category: '特殊',
      effects: ['防晒'],
    },
    platform: 'douyin',
    draft: '出门前均匀涂抹，出汗或戏水后记得补涂。澄屿轻盈防晒乳，50ml 软管，放进包里刚刚好。',
    shots: [
      ['shore', '海边见，防晒涂好', '去海边之前，先把防晒涂好。'],
      ['water', '记得补涂', '出汗，或者下过水，记得补涂。'],
    ],
  },
  {
    id: 'lip',
    product: {
      ...profile,
      name: '澄屿 丝绒唇膏',
      spec: '单支',
      facts: '正红色、丝绒管身',
      category: '普通',
      effects: ['美容修饰'],
    },
    platform: 'xiaohongshu',
    draft: '一支正红，配白衬衫就很好看。澄屿丝绒唇膏，薄涂日常，叠涂更浓。',
    shots: [
      ['velvet', '一抹正红', '一抹正红，气场就来了。'],
      ['stone', '薄涂日常，叠涂更浓', '轻轻涂是日常，多涂两层，颜色更浓。'],
    ],
  },
  {
    id: 'scent',
    product: {
      ...profile,
      name: '澄屿 雾境淡香水',
      spec: '50ml',
      facts: '芳香、弧面玻璃瓶',
      category: '普通',
      effects: ['芳香'],
    },
    platform: 'xiaohongshu',
    draft: '像清晨走进起雾的花园。澄屿雾境淡香水，50ml，喷在手腕和衣角，留一点自己的味道。',
    shots: [
      ['mist', '清晨，起雾的花园', '好像清晨，走进了起雾的花园。'],
      ['rock', '留一点自己的味道', '喷在手腕上，留一点自己的味道。'],
    ],
  },
]
const basic = ['orange.png', 'garden.png', 'beach.png']
export const sampleSource = (id) => join(assets, 'showcase', id + '.png')
export const sampleImage = (id, scene) => join(assets, 'showcase', id + '-' + scene + '.jpg')
// Unlabelled plate and transparent subject behind a built-in example image.
export function sampleFiles(image) {
  if (!image?.sample) return null
  if (image.sampleId)
    return { image: sampleImage(image.sampleId, image.style.scene), source: sampleSource(image.sampleId) }
  return basic.includes(image.file)
    ? { image: join(assets, image.file), source: join(assets, 'mori.png') }
    : null
}
