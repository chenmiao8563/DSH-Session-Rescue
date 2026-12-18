// @author 智能平台部/陈淼
// @date 2026/12/18 10:24
// 用宿主公开的 ModuleLoader 及 React 接口形状检查卡片注册、状态和宿主调用，不依赖 DOM。
import test from 'node:test'
import assert from 'node:assert/strict'
import {runInNewContext} from 'node:vm'
import {readFileSync} from 'node:fs'

const source=readFileSync(new URL('../lib/client.js',import.meta.url),'utf8')

function createMount(){
  let active=null
  const react={
    createElement:(type,props,...children)=>({type,props:props??{},children}),
    useState(init){
      const instance=active,index=instance.cursor++
      if(!(index in instance.hooks)) instance.hooks[index]=typeof init==='function'?init():init
      return [instance.hooks[index],value=>{
        instance.hooks[index]=typeof value==='function'?value(instance.hooks[index]):value
        instance.draw()
      }]
    },
  }
  function mount(Component,props){
    const instance={
      hooks:[],cursor:0,props,
      draw(){
        this.cursor=0
        const previous=active
        active=this
        try{this.view=Component(this.props)}finally{active=previous}
      },
    }
    instance.draw()
    return instance
  }
  return {react,mount}
}

function loadClient(execute){
  const {react,mount}=createMount()
  const registrations=new Map()
  let mod
  const window={__ModuleLoader__:{load(entry){mod=entry.factory(()=>react)}}}
  runInNewContext(source,{window})
  mod.apply({
    slots:{
      inject:(key,cb)=>cb(),
      register:(target,component)=>registrations.set(target.name+(target.key??target.id??''),{target,component}),
    },
    remote:{commands:{execute}},
  })
  function registration(key){
    const found=registrations.get(key)
    assert.ok(found,`missing registration ${key}`)
    return found.component
  }
  function mountDock(sessionId){
    const element=registration('conversation.input.docksession-rescue')({sessionId})
    assert.equal(element.props.key,sessionId)
    return mount(element.type,element.props)
  }
  return {registrations,mount,mountDock,registration,mod}
}

function text(node){
  if(typeof node==='string') return node
  if(Array.isArray(node)) return node.map(text).join('')
  if(!node||typeof node!=='object') return ''
  return (node.children??[]).map(text).join('')
}

function findAll(node,predicate,out=[]){
  if(Array.isArray(node)){for(const child of node) findAll(child,predicate,out);return out}
  if(!node||typeof node!=='object') return out
  if(predicate(node)) out.push(node)
  for(const child of node.children??[]) findAll(child,predicate,out)
  return out
}

const findButton=(view,label)=>findAll(view,node=>node.type==='button'&&text(node).trim()===label)[0]
const inputs=view=>findAll(view,node=>node.type==='input')

async function click(view,label){
  const button=findButton(view,label)
  assert.ok(button,`missing button ${label}`)
  return button.props.onClick()
}

const ok=value=>({ok:true,value:{commandId:'cmd-1',result:{kind:'success',text:value}}})
const fail=value=>({ok:true,value:{commandId:'cmd-1',result:{kind:'error',text:value}}})

const capacityText=[
  '会话急救 · 诊断  s1',
  '对话 mock/chat ｜ 默认摘要推断 mock/small',
  '当前约 520617 tokens ｜ 工具约 123 ｜ 可见消息 12',
  '最近故障  上下文超限',
  '最近摘要记录  无',
].join('\n')

const planText=[
  capacityText,
  '有效预算 ｜ 对话窗口 262144 ｜ 摘要窗口 32768',
  '计划 ｜ 摘要事件 1 至 10 ｜ 3 次请求 → mock/small',
  '保留约 12345 tokens，历史目标 < 200000。',
  '将备份到 %USERPROFILE%\\AppData\\Local\\DSH-Session-Rescue\\abcdef0123456789',
  '确认已核实两条路由窗口且允许向摘要路由发送历史。十分钟内直接输入 /rescue confirm abcdef0123456789',
].join('\n')

const confirmLine='/rescue confirm abcdef0123456789'

function setField(instance,index,value){
  const field=inputs(instance.view)[index]
  assert.ok(field,`missing input ${index}`)
  field.props.onChange({target:{value}})
}

