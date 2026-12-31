// Presentation-independent workbench actions. A new shell can replace every
// page template and bind to these same action IDs and availability conditions.
const steps = [
 ['product','商品素材','Package'],['image','AI 生图','Image'],['video','AI 视频','Video'],['copy','AI 文案','PenLine'],
 ['map','关联画布','Flow'],['cut','分镜剪辑','Clapperboard'],
 ['check','合规辅助检查','ShieldCheck'],['out','作品管理','FolderOpen']
]
const activeJob = (j) => ['running', 'queued'].includes(j.status)
const jobStatus = {
  done: '完成',
  queued: '等候中',
  running: '进行中',
  failed: '失败',
  cancelled: '已取消',
  interrupted: '已中断',
}
