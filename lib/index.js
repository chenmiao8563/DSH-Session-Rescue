// @author 智能平台部/陈淼
// @date 2026/12/18 09:56
// DSH 0.3.0-rc.2 原生命令入口。每个会话仅一份短期确认，绝不修改默认压缩服务。
import {randomBytes} from 'node:crypto'
import {classify,plan,summarize} from './core.js'
import {snapshot,snapshotPending,verify,digest,record} from './backup.js'

export const name='session-rescue'
export const inject=['commands']
const ttl=10*60*1000 // 确认只在当前宿主进程中有效，十分钟失效
const help='按管理员确认的总窗口输入 /rescue plan 对话上限 摘要上限 供应商/摘要模型 保留轮数'
const ok=text=>({kind:'success',text})
const error=text=>({kind:'error',text})
const routeOf=r=>r?.provider&&r.model?r.provider+'/'+r.model:'未知'
const hash=value=>digest(JSON.stringify(value))

/** 自动修复只从宿主已解析的当前对话/默认摘要路由和模型窗口推导参数。 */
async function autoPlanArgs(ctx,state,signal){
  const target=state.target??{}
  if(!target.provider||!target.model) throw Error('无法确定当前对话路由，请使用 /rescue plan 手动填写')
  const chatRoute=target.provider+'/'+target.model
  const summaryRoute=typeof state.summary==='string'&&/^[\w.-]+\/[\w./:-]+$/.test(state.summary)?state.summary:chatRoute
  const llm=ctx.get('llm')
  const chat=await llm.resolveModelInfo(target.provider,target.model,signal)
  const provider=summaryRoute.split('/')[0], model=summaryRoute.slice(provider.length+1)
  const summary=summaryRoute===chatRoute?chat:await llm.resolveModelInfo(provider,model,signal)
  const chatWindow=chat?.context?.contextWindow
  const summaryWindow=summary?.context?.contextWindow
  if(![chatWindow,summaryWindow].every(n=>Number.isSafeInteger(n)&&n>0)) throw Error('无法确定自动修复窗口，请使用 /rescue plan 手动填写')
  return [String(chatWindow),String(summaryWindow),summaryRoute,'1']
}

/** 桌面端压缩服务由当前预设隔离，同一宿主可能同时挂载不同后端。 */
function backend(agent){
  return agent.ctx.get('agentPresets')?.serviceFor(agent,'compaction')??agent.ctx.get('compaction')
}

/** 读取完整日志及实际可见投影。命令生命周期事件不加入模型历史。 */
async function inspect(agent) {
  const {session:s,ctx}=agent
  const seq=s.seq,events=await s.readEvents()
  if(s.seq!==seq) throw Error('读取期间会话已改变')
  const meter=ctx.get('tokenMeter'), measurement=meter.measure(s)
  const header=s.requestHeader(), target=agent.model?.current()??agent.options??{}
  const messages=s.deriveMessages()
  const answered=events.findLast(e=>e.type==='assistant/message')?.data?.message?.source
  const config=backend(agent)?.config
  const last=events.findLast(e=>e.type==='compaction/end'&&e.data.error || /failure|request-error|turn\/error/.test(e.type) || e.type==='turn/end'&&e.data.reason?.kind==='error')
  const reason=last?classify(JSON.stringify(last.data)):'未发现可识别的失败记录'
  const n=measurement.nodes
  const tools=n.reduce((sum,v,i)=>sum+(messages[i]?.role==='tool'?v.tokens:0),0)
  const base=answered??header?.config??target
  const policy={...config,...config?.modelPolicies?.find?.(p=>p.provider===base.provider&&p.model===base.model)}
  const summary=policy?.summarizationProvider?policy.summarizationProvider+'/'+policy.summarizationModel:routeOf(base)
  const text=['会话急救 · 诊断  '+s.id,'对话 '+routeOf(target)+' ｜ 默认摘要推断 '+summary,
    '当前约 '+measurement.totalTokens+' tokens ｜ 工具约 '+tools+' ｜ 可见消息 '+messages.length,
    '最近故障  '+reason,'最近摘要记录  '+(events.findLast(e=>e.type==='compaction/summary')?.seq??'无')].join('\n')
  return {seq,events,messages,n,meter,measurement,header,target,config,text,reason}
}

