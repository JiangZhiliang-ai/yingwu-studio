await window.ready
const required = (ok, what) => {
  if (!ok) throw new Error(what)
}
required(view.pack && view.video && view.report, 'Missing data on restart')
const original = { id: view.id, rev: view.rev, path: view.pack.path }
const hit = async (name) => {
  const el = document.querySelector('[data-cmd="' + name + '"]')
  required(el && !el.disabled, 'Missing ' + name)
  el.click()
  await serial
  required(document.querySelector('#top').scrollWidth <= innerWidth, 'Dock overflow')
}
await hit('go:copy')
const field = document.querySelector('[data-field="draft"]')
const draft = '手写文案保持不变'
field.value = draft
field.dispatchEvent(new Event('input', { bubbles: true }))
await hit('go:check')
await hit('platform:jd')
required(
  view.doc.draft === draft && !view.report && !view.pack && view.video,
  'Stale results after platform change'
)
required(
  view.doc.platform === 'jd' && document.querySelector('.rvscope').textContent.includes('京东场景规则'),
  '切换平台后使用京东场景规则'
)
await hit('go:cut')
await hit('cut:pick:0')
const input = document.querySelector('[data-field="caption"]')
input.value = '新的字幕'
input.dispatchEvent(new Event('input', { bubbles: true }))
await new Promise((r) => setTimeout(r, 650))
await serial
required(!view.video && !document.querySelector('video'), 'Stale video')
await hit('go:product')
const id = view.id
const created = await rpc('create', { file: view.selected.path, name: '自有样品' })
required(created.id !== id && !created.images.length && !created.doc.sample, 'Cross project data')
view = await rpc('open', { id: created.id })
draw()
const actual = [...document.images].find((x) => x.src === view.source.url)
await actual.decode()
required(actual.naturalWidth === 1080, 'Imported width')
const projects = document.querySelector('#projects')
projects.value = id
projects.dispatchEvent(new Event('change', { bubbles: true }))
await serial
required(view.id === id && view.doc.draft === draft, 'Switch back')
required(view.jobs.filter((j) => j.status === 'done').length >= 7, 'Missing jobs')
await hit('go:video')
return {
  original,
  caption: view.doc.shots[0].caption,
  projects: view.projects.length,
  manual: view.doc.draft,
}
