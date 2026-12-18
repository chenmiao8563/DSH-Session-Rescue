// @author 智能平台部/陈淼
// @date 2026/12/18 10:25
// 仅渲染 /rescue 的 DSH 原生指令卡片。通过剪贴板交给用户确认，不自动发送指令。
window.__ModuleLoader__.load({
  id:'@chenmiao8563/dsh-session-rescue',
  factory(require){
    const {createElement:h,useState}=require('react')
    const box={padding:'14px 16px',border:'1px solid #80908755',borderRadius:12,width:'100%',boxSizing:'border-box'}
    const line={display:'flex',alignItems:'center',gap:10,flexWrap:'wrap'}
    const control={border:'1px solid #84958d70',borderRadius:7,padding:'7px 9px',background:'transparent',color:'inherit',font:'inherit',width:'100%',boxSizing:'border-box'}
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
          h('span',{style:{fontSize:12,color:node.outcome?.kind==='error'?'#d46546':'#329880'}},
            !node.outcome?'执行中':node.outcome.kind==='error'?'操作受阻':confirm?'等待确认':preview?'诊断报告':'处理结果')),
        h('div',{style:{whiteSpace:'pre-wrap',overflowWrap:'anywhere',lineHeight:1.8,margin:'10px 0'}},text),
        preview&&h('div',{style:line},...['对话窗口','摘要窗口','供应商/摘要模型','保留轮数'].map((label,i)=>
          h('label',{key:label,style:{flex:i===2?'2 1 180px':'1 1 90px',fontSize:12}},label,
            h('input',{style:control,placeholder:i===2?'provider/model':'token',value:values[i],
              onChange:e=>{set(values.map((v,k)=>k===i?e.target.value.trim():v));note('')}})))),
        (preview||confirm)&&h('footer',{style:{...line,marginTop:12}},
          h('button',{style:{...control,width:'auto',cursor:'pointer'},disabled:!confirm&&!valid,onClick:copy},
            confirm?'复制确认命令':'复制预检命令'),
          h('small',{style:{overflowWrap:'anywhere'}},copied||'核实目标路由和总窗口后再继续')))
    }
    return {inject:['slots'],apply(ctx){
      ctx.slots.inject('conversation.chat.commandview',()=>ctx.slots.register(
        {name:'conversation.chat.commandview',key:'rescue'},Card))
    }}
  }
})