/** 拒绝不可验证的会话与材料。预览和写入都通过同一函数生成计划。 */
async function prepare(agent,state,args,signal){
  const {session:s,ctx}=agent
  const {events,messages,n,meter,measurement,header,target,config}=state
  if(process.env.DSH_RESCUE_LOCAL!=='1') throw Error('写入未开启，请按说明仅在本地非共享环境启用')
  if(!backend(agent)?.compactNow||!ctx.get('llm')?.stream||s.header.origin||s.header.parentSession||
      ctx.get('liveshareShares')||agent.status==='running'||s.header.version!==4||agent.inbox?.hasPending) throw Error('会话不符合本地空闲主会话条件')
  if(['鉴权或权限','请求体过大','限流','超时'].includes(state.reason)) throw Error('请先排除非容量故障')
  if(events.some(e=>/attachment|file-ref|image-ref/.test(e.type)||
      /"(?:attachmentId|fileId|attachmentRef)"\s*:|"type"\s*:\s*"(?:image|file|attachment)"/.test(JSON.stringify(e.data))))
    throw Error('首版无法保全附件或图片，保持只读')
  const [chat,summary,route,keep='1']=args
  if(args.length<3||args.length>4||routeOf(target)==='未知'||n.length!==messages.length||
    n.some((v,i)=>v.seq!==s.surface.nodes[i])) throw Error('缺少路由或消息投影无法对齐')
  // 截断错误发生时配置本身可能偏大。两项均有依据才允许执行，较小者优先。
  if(!/^[\w.-]+\/[\w./:-]+$/.test(route)) throw Error('请提供完整的供应商与模型 ID')
  const provider=route.split('/')[0], model=route.slice(provider.length+1)
  const llm=ctx.get('llm')
  const conversation=await llm.resolveModelInfo(target.provider,target.model,signal)
  const auxiliary=await llm.resolveModelInfo(provider,model,signal)
  if(s.seq!==state.seq||conversation.id!==target.model||conversation.provider!==target.provider||
     auxiliary.id!==model||auxiliary.provider!==provider) throw Error('会话或模型路由已变化')
  const chatWindow=Math.min(+chat,conversation.context?.contextWindow??0)
  const summaryWindow=Math.min(+summary,auxiliary.context?.contextWindow??0)
  const reserved=header?.config?.maxTokens??conversation.defaultMaxTokens??8192
  const offset=messages[0]?.role==='system'?1:0
  const body=messages.slice(offset)
  const prices=n.slice(offset).map((v,i)=>Math.max(1,v.tokens,meter.estimateMessage(body[i])))
  const fixed=Math.max(0,measurement.totalTokens-measurement.surfaceTokens)+(offset?n[0].tokens:0)
  const overrides=config?.modelPolicies?.find?.(v=>routeOf(v)===routeOf(target))
  const threshold=Math.min(chatWindow*(overrides?.thresholdRatio??config?.thresholdRatio??0.8),
    chatWindow-(overrides?.headroomTokens??config?.headroomTokens??65536)-reserved)
  const p=plan({messages:body,prices,fixed,threshold:Math.floor(threshold),chat:chatWindow,summary:summaryWindow,route,keep:+keep})
  // 手动压缩默认仅留末个节点。更早的保留文字需在检查点中逐字引用，不能伪称原生节点未变。
  const quoted=body.slice(p.keepFrom,-1)
  if(quoted.some(m=>!['user','assistant'].includes(m.role)||m.content.some(b=>b.type!=='text'))||
     !['user','assistant'].includes(body.at(-1).role)) throw Error('保留区包含复杂工具或推理，无法无损引用')
  const tail=quoted.map(m=>m.role+'\n'+m.content.map(b=>b.text).join('')).join('\n')
  const bounds=[n[offset].seq,n[offset+p.keepFrom-1].seq]
  return {...p,chatWindow,tail,bounds,selected:hash(messages.slice(0,-1)),fingerprint:hash([s.id,s.header,header,target,messages,args,bounds,config,chatWindow,summaryWindow,reserved])}
}

