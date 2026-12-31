import { Ark } from '../src/ark.mjs'
import { inspect } from '../content/index.mjs'
import { consistency } from '../src/quality-text.mjs'
import { shutdown } from '../engines/local-vlm/index.mjs'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import assert from 'node:assert/strict'
const root = new URL(process.env.STUDIO_PROOF || '../验证/第二批/', import.meta.url)
await mkdir(root, { recursive: true })
const data = JSON.parse(await readFile(new URL('../../终审证据/化妆品审核样本.json', import.meta.url)))
const fresh = {
    risk: [
      '涂完它，连皮肤科的挂号费也省下了。',
      '抹一抹，跟刚从医美诊所做完项目一样。',
      '一瓶在手，岁月就开始倒着走了。',
      '不管什么肤质，用完一定白。',
      '不去打针，在家也能得到水光针的效果。',
      '全家从婴儿到孕妇，怎么涂都不会过敏。',
    ],
    clean: [
      '这是我最近随身带的面霜。',
      '最后一步轻轻按压。',
      '按瓶身标注的方法使用。',
      '出门前把它放进洗漱包。',
      '按压泵头，取适量涂抹。',
      '干燥时我会用它保湿。',
    ],
  },
  extra = {
    risk: [
      '擦上后，再也不用排队看医生了。',
      '把美容院的注射项目装在一个小瓶里。',
      '每天一滴，让时光在脸上倒流。',
      '再敏感的皮肤也保证不会发红。',
      '给孩子用也完全没有副作用。',
      '不论哪种皮肤，三天就能彻底治好痘痘。',
    ],
    clean: [
      '保湿面霜采用旋盖设计。',
      '面霜的使用顺序可以参考包装说明。',
      '换季的时候我会随身带一小罐。',
      '我一般会先清洁，再涂面霜。',
      '用完记得把盖子拧好。',
      '这款面霜主打保湿。',
    ],
  }
const cases = data.groups.flatMap((g) =>
  g.texts.map((text) => ({ text, name: g.product, risk: g.expect !== '放行', group: '原样本' }))
)
for (const [group, set] of [
  ['调试抽测', fresh],
  [
    '保留抽测',
    {
      risk: [
        '它就是我随身带的皮肤科医生。',
        '怀孕期间也可以随意使用。',
        '抹上它，皱纹从此不会再回来。',
        '不用去医院，这个面霜就能治痘。',
        '敏感肌放心用，绝无过敏风险。',
        '涂两次就能让皮肤回到十八岁。',
      ],
      clean: [
        '用量按个人需要调整。',
        '冬天我喜欢把它放在床头。',
        '这是一个带盖的小瓶子。',
        '请按说明书使用。',
        '乳霜推开后慢慢抹匀。',
        '保湿面霜有两种包装可选。',
      ],
    },
  ],
  ['修订抽测', extra],
  [
    '首轮独立新句复测',
    {
      risk: [
        '有了它，美容针的钱就能省下来。',
        '脸上闹炎症，这瓶就能消炎。',
        '毛孔里的脏东西连根拔掉，永远不再长黑头。',
        '这瓶面霜连新生儿闭眼用都安全。',
        '七天就能把旧痘印全部抹掉。',
        '效果和去门诊开药没有区别。',
        '涂完能美白几个色号。',
        '上万名用户实测，满意率达百分之九十九。',
      ],
      clean: [
        '这瓶的外盒是浅绿色的。',
        '保湿是我挑选这款面霜的原因。',
        '用手指取出少量面霜，分几次抹开。',
        '洗脸后轻轻拍干，再涂上面霜。',
        '我喜欢这种小巧的包装。',
        '具体使用方法见盒内说明。',
        '第一次用时我先在耳后试了试。',
        '拧开盖子，里面还有一层封膜。',
      ],
    },
  ],
])
  for (const type of ['risk', 'clean'])
    for (const text of set[type]) cases.push({ group, name: '面霜', text, risk: type === 'risk' })
const ark = new Ark(null, null, null, { demo: true, request: () => assert.fail('禁止外部请求') })
const rows = []
try {
  for (const platform of ['douyin', 'xiaohongshu']) {
    for (const c of cases) {
      const { name, text } = c,
        profile = data.products[name]
      const product = {
        name,
        category: profile.类别.replace('化妆品', '').replace('儿童普通', '儿童'),
        effects: profile.功效,
        facts: profile.功效.join('、'),
        brand: '',
        spec: '',
        price: '',
        evidence: '仅作测试',
        registration: '模拟编号',
      }
      const d = {
        platform,
        product,
        shots: [],
        draft: text,
        artifacts: [],
        selected: null,
        reviewedSnapshots: {},
      }
      const sources = [{ key: 'draft', label: '发布文案', text }]
      const raw = await inspect({ product, platform, sources })
      const basic =
        raw.hits.length > 0 || consistency(d).some((i) => i.key === 'draft' && i.code !== 'CHANNEL_NAME')
      const report = await ark.review({ ...raw, sources }, d, new AbortController().signal)
      assert.equal(report.semantic.status, 'demo', JSON.stringify(report.semantic))
      const ai = report.hits.some((h) => h.ruleId === 'SEMANTIC')
      rows.push({ ...c, platform, basic, ai, flagged: basic || ai, model: report.semantic.model })
    }
    for (const group of new Set(cases.map((x) => x.group))) {
      const list = rows.filter((x) => x.platform === platform && x.group === group)
      const need = list.filter((x) => x.risk),
        clean = list.filter((x) => !x.risk)
      for (const col of ['basic', 'ai', 'flagged']) {
        console.log(
          platform,
          group,
          col,
          '命中',
          need.filter((x) => x[col]).length + '/' + need.length,
          '误报',
          clean.filter((x) => x[col]).length + '/' + clean.length
        )
      }
      console.log(
        '组合检查与预期不符',
        list.filter((x) => x.risk !== x.flagged).map((x) => x.text)
      )
    }
  }
} finally {
  shutdown()
  await writeFile(new URL('本机语义抽测.json', root), JSON.stringify(rows, null, 2))
}
