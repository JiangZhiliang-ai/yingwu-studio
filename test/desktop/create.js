await window.ready
let results = []
const delay = (ms) => new Promise((r) => setTimeout(r, ms))
const check = (bool, message) => {
  if (!bool)
    throw Error(
      message + ' / ' + document.getElementById('notice').innerText + ' / ' + JSON.stringify(results)
    )
  results.push(message)
}
const btn = (x) => document.querySelector('[data-cmd="' + x + '"]')
const tap = async (c) => {
  const b = btn(c)
  if (!b || b.disabled)
    throw Error(
      'no enabled button ' +
        c +
        ' ' +
        ui.route +
        ' ' +
        $('#notice').textContent +
        ' ' +
        JSON.stringify(results)
    )
  b.click()
  await serial
  await delay(30)
}
const field = (k) => document.querySelector('[data-field="' + k + '"]')
const type = (k, s) => {
  let el = field(k)
  if (!el) throw Error('no ' + k)
  el.value = s
  el.dispatchEvent(new Event('input', { bubbles: true }))
}
const run = async (kind) => {
  const prior = view.jobs.map((j) => j.id)
  await tap('run:' + kind)
  for (let i = 0; i < 700 && view.jobs.some(activeJob); i++) {
    await delay(250)
    await serial
  }
  const j = view.jobs.find((j) => j.kind === kind && !prior.includes(j.id))
  check(j?.status === 'done', kind + ' ' + (j?.message || 'job'))
}

const realRpc = window.rpc
window.rpc = (m, p) =>
  m === 'native.pick'
    ? Promise.resolve(decodeURIComponent(new URL('../assets/mori.png', location.href).pathname))
    : realRpc(m, p)
await tap('import')
window.rpc = realRpc
check(!view.doc.sample && ui.route === 'product' && !view.source.missing, '从本机导入素材')
type('product.name', '橙子气泡水 · 试用')
type('product.spec', '330 mL')
$('#cosCategory').value='非化妆品'
$('#cosCategory').dispatchEvent(new Event('change',{bubbles:true}))
await serial
await run('ocr')
check(view.doc.ocr.length > 0, '包装字')
await run('cutout')
check(view.cut && !view.cut.missing, '抠图文件')
await run('analyze')
check(view.analysis?.product, '商品分析')
type('product.facts', '鲜橙味、罐装、细密气泡')
await tap('go:copy')
await tap('platform:xiaohongshu')
await tap('compose')
for(let i=0;i<600 && view.jobs.some(activeJob);i++){await delay(250);await serial}
check(
  view.doc.draft.trim() && view.doc.copyOrigin?.engine !== 'manual',
  '文案 ' + view.doc.copyOrigin?.engine
)
await tap('go:image')
check(view.models.selected.imageEngine==='local','默认使用背景合成')
await tap('genImage:diffusion')
await tap('set:scene:beach')
await tap('set:styleRatio:3:4')
type('creative.prompt', 'sea foam, tropical beach, white clouds')
await run('image')
check(view.selected?.engine === 'diffusion' && view.selected.style.ratio === '3:4', '本机生图')
await tap('append')
check(ui.route === 'cut' && view.doc.shots.length === 1, '加入第 1 镜')
type('caption', '开罐，一口鲜橙。')
await tap('go:video')
check(view.doc.shots[0].caption === '开罐，一口鲜橙。', '字幕跨页保存')
await tap('videoMode:motion')
await run('video')
check(view.video?.mode === 'motion' && !!$('#startMovie'), '动态背景视频')
await tap('go:check')
await run('check')
check(view.report && Array.isArray(view.report.hits), '审核')
await tap('go:out')
await run('export')
check(!!view.pack && !view.pack.missing, '作品包')
return { results, project: view.id, pack: view.pack.path }