async function preparePreview(instance,{chat='262144',summary='32768',route,keep='1'}={}){
  await click(instance.view,'诊断')
  setField(instance,0,chat)
  setField(instance,1,summary)
  if(route!==undefined) setField(instance,2,route)
  setField(instance,3,keep)
  await click(instance.view,'生成修复预览')
}

test('rescue command card binds only its own key and renders plain text',()=>{
  const {mount,registration}=loadClient(()=>{throw Error('unused')})
  const view=registration('conversation.chat.commandviewrescue')
  for(const outcome of [null,{kind:'error',text:'<script>'},{kind:'success',text:'会话急救 · 诊断'}]){
    const instance=mount(view,{node:{outcome}})
    const html=JSON.stringify(instance.view)
    assert.doesNotMatch(html,/dangerouslySetInnerHTML/)
    if(outcome) assert.ok(html.includes(outcome.text))
  }
})

test('registers rescue commandview and the session dock card',()=>{
  const {registrations,mountDock}=loadClient(()=>{throw Error('unused')})
  assert.ok(registrations.has('conversation.chat.commandviewrescue'))
  const dock=registrations.get('conversation.input.docksession-rescue')
  assert.ok(dock)
  assert.equal(dock.target.id,'session-rescue')
  const instance=mountDock('s1')
  assert.match(text(instance.view),/会话急救/)
  assert.ok(findButton(instance.view,'诊断'))
})

test('declares the Cordis services needed to reach the commands remote',()=>{
  const {mod}=loadClient(()=>{throw Error('unused')})
  assert.deepEqual([...mod.inject].sort(),['remote','remote.commands','slots'])
})

test('diagnoses the current session and exposes repair only for capacity failures',async()=>{
  const calls=[]
  const execute=async(sessionId,line,attachments)=>{
    calls.push({sessionId,line,attachments})
    return ok(capacityText)
  }
  const {mountDock}=loadClient(execute)
  const instance=mountDock('s1')
  assert.equal(calls.length,0)
  await click(instance.view,'诊断')
  assert.deepEqual(JSON.parse(JSON.stringify(calls)),[{sessionId:'s1',line:'/rescue',attachments:[]}])
  assert.ok(text(instance.view).includes(capacityText))
  assert.ok(findButton(instance.view,'生成修复预览'))
  assert.deepEqual(inputs(instance.view).map(input=>input.props.value),['','','mock/small','1'])

  const other=loadClient(async()=>ok(capacityText.replace('上下文超限','鉴权或权限')))
  const nonCapacity=other.mountDock('s2')
  await click(nonCapacity.view,'诊断')
  assert.match(text(nonCapacity.view),/鉴权或权限/)
  assert.equal(findButton(nonCapacity.view,'生成修复预览'),undefined)
  assert.equal(inputs(nonCapacity.view).length,0)
})

test('shows a fixed error when the command transport or result is malformed',async()=>{
  for(const response of [
    {ok:false,error:{code:'x',message:'internal detail'}},
    {ok:true},
    undefined,
  ]){
    let calls=0
    const {mountDock}=loadClient(async()=>{
      calls++
      if(response===undefined) throw Error('internal detail')
      return response
    })
    const instance=mountDock('s1')
    await click(instance.view,'诊断')
    assert.match(text(instance.view),/调用宿主失败，请稍后重试|宿主未返回有效结果/)
    assert.doesNotMatch(text(instance.view),/internal detail/)
    assert.equal(calls,1)
  }
})

