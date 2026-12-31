import { serve } from '../src/team.mjs'
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import assert from 'node:assert/strict'
const root = await mkdtemp(join(tmpdir(), 'yw-ui-')),
  proof = join(import.meta.dirname, process.env.STUDIO_PROOF || '../验证/第二批/内网界面')
await mkdir(proof, { recursive: true })
const team = await serve({ root, backups: false })
const ops = []
const add = (user, name, code, load = false) =>
  ops.push({
    user,
    name,
    code: `
 const expect=(ok,why)=>{if(!ok)throw Error(why+' '+document.body.innerText.slice(0,165))};
 const tap=async cmd=>{const b=document.querySelector('[data-cmd="'+cmd+'"]');expect(b&&!b.disabled&&!b.hidden,cmd);b.click();await serial};
 const wait=ms=>new Promise(y=>setTimeout(y,ms));
 const idle=async()=>{for(let n=0;n<400&&view.jobs.some(activeJob);n++){await wait(160);await serial}expect(view.jobs[0].status==='done',view.jobs[0].message)};
 ${code}
 return document.body.scrollWidth+'/'+window.innerWidth;
 `,
    load,
  })
add(
  0,
  '01 初始管理员',
  `expect($('#loginName'),'首次初始化');await postTeam('/setup',{name:'本机管理员',password:pw});`,
  true
)
add(
  0,
  '02 管理成员',
  `await tap('team:panel'); await tap('team:admin:members');
for(const [name,role] of [['制作同事','maker'],['审核同事','reviewer']]){
 $('#memberName').value=name; $('#memberPassword').value=pw; $('#memberRole').value=role; await tap('team:add');
}
expect($('#floating').innerText.includes('审核同事'),'添加审核同事')`,
  true
)
add(
  0,
  '03 预算与模型',
  `await tap('team:admin:cloud'); $('#daily').value='18'; $('#perUser').value='5'; await tap('team:savePolicy'); expect($('#daily').value==='18'&&$('#providerKey').disabled,'预算保存')`
)
add(
  1,
  '04 登录',
  `expect($('#loginName'),'登录');await postTeam('/login',{name:'制作同事',password:pw})`,
  true
)
add(
  1,
  '05 导入商品',
  `expect(view.team.role==='maker','制作权限')
 const image=await (await fetch(view.source.url)).blob()
 const file=new File([image],'给同事的样品.png',{type:'image/png'})
 const uploaded=await postTeam('/upload',file,{'X-Name':encodeURIComponent(file.name),'Content-Type':file.type})
 view=await rpc('create',{file:uploaded})
 await mutation('change',{patch:{product:{name:'测试保湿乳',facts:'保湿、舒缓',category:'普通',effects:['保湿','舒缓'],registration:'测试编号',evidence:'测试资料'}}})
 goto('product');draw()
 expect(document.querySelector('.sourceStage img'),'商品原图')`,
  true
)
add(
  1,
  '06 新品保护',
  `await tap('team:privacy');expect(view.doc.unreleased,'保护开关');await tap('team:panel');await tap('team:assist');expect($('#opt-image').disabled,'新品不可上传');`
)
add(
  1,
  '07 模型演练',
  `await command('dismiss');await mutation('change',{patch:{unreleased:false}});draw();await tap('team:panel');await tap('team:assist');for(const k of ['compose','check','image','video'])$('#opt-'+k).value='1';`
)
add(
  1,
  '08 三版文案',
  `await tap('team:saveAssist');await tap('go:copy');await tap('compose');await idle();await tap('team:candidates');expect(document.querySelectorAll('.candidate').length===3,'三版候选稿');`
)
add(
  1,
  '08a 空景主图',
  `await command('dismiss');await tap('go:image');expect($('[data-cmd="genImage:assist"]').classList.contains('chosen'),'生图选项');await tap('run:image');await idle();expect(view.selected.foreground,'前景');`
)
add(
  1,
  '08b 分镜剪辑',
  `await tap('append');expect(ui.route==='cut','剪辑');await mutation('change',{patch:{shots:[{imageId:view.selected.id,seconds:2,caption:'演练样品'}],ratio:'1:1'}});draw()`
)
add(
  1,
  '08c 空景视频',
  `await tap('go:video');expect($('[data-cmd="videoMode:assist"]').classList.contains('chosen'),'视频选项');await tap('run:video');await idle();expect(view.video.cache.shots[0].packaging.final.frames===48,'逐帧检查');`
)
add(1, '08d 关联画布', `await tap('go:map');expect(ui.route==='map','画布')`)
add(
  1,
  '08e 切回本机',
  `await tap('go:video');await tap('videoMode:local');expect(!view.doc.assist.video,'本机视频');await tap('go:image');await tap('genImage:local');expect(!view.doc.assist.image,'本机图');await tap('run:image');await idle();await mutation('change',{patch:{shots:[]}});draw()`
)
add(
  1,
  '09 提交审核',
  `await mutation('change',{patch:{draft:'药妆保湿乳'}});goto('check');draw();await tap('run:check');await idle();await tap('team:submitReview');expect(view.team.ticket.status==='pending','提交审核');`
)
add(2, '10 审核登录', `await postTeam('/login',{name:'审核同事',password:pw})`, true)
add(2, '11 审核列表', `expect($('.inbox'),'收件箱')`, true)
add(
  2,
  '12 他人审核',
  `await tap(document.querySelector('[data-cmd^="team:inspect"]').dataset.cmd);expect(view.team.foreign,'他人审核');expect($('[data-cmd^="review:word:"]'),'用词确认');`
)
add(
  2,
  '13 独立确认',
  `await tap($('[data-cmd^="review:word:"]').dataset.cmd);$('#wordReason').value='仅在隔离数据中验证';await tap($('[data-cmd^="review:saveWord:"]').dataset.cmd);expect(!view.wordReview.pending,'用词记录');await tap('team:verdict')`
)
add(
  2,
  '14 独立放行',
  `$('#opinion').value='仅作内部演练';await rpc('approve',{id:view.id,rev:view.rev,note:$('#opinion').value});closeDialog();view=await rpc('get',{id:view.id});draw();expect(view.team.ticket.status==='approved','放行')`
)
add(
  1,
  '15 下载作品包',
  `await tap('team:refresh');await tap('go:out');await tap('run:export');await idle();const zip=await fetch(view.pack.path);expect(zip.ok&&(await zip.arrayBuffer()).byteLength>300,'作品包');expect(document.body.innerText.includes('下载 ZIP'),'下载入口')`
)
add(
  0,
  '16 操作记录',
  `await tap('team:admin:audit');expect($('#floating').innerText.includes('approve'),'放行留痕');`
)
try {
  const file = join(root, 'ops.json'),
    bin = join(root, 'QA')
  await writeFile(file, JSON.stringify(ops))
  execFileSync('xcrun', [
    'swiftc',
    '-parse-as-library',
    '-swift-version',
    '5',
    join(import.meta.dirname, 'TeamWindow.swift'),
    '-o',
    bin,
  ])
  const child = spawn(bin, [team.origin, file, proof], { stdio: 'inherit', timeout: 160000 })
  const [code] = await once(child, 'exit')
  assert.equal(code, 0)
} finally {
  await team.close()
  await rm(root, { recursive: true, force: true })
}
