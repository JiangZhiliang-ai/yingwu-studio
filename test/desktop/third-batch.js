await window.ready
if (!window.__QA || !view.doc.sample) throw Error('仅使用独立验收库')
const results = []
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const expect = (ok, label) => {
  if (!ok)
    throw Error(
      label +
        ' / ' +
        $('#notice').textContent +
        ' / ' +
        JSON.stringify(view.draftFlow) +
        ' / ' +
        results.join('、')
    )
  results.push(label)
}
const tap = async (c) => {
  const el = document.querySelector('[data-cmd="' + c + '"]')
  if (!el || el.disabled) throw Error('无法点击 ' + c)
  el.click()
  await serial
  await wait(65)
}
const sample = view.id
expect($('.guideBar').querySelectorAll('nav button').length === 5, '五步引导')
for (const cmd of ['desk:versions', 'desk:models', 'desk:batch']) {
  expect(!!$('.guideBar [data-cmd="' + cmd + '"]'), cmd + ' 入口')
  await tap(cmd)
  expect(
    !$('#floating').hidden && !/种子|AnimateDiff|全片解码/.test($('#floating').innerText),
    cmd + ' 可直接使用'
  )
  await command('dismiss')
}
const native = window.rpc
window.rpc = (m, p) =>
  m === 'native.pick'
    ? Promise.resolve(decodeURIComponent(new URL('../assets/mori.png', location.href).pathname))
    : native(m, p)
await tap('import')
window.rpc = native
const id = view.id
expect(id !== sample, '导入新商品')
await mutation('change', {
  patch: {
    product: { name: '初稿测试气泡水', spec: '330毫升', category: '非化妆品', facts: '鲜橙风味、罐装' },
  },
})
draw(true)
await tap('firstDraft')
expect(!!view.draftFlow?.kind, '开始自动制作')
await command('project:' + sample)
await tap('jobs')
expect(
  view.id === sample && view.allJobs.some((j) => j.pid === id && activeJob(j)) && !!$('.drawer .jobProject'),
  '切换商品后看到另一件的进度'
)
await tap('project:' + id)
expect(view.id === id, '从任务记录回到原商品')
for (let i = 0; i < 1000 && view.draftFlow?.kind; i++) {
  await wait(200)
  await serial
}
const completed = view.jobs
  .filter((j) => j.status === 'done')
  .map((j) => j.kind)
  .reverse()
expect(completed.join(',') === 'image,compose,storyboard,video,check', '五项后台任务依序完成')
expect(
  view.selected && view.doc.draft && view.doc.shots.length >= 1 && view.report && !view.pack,
  '生成主图、文案、分镜、短片和检查报告，等待人工核对'
)
expect(
  view.video?.width === 720 && view.video?.height === 1280 && view.video.reframed[0],
  '方形主图按竖屏合成'
)
for (const [route] of steps) {
  await command('go:' + route)
  expect(!/种子|AnimateDiff|全片解码|建议使用简短英文/.test(document.body.innerText), '术语检查 ' + route)
}
await command('go:cut')
const preview = $('.ct-reframed')
await preview?.decode()
expect(preview?.naturalWidth === 1080 && preview?.naturalHeight === 1920, '分镜预览使用竖版底图')
await wait(300)
return {
  results,
  completed,
  ratio: view.video.ratio,
  words: view.report.dictionaryVersion,
  video: view.video.path,
  guide: $('.guideBar').innerText,
}