test('requires valid repair parameters before requesting a preview',async()=>{
  const calls=[]
  const execute=async(sessionId,line,attachments)=>{
    calls.push({sessionId,line,attachments:JSON.parse(JSON.stringify(attachments))})
    if(line==='/rescue') return ok(capacityText)
    if(line.startsWith('/rescue plan ')) return ok(planText)
    throw Error('unexpected '+line)
  }
  const {mountDock}=loadClient(execute)
  const instance=mountDock('s1')
  await click(instance.view,'诊断')
  assert.equal(findButton(instance.view,'生成修复预览').props.disabled,true)
  const invalid=findButton(instance.view,'生成修复预览')
  if(invalid.props.onClick) await invalid.props.onClick()
  assert.equal(calls.length,1)

  setField(instance,0,'262144')
  setField(instance,1,'32768')
  assert.equal(findButton(instance.view,'生成修复预览').props.disabled,false)
  setField(instance,2,'broken')
  assert.equal(findButton(instance.view,'生成修复预览').props.disabled,true)
  const stillInvalid=findButton(instance.view,'生成修复预览')
  if(stillInvalid.props.onClick) await stillInvalid.props.onClick()
  assert.equal(calls.length,1)
  setField(instance,2,'mock/small')
  await click(instance.view,'生成修复预览')
  assert.equal(calls.at(-1).line,'/rescue plan 262144 32768 mock/small 1')
  assert.equal(calls.at(-1).sessionId,'s1')
})

test('rejects invalid window and retention values before preview',async()=>{
  const calls=[]
  const execute=async(sessionId,line)=>{
    calls.push(line)
    if(line==='/rescue') return ok(capacityText)
    if(line.startsWith('/rescue plan ')) return ok(planText)
    throw Error('unexpected '+line)
  }
  const {mountDock}=loadClient(execute)
  const instance=mountDock('s1')
  await click(instance.view,'诊断')
  for(const [index,value] of [
    [0,''], [0,'0'], [0,'-1'], [0,'1.5'],
    [1,''], [1,'0'], [1,'-1'], [1,'1.5'],
    [3,''], [3,'0'], [3,'-1'], [3,'1.5'],
  ]){
    setField(instance,0,'262144')
    setField(instance,1,'32768')
    setField(instance,2,'mock/small')
    setField(instance,3,'1')
    setField(instance,index,value)
    const button=findButton(instance.view,'生成修复预览')
    assert.equal(button.props.disabled,true,`index ${index} value ${JSON.stringify(value)}`)
    const before=calls.length
    if(button.props.onClick) await button.props.onClick()
    assert.equal(calls.length,before,`index ${index} value ${JSON.stringify(value)}`)
  }
})

test('does not treat other failure labels as capacity failures',async()=>{
  for(const reason of ['鉴权或权限','限流','超时','原因未确定']){
    const {mountDock}=loadClient(async()=>ok(capacityText.replace('上下文超限',reason)))
    const instance=mountDock('s1')
    await click(instance.view,'诊断')
    assert.ok(text(instance.view).includes(reason))
    assert.equal(findButton(instance.view,'生成修复预览'),undefined,reason)
    assert.equal(inputs(instance.view).length,0,reason)
  }
})

test('keeps parameters and shows the host error when preview fails',async()=>{
  const {mountDock}=loadClient(async(sessionId,line)=>{
    if(line==='/rescue') return ok(capacityText)
    if(line.startsWith('/rescue plan ')) return fail('请先排除非容量故障')
    throw Error('unexpected '+line)
  })
  const instance=mountDock('s1')
  await click(instance.view,'诊断')
  setField(instance,0,'262144')
  setField(instance,1,'32768')
  setField(instance,2,'mock/small')
  setField(instance,3,'1')
  await click(instance.view,'生成修复预览')
  assert.match(text(instance.view),/请先排除非容量故障/)
  assert.ok(findButton(instance.view,'生成修复预览'))
  assert.equal(findButton(instance.view,'确认修复'),undefined)
  assert.deepEqual(inputs(instance.view).map(input=>input.props.value),['262144','32768','mock/small','1'])
})

