await window.ready
const checkReady = async () => {
  await Promise.allSettled([...document.images].map((x) => x.decode()))
  await document.fonts.ready
  await new Promise((r) => setTimeout(r, 140))
}
const route = 'ROUTE'
if (ui.route !== route) await command('go:' + route)
await checkReady()
const offscreen = [],
  overfull = [],
  invalid = [],
  unbound = []
for (const b of document.querySelectorAll('button,select,input,textarea,svg')) {
  const r = b.getBoundingClientRect(),
    label = b.dataset.cmd || b.id || b.dataset.field || b.tagName
  if (r.width < 1) continue
  const scroll = b.closest(
    '.options,.sequence,.historyList,.rvscroll,.ct-right,.ct-assets,.ct-script,.lm-node,.rvhistory,.rvbody,.rvlist'
  )
  if (!scroll && (r.top < -1 || r.left < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1))
    offscreen.push(label)
  if (b.matches('button') && b.scrollWidth > b.clientWidth + 3) overfull.push(label)
  if (b.matches('svg') && b.textContent.includes('undefined')) invalid.push(label)
  if (b.matches('button') && !b.dataset.cmd && !b.id && !b.closest('.lm-node'))
    unbound.push(b.outerHTML.slice(0, 100))
}
const failed = [...document.images].filter((x) => !x.naturalWidth).map((x) => x.src)
const notice = document.getElementById('notice').textContent
return {
  route: ui.route,
  failed,
  invalid,
  offscreen: [...new Set(offscreen)],
  overfull,
  unbound,
  notice,
  viewport: [innerWidth, innerHeight],
  header: document.querySelector('#main h2,#main h3')?.textContent,
  buttons: document.querySelectorAll('button').length,
}
