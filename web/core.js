const esc = (s) =>
  String(s ?? '').replace(
    /[<>&"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
  )
const icon = (name, size = 17) =>
  name
    ? '<svg aria-hidden="true" viewBox="0 0 24 24" width="' +
      size +
      '" height="' +
      size +
      '" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
      icons[name] +
      '</svg>'
    : ''
const button = (id, label, ic = '', cls = '', off = false) =>
  '<button data-cmd="' +
  id +
  '" class="' +
  cls +
  '" ' +
  (off ? 'disabled' : '') +
  '>' +
  icon(ic) +
  esc(label) +
  '</button>'
const mini = (id, label, ic, off = false) =>
  '<button class="mini" title="' +
  label +
  '" aria-label="' +
  label +
  '" data-cmd="' +
  id +
  '" ' +
  (off ? 'disabled' : '') +
  '>' +
  icon(ic, 16) +
  '</button>'
const input = (key, title, value, length, rows = 0, hint = '') => {
  const attrs = 'data-field="' + key + '" maxlength="' + length + '" placeholder="' + esc(hint) + '"'
  return (
    '<label class="field"><span>' +
    title +
    '</span>' +
    (rows
      ? '<textarea rows="' + rows + '" ' + attrs + '>' + esc(value) + '</textarea>'
      : '<input ' + attrs + ' value="' + esc(value) + '">') +
    '</label>'
  )
}
const pic = (item, cls = '') =>
  item && !item.missing
    ? '<img class="' +
      cls +
      '" src="' +
      esc(item.url) +
      '" alt="' +
      esc(item.label || '商品图片') +
      '" draggable="false">'
    : '<p class="muted">文件不可用</p>'
const note = (s, alert = false) => '<p class="' + (alert ? 'alert' : 'note') + '">' + esc(s) + '</p>'
const row = (a, b = '') => '<div class="pair">' + a + b + '</div>'
const stampTime = (t) =>
  new Date(t).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
const duration = (d) => d.shots.reduce((n, s) => n + s.seconds, 0)
const group = (key, items, value) =>
  '<div class="choices">' +
  items.map((v) => button('set:' + key + ':' + v, v, '', v === value ? 'chosen' : '')).join('') +
  '</div>'
const heading = (title, sub = '') => '<h2>' + esc(title) + '</h2>' + (sub ? note(sub) : '')
const columns = (a, b) =>
  '<section class="options">' + a + '</section><section class="work">' + b + '</section>'
function taskList(v) {
  return (
    '<div class="drawer">' +
    row('<h2>所有商品的任务</h2>', mini('jobs', '关闭', 'X')) +
    drawerTools() +
    (v.draftFlow?.message ? note(v.draftFlow.message, true) : '') +
    (allTasks(v)
      .map(
        (j) =>
          '<div class="task">' +
          (j.pid === v.id
            ? '<small>当前商品 · ' + esc(v.doc.product.name) + '</small>'
            : button('project:' + j.pid, j.projectName + ' · 打开商品', 'ArrowUpRight', 'link jobProject')) +
          row(
            '<b>' + v.labels.tasks[j.kind] + ' · v' + j.rev + '</b>',
            '<span>' + jobStatus[j.status] + '</span>'
          ) +
          (activeJob(j) ? '<progress max="1" value="' + j.progress + '"></progress>' : '') +
          (j.message ? note(j.message, j.status === 'failed') : '') +
          row(
            '<small>' + stampTime(j.started) + '</small>',
            activeJob(j)
              ? button('cancel:' + j.id, '取消', 'X', 'link')
              : j.pid === v.id && ['failed', 'interrupted', 'cancelled'].includes(j.status)
                ? button('retry:' + j.id, '重试', 'RotateCcw', 'link')
                : ''
          ) +
          '</div>'
      )
      .join('') || note('还没有任务。')) +
    '</div>'
  )
}
