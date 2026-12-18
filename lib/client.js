// @author 智能平台部/陈淼
// @date 2026/12/18 10:25
// 渲染 /rescue 指令卡片及会话输入框上方的急救入口；修复仍完全由宿主命令执行。
window.__ModuleLoader__.load({
  id:'@chenmiao8563/dsh-session-rescue',
  factory(require){
    const {createElement:h,useState}=require('react')
    const box={padding:'14px 16px',border:'1px solid var(--dsw-alias-border-l2, #80908755)',borderRadius:12,width:'100%',boxSizing:'border-box'}
    const line={display:'flex',alignItems:'center',gap:10,flexWrap:'wrap'}
    const control={border:'1px solid var(--dsw-alias-border-l2, #84958d70)',borderRadius:7,padding:'7px 9px',background:'transparent',color:'inherit',font:'inherit',width:'100%',boxSizing:'border-box'}
    const button={...control,width:'auto',cursor:'pointer'}
    const muted={fontSize:12,color:'var(--dsw-alias-label-secondary,inherit)'}
    const okColor='var(--dsw-alias-state-success-primary, #329880)'
    const errorColor='var(--dsw-alias-state-error-primary, #d46546)'
    const pre={whiteSpace:'pre-wrap',overflowWrap:'anywhere',lineHeight:1.8,margin:'10px 0',maxHeight:280,overflowY:'auto'}
    const routePattern=/^[\w.-]+\/[\w./:-]+$/
    const positive=/^[1-9]\d*$/
    const labels=['对话窗口','摘要窗口','供应商/摘要模型','保留轮数']
    const initial=()=>({open:false,phase:'idle',text:'',diagnosis:'',canRepair:false,params:['','','','1'],code:'',note:'',cancelBusy:false})
    /** 输入只用于构造本地命令，用户粘贴后才触发宿主预检。 */
    function Card({node}){
      const [values,set]=useState(['','','','1'])
      const [copied,note]=useState('')
      const text=node.outcome?.text??'正在检查会话，请勿重复提交…'
      const confirm=text.match(/\/rescue (?:confirm|branch) [a-f0-9]{16}/)?.[0]
      const preview=text.includes('会话急救 · 诊断')&&!confirm
      const valid=values.every((v,i)=>i===2?/^[\w.-]+\/[\w./:-]+$/.test(v):/^[1-9]\d*$/.test(v))
      const command=confirm??('/rescue plan '+values.join(' '))
      /** 剪贴板被禁用时展示可手动选择的命令。 */
      async function copy(){
        try{await navigator.clipboard.writeText(command);note('已复制，请在本会话粘贴并发送')}
        catch{note(command)}
      }
      return h('section',{style:box},
        h('header',{style:line},h('strong',null,'Session Rescue'),
          h('span',{style:{fontSize:12,color:node.outcome?.kind==='error'?errorColor:okColor}},
            !node.outcome?'执行中':node.outcome.kind==='error'?'操作受阻':confirm?'等待确认':preview?'诊断报告':'处理结果')),
        h('div',{style:{whiteSpace:'pre-wrap',overflowWrap:'anywhere',lineHeight:1.8,margin:'10px 0'}},text),
        preview&&h('div',{style:line},...['对话窗口','摘要窗口','供应商/摘要模型','保留轮数'].map((label,i)=>
          h('label',{key:label,style:{flex:i===2?'2 1 180px':'1 1 90px',fontSize:12}},label,
            h('input',{style:control,placeholder:i===2?'provider/model':'token',value:values[i],
              onChange:e=>{set(values.map((v,k)=>k===i?e.target.value.trim():v));note('')}})))),
        (preview||confirm)&&h('footer',{style:{...line,marginTop:12}},
          h('button',{style:button,disabled:!confirm&&!valid,onClick:copy},
            confirm?'复制确认命令':'复制预检命令'),
          h('small',{style:{overflowWrap:'anywhere'}},copied||'核实目标路由和总窗口后再继续')))
    }
    /** 从诊断文本读取固定分类和可确认的默认摘要路由。 */
    function diagnosisOf(text){
      const reason=text.match(/^最近故障\s+(.+)$/m)?.[1]?.trim()??''
      const route=text.match(/默认摘要推断\s+([\w.-]+\/[\w./:-]+)/)?.[1]??''
      return {capacity:['上下文超限','切换模型时压缩失败'].includes(reason),route}
    }
    /** 四个参数与宿主命令保持同一校验规则。 */
    function paramsValid(values){
      return Array.isArray(values)&&values.length===4&&
        values.every((value,index)=>index===2?routePattern.test(value):positive.test(value))
    }
    function previewOf(text){
      return text.match(/\/rescue confirm ([a-f0-9]{16})/)?.[1]??''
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
      return {diagnosing:'诊断中',diagnosis:'诊断完成',planning:'生成方案中',preview:'等待确认',running:'修复中',done:'已完成',failed:'操作受阻'}[phase]??''
    }
    function DockCard({sessionId,run}){
      const [state,set]=useState(initial)
      async function diagnose(){
        set(prev=>({...prev,open:true,phase:'diagnosing',note:'',cancelBusy:false}))
        const result=await invoke(run,sessionId,'/rescue')
        if(result.kind==='success'){
          const info=diagnosisOf(result.text)
          set(prev=>({...prev,open:true,phase:'diagnosis',text:result.text,diagnosis:result.text,
            canRepair:info.capacity,params:['','',info.route,'1'],code:'',note:''}))
        }else set(prev=>({...prev,open:true,phase:'failed',text:result.text,diagnosis:'',
          canRepair:false,code:'',note:'',cancelBusy:false}))
      }
      async function preview(){
        if(!paramsValid(state.params)) return
        const values=state.params
        set(prev=>({...prev,phase:'planning',note:''}))
        const result=await invoke(run,sessionId,'/rescue plan '+values.join(' '))
        if(result.kind==='success'){
          const code=previewOf(result.text)
          if(!code){
            set(prev=>({...prev,phase:'failed',text:'未取得确认码，请重新诊断',code:'',note:''}))
            return
          }
          set(prev=>({...prev,phase:'preview',text:result.text,code,note:''}))
        }else set(prev=>({...prev,phase:'diagnosis',text:prev.diagnosis||prev.text,note:result.text,code:''}))
      }
      async function confirm(){
        if(state.phase!=='preview'||!state.code) return
        const code=state.code
        set(prev=>({...prev,phase:'running',note:'',cancelBusy:false}))
        const result=await invoke(run,sessionId,'/rescue confirm '+code)
        if(result.kind==='success') set(prev=>({...prev,phase:'done',text:result.text,code:'',note:''}))
        else set(prev=>({...prev,phase:'failed',text:result.text,code:'',note:'',cancelBusy:false}))
      }
      async function cancelPreview(){
        set(prev=>({...prev,phase:'diagnosis',text:prev.diagnosis||prev.text,code:'',note:'正在请求取消…'}))
        const result=await invoke(run,sessionId,'/rescue cancel')
        set(prev=>({...prev,note:result.text}))
      }
      async function requestCancel(){
        if(state.phase!=='running'||state.cancelBusy) return
        set(prev=>({...prev,cancelBusy:true,note:'正在请求取消…'}))
        const result=await invoke(run,sessionId,'/rescue cancel')
        set(prev=>prev.phase==='running'?{...prev,cancelBusy:false,note:result.text}:{...prev,cancelBusy:false})
      }
      if(!state.open) return h('section',{style:box},
        h('header',{style:line},h('strong',null,'会话急救'),h('span',{style:muted},'长上下文故障诊断与修复')),
        h('div',{style:{display:'flex',alignItems:'center',justifyContent:'space-between',gap:12,marginTop:10,flexWrap:'wrap'}},
          h('span',{style:{fontSize:13}}, '诊断当前会话，检查长上下文故障'),
          h('button',{type:'button',style:button,disabled:state.phase==='diagnosing',onClick:diagnose},'诊断')))
      return h('section',{style:box},
        h('header',{style:line},h('strong',null,'会话急救'),
          h('span',{style:{fontSize:12,color:state.phase==='failed'?errorColor:okColor}},phaseLabel(state.phase))),
        state.phase==='diagnosing'
          ?h('div',{style:pre},'正在诊断当前会话，请稍候…')
          :state.text&&h('div',{style:pre},state.text),
        state.phase==='running'&&h('div',{style:{fontSize:12,margin:'6px 0'}},'正在修复，请稍候…'),
        state.phase==='diagnosis'&&state.canRepair&&h('div',{style:{marginTop:10}},
          h('div',{style:line},...labels.map((label,index)=>
            h('label',{key:label,style:{flex:index===2?'2 1 180px':'1 1 90px',fontSize:12}},label,
              h('input',{style:control,value:state.params[index],
                onChange:e=>{
                  const value=e.target.value.trim()
                  set(prev=>({...prev,params:prev.params.map((v,k)=>k===index?value:v),note:''}))
                }})))),
          h('button',{type:'button',style:{...button,marginTop:10},
            disabled:state.phase==='planning'||!paramsValid(state.params),onClick:preview},
            state.phase==='planning'?'生成中…':'生成修复预览')),
        state.phase==='preview'&&h('footer',{style:{...line,marginTop:12}},
          h('button',{type:'button',style:button,onClick:confirm},'确认修复'),
          h('button',{type:'button',style:button,onClick:cancelPreview},'取消'),
          h('small',{style:muted},'确认时将复核备份和会话版本；预检后不要插入其他消息。')),
        state.phase==='running'&&h('footer',{style:{...line,marginTop:12}},
          h('button',{type:'button',style:button,disabled:state.cancelBusy,onClick:requestCancel},
            state.cancelBusy?'取消请求中…':'请求取消')),
        state.phase==='failed'&&h('footer',{style:{...line,marginTop:12}},
          h('button',{type:'button',style:button,onClick:diagnose},'重新诊断')),
        state.note&&h('div',{style:{...muted,marginTop:8},role:'status'},state.note))
    }
    return {inject:['slots','remote','remote.commands'],apply(ctx){
      ctx.slots.inject('conversation.chat.commandview',()=>ctx.slots.register(
        {name:'conversation.chat.commandview',key:'rescue'},Card))
      const run=(sessionId,line)=>ctx.remote.commands.execute(sessionId,line,[])
      function DockCardEntry({sessionId}){
        return h(DockCard,{key:sessionId,sessionId,run})
      }
      ctx.slots.inject('conversation.input.dock',()=>ctx.slots.register(
        {name:'conversation.input.dock',id:'session-rescue',order:30},DockCardEntry))
    }}
  }
})