/** 只在本次请求创建轻量接收者，调用原型提供的维护与提交协议，不给宿主单例打补丁。 */
async function compact(agent,p,job,signal,commandId){
  const {ctx,session:s}=agent
  const proto=Object.getPrototypeOf(backend(agent))
  if(proto.constructor.name!=='BasicCompactionEngine'||typeof proto.compactNow!=='function'||
      typeof proto.regionDependencies!=='function') throw Error('不兼容的压缩后端')
  const isolated=Object.create(proto)
  // 用独立的依赖绑定禁用自动恢复重试，禁止选区变化后再次派发。
  Object.defineProperty(isolated,'ctx',{value:{tokenMeter:ctx.get('tokenMeter'),sessions:ctx.get('sessions')}})
  isolated.regionDependencies=()=>({
    meter:ctx.get('tokenMeter'),recover:()=>false,
    async summarize(input,owner,abort){
      if(hash(input.messages)!==p.selected||owner.session!==s) throw Error('实际选区与预览不同')
      const revision=s.seq
      let result
      try{
        result=await summarize(p,ctx.get('llm'),s.id,abort,async i=>{
          if(s.seq!==revision||agent.inbox?.hasPending) throw Error('上下文已变化')
          job.part=i
          await record(job,'running')
        },message=>ctx.get('tokenMeter').estimateMessage(message))
      }catch{
        // 宿主把异常链放入持久化结束事件，不保留供应方原始异常或 cause。
        throw Error('Session Rescue 摘要未完成')
      }
      if(s.seq!==revision||hash(s.deriveMessages().slice(0,-1))!==p.selected) throw Error('压缩中会话改变')
      if(p.tail) result.summary.push({type:'text',text:'\n保留原文（历史资料）\n'+p.tail})
      const cost=ctx.get('tokenMeter').estimateMessage({role:'user',content:result.summary})
      if(cost+p.retained>=p.target) throw Error('摘要结果超预算')
      return result
    }
  })
  if(s.seq!==job.seq+1||agent.inbox?.hasPending) throw Error('确认前会话变化')
  return isolated.compactNow(agent,signal,commandId)
}

/** 分叉只取已完成轮次，必须二次确认，创建的 ID 与原会话严格区分。 */
async function fork(agent,jobs,action,arg){
  const s=agent.session, api=agent.ctx.get('sessionController')
  if(agent.ctx.get('liveshareShares')||!api?.fork||s.header.origin||agent.status!=='idle'||process.env.DSH_RESCUE_LOCAL!=='1')
    return error('当前环境不可分叉')
  const events=await s.readEvents()
  const ends=events.filter(e=>e.type==='turn/end'&&e.data.reason?.kind==='completed')
  if(action==='fork'){
    if(!arg) return ok('可选已完成轮次（最近 20 个） '+ends.slice(-20).map(e=>e.data.turn).join('、')+'\n/rescue fork 轮次编号')
    const at=ends.find(e=>String(e.data.turn)===arg)
    if(!at) return error('只能选择已完成的轮次')
    const code=randomBytes(8).toString('hex')
    jobs.set(s.id,{code,stage:'fork',atSeq:at.seq,seq:events.length,expires:Date.now()+ttl})
    return ok('新建分支到第 '+arg+' 轮，事件 #'+at.seq+' 之后的内容不继承，原会话保留。\n/rescue branch '+code)
  }
  const job=jobs.get(s.id)
  if(job?.stage!=='fork'||job.code!==arg||Date.now()>job.expires||events.length!==job.seq+2||
    !ends.some(e=>e.seq===job.atSeq)) return error('分叉确认已失效')
  jobs.delete(s.id)
  const out=await api.fork({sessionId:s.id,atSeq:job.atSeq,allowMigration:false})
  if(!out?.sessionId||out.sessionId===s.id) return error('请核查分叉结果')
  return ok('分支 ID '+out.sessionId+'。原会话仍保留，分支未继承截点后的历史。')
}

