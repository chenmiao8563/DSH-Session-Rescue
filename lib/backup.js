// @author 智能平台部/陈淼
// @date 2026/12/18 09:55
// Windows 用户私有目录内的独立快照。不编辑会话，写入与恢复分别由宿主和离线工具负责。
import {createHash} from 'node:crypto'
import {join,dirname,basename,resolve} from 'node:path'
import {mkdir,readFile,writeFile,open,realpath,stat} from 'node:fs/promises'

/** 在原文件与副本上使用同一个字节级摘要，兼容 JSONL 和 zstd。 */
export const digest=bytes=>createHash('sha256').update(bytes).digest('hex')

/** 只接受已落盘且有独立目录的本地 v4 主会话。 */
async function source(ctx,s) {
  const info=await ctx.get('sessionPersistence').stat(s.id)
  const path=info?.location?.path
  if (process.platform!=='win32'||!process.env.USERPROFILE||
      s.header.version!==4||s.header.isSeeded||s.header.parentSession||
      !/^[a-zA-Z0-9_-]+$/.test(s.id)||info?.location?.kind!=='jsonl'||
      info.formatStatus!=='current'||info.header.id!==s.id||
      !path||!/^session\.v4\.jsonl(\.zstd)?$/.test(basename(path))||
      basename(dirname(path))!==s.id||basename(dirname(dirname(dirname(path))))!=='sessions'||
      !/^[A-Za-z]:/.test(path)||(await realpath(path)).toLowerCase()!==resolve(path).toLowerCase()||
      (await stat(path)).nlink!==1) throw Error('仅支持本地独立 v4 JSONL 主会话')
  return path
}

/** 用独占创建和落盘同步保存原始字节，磁盘已满时禁止进入待确认状态。 */
async function save(path,bytes){
  const handle=await open(path,'wx',0o600)
  try { await handle.writeFile(bytes); await handle.sync() }
  finally { await handle.close() }
  if (digest(await readFile(path))!==digest(bytes)) throw Error('备份回读失败')
}

/** 只允许一次已确认的宿主事务，任何插入事件都禁止生成离线还原凭据。 */
export function validateSuffix(events,id){
  const types=['command/run','compaction/start','compaction/summary','user/message','compaction/end','command/done']
  const [run,start,summary,replacement,end,done]=events
  if(events.length!==types.length||events.some((e,i)=>e.type!==types[i])||
    run.data.name!=='rescue'||run.data.commandId!==id||done.data.commandId!==id||done.data.kind!=='success'||
    !start.data.compactionId||[start,summary,end].some(e=>e.data.sourceCommandId!==id||
      e.data.compactionId!==start.data.compactionId)||end.data.error||
    replacement.surfaceOp?.op!=='replace'||!replacement.sourceEventSeqs?.includes(summary.seq))
    throw Error('存在其他事件，禁止直接还原')
}

/** command/done 发布后执行。任何额外事件均导致快照失效。 */
export async function snapshot(ctx,s,job,after=false) {
  const seq=s.seq
  // session/event 的其他监听器本轮仍可能在排队写入，等同步发布结束后建立刷新屏障。
  await new Promise(resolve=>setImmediate(resolve))
  if(!await ctx.get('sessions').flush(s)) throw Error('无法刷新存储')
  const path=await source(ctx,s)
  // 用宿主只读解码器验证压缩帧及最后一个命令，拒绝半写日志。
  const reader=await ctx.get('sessionPersistence').open(s.id,'read')
  try{
    const stored=await reader.read(0)
    const last=stored.events.at(-1)
    if(after) validateSuffix(stored.events.slice(job.seq),job.lastId)
    if(stored.events.length!==seq||last?.type!=='command/done'||last.data.commandId!==job.lastId)
      throw Error('备份无法与当前事件对齐')
  } finally {await reader.close()}
  const bytes=await readFile(path)
  const hash=digest(bytes)
  if(seq!==s.seq) throw Error('会话已有变化')
  if(after) {
    if(path!==job.path || !bytes.subarray(0,job.size).equals(await readFile(join(job.dir,'before.bin'))))
      throw Error('历史与备份不一致')
    await save(join(job.dir,'after.sha256'),hash)
    return
  }
  const base=join(process.env.USERPROFILE,'AppData','Local','DSH-Session-Rescue')
  await mkdir(base,{recursive:true,mode:0o700})
  if((await realpath(base)).toLowerCase()!==resolve(base).toLowerCase()) throw Error('备份位置不可用')
  const dir=join(base,job.code)
  await mkdir(dir,{mode:0o700})
  await save(join(dir,'before.bin'),bytes)
  await save(join(dir,'manifest.json'),JSON.stringify({id:s.id,path,hash,seq,version:4}))
  Object.assign(job,{path,hash,dir,seq,size:bytes.length})
}

/** 自动修复在命令处理中用当前落盘日志建立备份；此时日志末尾是启动命令的 command/run。 */
export async function snapshotPending(ctx,s,job) {
  const seq=s.seq
  if(!await ctx.get('sessions').flush(s)) throw Error('无法刷新存储')
  if(s.seq!==seq) throw Error('备份时会话已改变')
  const path=await source(ctx,s)
  const reader=await ctx.get('sessionPersistence').open(s.id,'read')
  try {
    const stored=await reader.read(0)
    const last=stored.events.at(-1)
    if(stored.events.length!==seq||last?.type!=='command/run'||last.data.commandId!==job.lastId)
      throw Error('备份无法与当前命令对齐')
  } finally { await reader.close() }
  const bytes=await readFile(path)
  const hash=digest(bytes)
  const base=join(process.env.USERPROFILE,'AppData','Local','DSH-Session-Rescue')
  await mkdir(base,{recursive:true,mode:0o700})
  if((await realpath(base)).toLowerCase()!==resolve(base).toLowerCase()) throw Error('备份位置不可用')
  const dir=join(base,job.code)
  await mkdir(dir,{mode:0o700})
  await save(join(dir,'before.bin'),bytes)
  await save(join(dir,'manifest.json'),JSON.stringify({id:s.id,path,hash,seq,version:4}))
  Object.assign(job,{path,hash,dir,seq:seq-1,size:bytes.length})
}

/** 确认命令应是备份之后的唯一新增事件，源文件必须仍完整包含原前缀。 */
export async function verify(ctx,s,job) {
  const meta=JSON.parse(await readFile(join(job.dir,'manifest.json'),'utf8'))
  if(meta.id!==s.id||meta.version!==4||meta.seq!==job.seq||meta.path!==job.path||meta.hash!==job.hash)
    throw Error('备份清单已改变')
  if(!job.dir || await source(ctx,s)!==job.path ||
    digest(await readFile(join(job.dir,'before.bin')))!==job.hash ||
    digest((await readFile(job.path)).subarray(0,job.size))!==job.hash)
    throw Error('快照校验失败')
}

/** 状态文件不记录请求或正文，恢复时只信任可核对的哈希。 */
export async function record(job,state) {
  await writeFile(join(job.dir,'state.json'),JSON.stringify({state,part:job.part??0,count:job.count}),{mode:0o600})
}
