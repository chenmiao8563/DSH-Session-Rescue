// @author 智能平台部/陈淼
// @date 2026/12/18 10:25
// 渲染右侧会话面板中的急救分区；修复仍完全由宿主命令执行。
window.__ModuleLoader__.load({
  id:'@chenmiao8563/dsh-session-rescue',
  factory(require){
    const {createElement:h,useState}=require('react')
    const control={border:'1px solid var(--dsw-alias-border-l2, #84958d70)',borderRadius:7,padding:'7px 9px',background:'transparent',color:'inherit',font:'inherit',width:'100%',boxSizing:'border-box'}
    const button={...control,width:'auto',cursor:'pointer'}
    const muted={fontSize:12,color:'var(--dsw-alias-label-secondary,inherit)'}
    const okColor='var(--dsw-alias-state-success-primary, #329880)'
    const errorColor='var(--dsw-alias-state-error-primary, #d46546)'
    const pre={whiteSpace:'pre-wrap',overflowWrap:'anywhere',lineHeight:1.6,margin:'4px 0',maxHeight:200,overflowY:'auto',fontSize:12}
    const summaryRow={display:'grid',gridTemplateColumns:'auto minmax(0,1fr)',gap:'4px 8px',fontSize:12,lineHeight:1.5}
    const initial=()=>({phase:'idle',text:'',diagnosis:'',canRepair:false,note:''})
    /** 聊天流不展示 /rescue 指令报告，完整交互只在右侧会话面板中呈现。 */
    const HiddenCommandCard=()=>null
    /** 从诊断文本读取固定分类、路由和摘要字段。 */
    function diagnosisSummary(text){
      const tokens=text.match(/当前约\s+(\d+)\s+tokens/)?.[1]
      const tools=text.match(/工具约\s+(\d+)/)?.[1]
      const messages=text.match(/可见消息\s+(\d+)/)?.[1]
      const failure=text.match(/^最近故障\s+(.+)$/m)?.[1]?.trim()??''
      const dialog=text.match(/对话\s+([\w.-]+\/[\w./:-]+)/)?.[1]??''
      const summaryRoute=text.match(/默认摘要推断\s+([\w.-]+\/[\w./:-]+)/)?.[1]??''
      const lastSummary=text.match(/^最近摘要记录\s+(.+)$/m)?.[1]?.trim()??''
      return {tokens,tools,messages,failure,dialog,summaryRoute,lastSummary}
    }
    function diagnosisOf(text){
      const summary=diagnosisSummary(text)
      return {capacity:['上下文超限','切换模型时压缩失败'].includes(summary.failure),route:summary.summaryRoute,summary}
    }
    /** 远端结果只暴露固定错误文案或宿主命令文本，不展示原始异常。 */
    async function invoke(run,sessionId,line){
      try{
        const raw=await run(sessionId,line)
        if(!raw||raw.ok!==true) return {kind:'error',text:'调用宿主失败，请稍后重试'}
        const result=raw.value?.result
        if(!result) return {kind:'error',text:'宿主未返回有效结果'}
        return {kind:result.kind==='success'?'success':'error',text:typeof result.text==='string'?result.text:''}
      }catch{return {kind:'error',text:'调用宿主失败，请稍后重试'}}
    }
    function phaseLabel(phase){
      return {idle:'未诊断',diagnosing:'诊断中',diagnosis:'诊断完成',running:'修复中',done:'已完成',failed:'操作受阻'}[phase]??''
    }
    function RescueSection({sessionId,run,store}){
      const [state,setReact]=useState(()=>{
        if(!store.has(sessionId)) store.set(sessionId,initial())
        return store.get(sessionId)
      })
      /** 状态写入插件按 sessionId 管理的表，再驱动当前组件重绘。 */
      function set(updater){
        const current=store.get(sessionId)??initial()
        const next=typeof updater==='function'?updater(current):updater
        store.set(sessionId,next)
        setReact(next)
      }
      async function diagnose(){
        set(prev=>({...prev,phase:'diagnosing',text:'',diagnosis:'',canRepair:false,note:''}))
        const result=await invoke(run,sessionId,'/rescue ui')
        if(result.kind==='success'){
          const info=diagnosisOf(result.text)
          set(prev=>({...prev,phase:'diagnosis',text:result.text,diagnosis:result.text,canRepair:info.capacity,note:''}))
        }else set(prev=>({...prev,phase:'failed',text:result.text,diagnosis:'',canRepair:false,note:''}))
      }
      /** 一次点击完成自动预检、备份和原地压缩，不再要求用户填写参数或二次确认。 */
      async function repairNow(){
        if(state.phase==='running'||state.phase==='diagnosing') return
        set(prev=>({...prev,phase:'running',text:'',note:''}))
        const result=await invoke(run,sessionId,'/rescue ui auto')
        if(result.kind==='success') set(prev=>({...prev,phase:'done',text:result.text,note:''}))
        else set(prev=>({...prev,phase:'failed',text:result.text,note:''}))
      }
      const summary=diagnosisSummary(state.diagnosis||state.text||'')
      const hasSummary=summary.tokens!==undefined||summary.failure||summary.dialog||summary.summaryRoute||summary.lastSummary
      const statusColor=state.phase==='failed'?errorColor:okColor
      const children=[]
      children.push(h('div',{key:'status',style:{display:'flex',alignItems:'center',gap:8,flexWrap:'wrap'}},
        h('span',{style:{fontSize:12,fontWeight:600,color:statusColor}},phaseLabel(state.phase)),
        state.phase==='diagnosing'&&h('span',{style:muted},'正在检查会话…'),
        state.phase==='running'&&h('span',{style:muted},'正在备份并修复，请稍候…')))
      if(state.phase==='idle'){
        children.push(h('div',{key:'hint',style:{fontSize:13}},'诊断当前会话，检查长上下文故障'))
        children.push(h('button',{key:'diagnose',type:'button',style:{...button,width:'100%'},onClick:diagnose},'诊断'))
      }
      if(state.phase==='diagnosis'){
        if(hasSummary){
          const row=(key,label,value)=>[h('span',{key:key+'l',style:muted},label),h('span',{key:key+'v',style:{overflowWrap:'anywhere'}},value)]
          children.push(h('div',{key:'summary',style:summaryRow},
            summary.tokens!==undefined&&row('tokens','当前约',summary.tokens+' tokens'),
            summary.dialog&&row('dialog','对话路由',summary.dialog),
            summary.summaryRoute&&row('route','摘要路由',summary.summaryRoute),
            summary.failure&&row('failure','最近故障',summary.failure)))
          children.push(h('details',{key:'raw',style:{fontSize:12}},
            h('summary',{style:{cursor:'pointer'}},'查看完整诊断'),
            h('div',{style:pre},state.diagnosis||state.text)))
        }else{
          children.push(h('div',{key:'raw',style:pre},state.diagnosis||state.text))
        }
        if(state.canRepair){
          children.push(h('button',{key:'repair',type:'button',style:{...button,width:'100%'},onClick:repairNow},'立即修复'))
          children.push(h('small',{key:'repairhint',style:muted},'自动使用当前模型窗口，备份后原地压缩。'))
        }else if(summary.failure){
          children.push(h('div',{key:'nocap',style:muted},'当前不是容量类故障，不提供修复入口。'))
        }
      }
      if(state.phase==='done'||state.phase==='failed'){
        children.push(h('div',{key:'result',style:{...pre,color:state.phase==='failed'?errorColor:'inherit'}},state.text))
        children.push(h('div',{key:'retry',style:{display:'flex',gap:8}},
          h('button',{type:'button',style:{...button,flex:'1 1 100px'},onClick:diagnose},'重新诊断')))
      }
      if(state.note) children.push(h('div',{key:'note',style:{...muted,overflowWrap:'anywhere'},role:'status'},state.note))
      return h('div',{style:{display:'flex',flexDirection:'column',gap:10,minWidth:0}}, ...children)
    }
    return {inject:['slots','remote','remote.commands'],apply(ctx){
      ctx.slots.inject('conversation.chat.commandview',()=>ctx.slots.register(
        {name:'conversation.chat.commandview',key:'rescue'},HiddenCommandCard))
      const run=(sessionId,line)=>ctx.remote.commands.execute(sessionId,line,[])
      const store=new Map()
      function RescueSectionEntry({sessionId}){
        return h(RescueSection,{key:sessionId,sessionId,run,store})
      }
      ctx.slots.inject('conversation.session.panel.section',()=>ctx.slots.register(
        {name:'conversation.session.panel.section',id:'session-rescue',order:20,label:'会话急救'},RescueSectionEntry))
    }}
  }
})