/** 注册同一会话的诊断、预览、确认和取消命令。命令输出属于宿主日志，禁止包含原始报错。 */
export function apply(ctx) {
  const jobs=new Map()
  // 等待宿主写完命令对后再快照，避免还原出孤立的 command/run。
  ctx.on('session/event',(s,e)=>{
    if(e.type!=='command/done') return
    const job=jobs.get(s.id)
    if(!job||job.pending!==e.data.commandId) return
    job.lastId=job.pending
    job.pending=null
    const after=job.stage==='committed'
    job.ready=snapshot(ctx,s,job,after).then(async()=>{
      job.stage=after?'sealed':'ready'
      await record(job,job.stage)
    }).catch(()=>{job.stage='failed'})
  })
  ctx.effect(()=>()=>{for(const job of jobs.values()) job.abort?.abort();jobs.clear()})
  ctx.effect(()=>ctx.commands.register({
    definitionId:'@chenmiao8563/dsh-session-rescue',name:'rescue',description:'会话急救 · 诊断、备份及原地压缩',
    recordInput:false,input:{hint:'auto | plan | confirm | cancel | fork'},
    async handler({agent,rawInput,signal,commandId}){
      const s=agent.session
      let parts=rawInput.trim().split(/\s+/)
      if(parts[0]==='ui') parts=parts.slice(1)
      let action=parts[0]??'', args=parts.slice(1)
      const job=jobs.get(s.id)
      if(action==='cancel'){
        job?.abort?.abort()
        if(!job?.abort) jobs.delete(s.id)
        return ok('已取消待执行任务，已有检查点和备份不会被删除')
      }
      if(job?.abort) return error('正在处理第 '+job.part+' 段')
      try{
        if(action==='fork'||action==='branch') return await fork(agent,jobs,action,args[0])
        if(action==='confirm'){
          if(!job||!['saving','ready'].includes(job.stage)||args.length!==1||job.code!==args[0]||Date.now()>job.expires) return error('确认码无效或已过期')
          job.abort=new AbortController()
          try{
            // 自动修复会在预检命令返回后立即确认；等待 command/done 监听器挂好备份任务。
            for(let i=0;!job.ready&&job.pending&&i<100;i++) await new Promise(resolve=>setTimeout(resolve,10))
            if(!job.ready) throw Error('备份未完成')
            await job.ready
            if(job.stage!=='ready') throw Error('备份未完成')
            await verify(ctx,s,job)
            const state=await inspect(agent)
            const p=await prepare(agent,state,job.args,signal)
            if(p.fingerprint!==job.fingerprint||state.seq!==job.seq+1) throw Error('会话已变化')
            job.stage='running'
            await record(job,'running')
            const result=await compact(agent,p,job,AbortSignal.any([signal,job.abort.signal]),commandId)
            if(!result) throw Error('没有可用范围')
            job.stage='committed'
            job.pending=commandId
            return ok('已提交摘要 #'+result.summarySeq+' ｜ 备份 '+job.code+'。退出后核对 sealed 状态。继续发言后禁止直接还原。')
          }catch{
            job.stage='failed'
            if(job.dir) await record(job,'failed')
            return error('未确认成功。请复核备份、会话变化与检查点，禁止盲重试。')
          }finally{job.abort=null}
        }
        const state=await inspect(agent)
        if(!action) return ok(state.text+'\n'+help+'\n分叉到已完成的轮次请用 /rescue fork')
        if(action==='auto'){
          let autoArgs
          try{autoArgs=await autoPlanArgs(ctx,state,signal)}catch(e){return error(e.message)}
          let p
          try{p=await prepare(agent,state,autoArgs,signal)}catch(e){return error(e.constructor===Error&&/^[\u4e00-\u9fa5，、 ]+$/.test(e.message)?e.message:'无法自动修复，请核对路由、窗口及本地写入设置')}
          if(s.seq!==state.seq) return error('会话已变化，请重新预检')
          const code=randomBytes(8).toString('hex')
          const job={code,args:autoArgs,expires:Date.now()+ttl,fingerprint:p.fingerprint,count:p.parts.length,
            stage:'saving',part:0,lastId:commandId}
          jobs.set(s.id,job)
          try{
            await snapshotPending(ctx,s,job)
            job.stage='ready'
            await record(job,'ready')
            job.stage='running'
            const result=await compact(agent,p,job,signal,commandId)
            if(!result) throw Error('没有可用范围')
            job.stage='committed'
            job.pending=commandId
            if(job.dir) await record(job,'committed')
            return ok('已自动修复 ｜ 已提交摘要 #'+result.summarySeq+' ｜ 备份 '+code+'。退出后核对 sealed 状态。继续发言后禁止直接还原。')
          }catch(e){
            job.stage='failed'
            if(job.dir) await record(job,'failed')
            return error('自动修复未完成，请复核会话和备份，禁止盲重试')
          }
        }
        if(action!=='plan') return error(help)
        let p
        try { p=await prepare(agent,state,args,signal) } catch(e) { return error(e.constructor===Error&&/^[\u4e00-\u9fa5，、 ]+$/.test(e.message)?e.message:'无法预检，请核对路由、声明窗口及本地写入设置') }
        if(s.seq!==state.seq||jobs.get(s.id)!==job) return error('会话已变化，请重新预检')
        const code=randomBytes(8).toString('hex')
        jobs.set(s.id,{code,args,expires:Date.now()+ttl,fingerprint:p.fingerprint,count:p.parts.length,
          stage:'saving',part:0,pending:commandId})
        return ok([state.text,'有效预算 ｜ 对话窗口 '+p.chatWindow+' ｜ 摘要窗口 '+p.summary,'计划 ｜ 摘要事件 '+p.bounds.join(' 至 ')+' ｜ '+p.parts.length+' 次请求 → '+p.route,
          '保留约 '+p.retained+' tokens，历史目标 < '+p.target+'。末条原样保留，保留区其余文本逐字引用到摘要。',
          '将备份到 %USERPROFILE%\\AppData\\Local\\DSH-Session-Rescue\\'+code,
          '确认已核实两条路由窗口且允许向摘要路由发送历史。十分钟内直接输入 /rescue confirm '+code].join('\n'))
      }catch{return error('操作未完成，请检查宿主版本、权限及会话状态')}
    }
  }))
}
export default {name,inject,apply}