test('shows preview, backup information, and confirms only with a code',async()=>{
  const calls=[]
  const execute=async(sessionId,line,attachments)=>{
    calls.push({sessionId,line,attachments:JSON.parse(JSON.stringify(attachments))})
    if(line==='/rescue') return ok(capacityText)
    if(line.startsWith('/rescue plan ')) return ok(planText)
    if(line===confirmLine) return ok('已提交摘要 #1 ｜ 备份 abcdef0123456789')
    throw Error('unexpected '+line)
  }
  const {mountDock}=loadClient(execute)
  const instance=mountDock('s1')
  await preparePreview(instance)
  assert.match(text(instance.view),/将备份到 %USERPROFILE%/)
  assert.match(text(instance.view),/abcdef0123456789/)
  assert.ok(findButton(instance.view,'确认修复'))
  await click(instance.view,'确认修复')
  assert.equal(calls.at(-1).line,confirmLine)
  assert.match(text(instance.view),/已提交摘要 #1/)
  assert.equal(findButton(instance.view,'确认修复'),undefined)
})

test('does not offer confirmation when preview has no code and clears code on failure',async()=>{
  const noCode=loadClient(async(sessionId,line)=>{
    if(line==='/rescue') return ok(capacityText)
    if(line.startsWith('/rescue plan ')) return ok('会话急救 · 诊断  s1\n将备份到 x\\abcdef0123456789')
    throw Error('unexpected '+line)
  })
  const noCodeInstance=noCode.mountDock('s1')
  await preparePreview(noCodeInstance)
  assert.match(text(noCodeInstance.view),/未取得确认码，请重新诊断/)
  assert.equal(findButton(noCodeInstance.view,'确认修复'),undefined)

  const calls=[]
  const failure=loadClient(async(sessionId,line)=>{
    calls.push(line)
    if(line==='/rescue') return ok(capacityText)
    if(line.startsWith('/rescue plan ')) return ok(planText)
    if(line===confirmLine) return fail('未确认成功。请复核备份、会话变化与检查点，禁止盲重试。')
    throw Error('unexpected '+line)
  })
  const failed=failure.mountDock('s1')
  await preparePreview(failed)
  await click(failed.view,'确认修复')
  assert.match(text(failed.view),/未确认成功/)
  assert.equal(findButton(failed.view,'确认修复'),undefined)
  assert.ok(findButton(failed.view,'重新诊断'))
  assert.equal(calls.filter(line=>line===confirmLine).length,1)
})

test('cancels preview or running repair through the rescue command',async()=>{
  const cancelText='已取消待执行任务，已有检查点和备份不会被删除'
  const previewCalls=[]
  const previewClient=loadClient(async(sessionId,line)=>{
    previewCalls.push(line)
    if(line==='/rescue') return ok(capacityText)
    if(line.startsWith('/rescue plan ')) return ok(planText)
    if(line==='/rescue cancel') return ok(cancelText)
    throw Error('unexpected '+line)
  })
  const preview=previewClient.mountDock('s1')
  await preparePreview(preview)
  await click(preview.view,'取消')
  assert.equal(previewCalls.at(-1),'/rescue cancel')
  assert.match(text(preview.view),/已取消待执行任务/)
  assert.equal(findButton(preview.view,'确认修复'),undefined)
  assert.ok(findButton(preview.view,'生成修复预览'))

  const runCalls=[]
  let releaseConfirm
  const pendingConfirm=new Promise(resolve=>{releaseConfirm=resolve})
  const runClient=loadClient(async(sessionId,line)=>{
    runCalls.push(line)
    if(line==='/rescue') return ok(capacityText)
    if(line.startsWith('/rescue plan ')) return ok(planText)
    if(line===confirmLine) return pendingConfirm
    if(line==='/rescue cancel') return ok(cancelText)
    throw Error('unexpected '+line)
  })
  const running=runClient.mountDock('s1')
  await preparePreview(running)
  const confirmation=click(running.view,'确认修复')
  assert.match(text(running.view),/修复中/)
  await click(running.view,'请求取消')
  assert.equal(runCalls.at(-1),'/rescue cancel')
  assert.match(text(running.view),/已取消待执行任务/)
  releaseConfirm(ok('已提交摘要 #1'))
  await confirmation
  assert.match(text(running.view),/已提交摘要 #1/)
  assert.equal(findButton(running.view,'确认修复'),undefined)
})

test('keys the dock card by session id so a switch drops old state',async()=>{
  const {registration,mountDock}=loadClient(async()=>ok(capacityText))
  const entry=registration('conversation.input.docksession-rescue')
  assert.equal(entry({sessionId:'a'}).props.key,'a')
  assert.equal(entry({sessionId:'b'}).props.key,'b')
  const first=mountDock('a')
  await click(first.view,'诊断')
  assert.ok(findButton(first.view,'生成修复预览'))
  const second=mountDock('b')
  assert.match(text(second.view),/诊断当前会话/)
  assert.equal(findButton(second.view,'生成修复预览'),undefined)
})
