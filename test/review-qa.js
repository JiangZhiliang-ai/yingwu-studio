// Native --qa only. Run against a fresh isolated library prepared by test/prepare-sample.mjs.
await window.ready
if (!window.__QA || !view.doc.sample || !view.video || !view.report?.samples?.length || view.pack)
  throw Error('审核验收需使用带有示例短片、最新报告的独立测试库。')
const checks = []
const wait = (ms) => new Promise((done) => setTimeout(done, ms))
const expect = (condition, why) => {
  if (!condition) throw Error(why + ' / ' + $('#notice')?.textContent + ' / ' + checks.join('，'))
  checks.push(why)
}
const btn = (code) => document.querySelector('[data-cmd="' + code + '"]')
const tap = async (code) => {
  const b = btn(code)
  if (!b || b.disabled) throw Error('不可操作 ' + code + ' / ' + ui.route + ' / ' + $('#notice').textContent)
  b.click()
  await serial
  await wait(35)
}
const change = async (patch) => {
  await mutation('change', { patch })
  draw()
}
const issue = (key) => 'review:issue:' + view.issues.findIndex((x) => x.key === key) + ':' + view.rev
const fit = (name) => {
  const panes = [
    ...document.querySelectorAll(
      '.rvworkspace,.rvscroll,.rvpreview,.rvmanifest,.rvpreviewbar,.rvhead,.rvbottom'
    ),
  ]
  expect(panes.length && panes.every((p) => p.scrollWidth < p.clientWidth + 2), name + '无横向溢出')
}
const run = async (kind) => {
  const prev = view.jobs.map((j) => j.id)
  await tap('run:' + kind)
  for (let i = 0; i < 720 && view.jobs.some(activeJob); i++) {
    await wait(250)
    await serial
  }
  const j = view.jobs.find((j) => j.kind === kind && !prev.includes(j.id))
  expect(j?.status === 'done', kind + ' ' + (j?.message || j?.status || '未启动'))
}
const before = view.reportId
const index = view.report.hits.findIndex((x) => x.word === '最佳')
await tap('go:check')
expect(rvIssueCount(view) === view.issues.length + view.report.hits.length, '审核计数')
expect(
  $('.rvevidence').innerText.includes('帧') &&
    document.querySelectorAll('.rvevidence details').length === view.report.samples.length &&
    view.report.samples.filter((s) => s.evidenceFile).length >= 3,
  '全片解码与首尾及中段样帧'
)
fit('审核')
await tap('review:sample:frame.0.first')
await $('#floating .zoomed').decode()
expect($('#floating .zoomed').naturalWidth > 0, '打开首帧')
await tap('dismiss')
const interior = view.report.samples.find((s) => s.evidenceFile)
await tap('review:sample:' + interior.key)
await $('#floating .zoomed').decode()
expect($('#floating .zoomed').naturalWidth > 0, '打开中段样帧')
await tap('dismiss')
await tap('review:edit:' + index)
const draft = $('[data-field="draft"]')
expect(draft?.value.slice(draft.selectionStart, draft.selectionEnd) === '最佳', '定位文案')
await tap('go:check')
await tap('fix:' + index)
expect(
  !view.report && !view.reportId && !view.doc.draft.includes('最佳') && !$('.rvmark'),
  '修改使旧报告失效'
)
await tap('go:out')
await tap('review:preview:' + before)
expect($('.rvmetadata').innerText.includes('历史报告'), '历史报告标识')
await tap('open:' + before)
await tap('go:check')
await run('check')
const after = view.reportId
expect(after && after !== before && view.report.hits.length === 0, '当前报告')
await tap('go:out')
await tap('review:preview:' + after)
expect($('.rvmetadata').innerText.includes('当前报告'), '切换当前报告')
await run('export')
const pack = view.pack
expect(
  pack?.files.includes('质量检查.txt') && pack.files.length === document.querySelectorAll('.rvopen').length,
  '打包及清单'
)
fit('作品清单')
for (const [i, name] of pack.files.entries()) {
  await tap('review:file:' + pack.id + ':' + i)
  if ($('#notice').classList.contains('error'))
    throw Error('文件打开失败 ' + name + ' / ' + $('#notice').textContent)
}
expect(true, '逐项验证作品文件可访问')
await tap('reveal:' + pack.id)
const shots = structuredClone(view.doc.shots)
const removed = shots.at(-1).imageId
await change({ shots: shots.slice(0, -1) })
await tap('review:preview:' + removed)
await tap('review:extra:' + removed)
expect(
  rvPictures(view).length === 3 && !view.report && !view.pack && !view.video,
  '附加图纳入交付且旧作品失效'
)
await tap('review:extra:' + removed)
expect(rvPictures(view).length === 2 && !view.doc.outputImages.length, '移除附加图')
await change({ shots })
expect(view.reportId === after && view.pack?.id === pack.id, '恢复原分镜及匹配的报告和作品包')
const id = view.doc.selected
await change({ product: { spec: '500 mL' }, draft: '规格 330 mL' })
expect(!btn('run:export') && $('.rvdelivery .rvbottom [data-cmd="go:check"]'), '规格冲突拦截导出')
await tap('go:check')
fit('异常检查')
await tap(issue('draft'))
expect(ui.route === 'copy', '定位冲突文案')
await tap('go:check')
await tap(issue(id))
await $('.rvcompare img').decode()
expect(
  $('.rvcompare').innerText.includes('500 mL') && $('.rvcompare').innerText.includes('330 mL'),
  '复核前后资料对照'
)
await tap('review:confirm:' + id + ':' + view.rev)
expect(
  !view.issues.some((x) => x.key === id) &&
    view.issues.some((x) => x.key === 'draft' && x.severity === 'error'),
  '单图确认保留实际文案冲突'
)
const standalone = shots.map((s, i) => (i === 1 ? { ...s, narration: '规格 330 mL' } : s))
await change({ shots: standalone })
await tap(issue('narration.1'))
expect(
  ui.route === 'cut' && ui.index === 1 && document.activeElement?.dataset.field === 'narration',
  '定位独立配音稿'
)
await tap('go:check')
return { checks, files: pack.files.length, issues: rvIssues(view).length, blocked: rvErrors(view).length }
