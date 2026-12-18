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
  function mountRescue(sessionId){
    const element=registration('conversation.session.panel.sectionsession-rescue')({sessionId})
    assert.equal(element.props.key,sessionId)
    return mount(element.type,element.props)
  }
  return {registrations,mount,mountRescue,registration,mod}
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

const repairedText='已自动修复 ｜ 已提交摘要 #1 ｜ 备份 abcdef0123456789。退出后核对 sealed 状态。继续发言后禁止直接还原。'

test('hides rescue command cards from the chat flow',()=>{
  const {mount,registration}=loadClient(()=>{throw Error('unused')})
  const view=registration('conversation.chat.commandviewrescue')
  for(const args of [undefined,'',' ui',' auto']){
    const instance=mount(view,{node:{args,outcome:{kind:'success',text:'会话急救 · 诊断'}}})
    assert.equal(instance.view,null)
  }
})

test('registers rescue commandview and the right session panel section',()=>{
  const {registrations,mountRescue}=loadClient(()=>{throw Error('unused')})
  assert.ok(registrations.has('conversation.chat.commandviewrescue'))
  assert.equal(registrations.has('conversation.input.docksession-rescue'),false)
  const section=registrations.get('conversation.session.panel.sectionsession-rescue')
  assert.ok(section)
  assert.equal(section.target.id,'session-rescue')
  assert.equal(section.target.label,'会话急救')
  assert.equal(section.target.order,20)
  const instance=mountRescue('s1')
  assert.match(text(instance.view),/诊断当前会话/)
  assert.ok(findButton(instance.view,'诊断'))
})

test('declares the Cordis services needed to reach the commands remote',()=>{
  const {mod}=loadClient(()=>{throw Error('unused')})
  assert.deepEqual([...mod.inject].sort(),['remote','remote.commands','slots'])
})

test('diagnoses the current session and exposes a direct repair button only for capacity failures',async()=>{
  const calls=[]
  const execute=async(sessionId,line,attachments)=>{
    calls.push({sessionId,line,attachments})
    return ok(capacityText)
  }
  const {mountRescue}=loadClient(execute)
  const instance=mountRescue('s1')
  assert.equal(calls.length,0)
  await click(instance.view,'诊断')
  assert.deepEqual(JSON.parse(JSON.stringify(calls)),[{sessionId:'s1',line:'/rescue ui',attachments:[]}])
  assert.ok(text(instance.view).includes(capacityText))
  assert.ok(findButton(instance.view,'立即修复'))
  assert.equal(inputs(instance.view).length,0)

  const other=loadClient(async()=>ok(capacityText.replace('上下文超限','鉴权或权限')))
  const nonCapacity=other.mountRescue('s2')
  await click(nonCapacity.view,'诊断')
  assert.match(text(nonCapacity.view),/鉴权或权限/)
  assert.equal(findButton(nonCapacity.view,'立即修复'),undefined)
  assert.equal(inputs(nonCapacity.view).length,0)
})

test('shows structured diagnosis with collapsible raw text and raw fallback',async()=>{
  const structured=loadClient(async()=>ok(capacityText))
  const instance=structured.mountRescue('s1')
  await click(instance.view,'诊断')
  assert.match(text(instance.view),/当前约 520617 tokens/)
  assert.match(text(instance.view),/最近故障\s*上下文超限/)
  assert.ok(findAll(instance.view,node=>node.type==='details').length>=1)

  const raw='host diagnostic blob without structured fields'
  const fallback=loadClient(async()=>ok(raw))
  const fallbackInstance=fallback.mountRescue('s1')
  await click(fallbackInstance.view,'诊断')
  assert.ok(text(fallbackInstance.view).includes(raw))
  assert.equal(findButton(fallbackInstance.view,'立即修复'),undefined)
})

test('repairs in one click and shows the host result',async()=>{
  const calls=[]
  const execute=async(sessionId,line)=>{
    calls.push(line)
    if(line==='/rescue ui') return ok(capacityText)
    if(line==='/rescue ui auto') return ok(repairedText)
    throw Error('unexpected '+line)
  }
  const {mountRescue}=loadClient(execute)
  const instance=mountRescue('s1')
  await click(instance.view,'诊断')
  assert.ok(findButton(instance.view,'立即修复'))
  assert.equal(inputs(instance.view).length,0)
  await click(instance.view,'立即修复')
  assert.deepEqual(calls,['/rescue ui','/rescue ui auto'])
  assert.match(text(instance.view),/已提交摘要 #1/)
  assert.equal(findButton(instance.view,'确认修复'),undefined)
  assert.equal(findButton(instance.view,'立即修复'),undefined)
  assert.ok(findButton(instance.view,'重新诊断'))
})

test('shows auto repair failures without retrying',async()=>{
  const autoCalls=[]
  const autoFail=loadClient(async(sessionId,line)=>{
    autoCalls.push(line)
    if(line==='/rescue ui') return ok(capacityText)
    if(line==='/rescue ui auto') return fail('无法确定当前模型窗口')
    throw Error('unexpected '+line)
  })
  const autoInstance=autoFail.mountRescue('s1')
  await click(autoInstance.view,'诊断')
  await click(autoInstance.view,'立即修复')
  assert.deepEqual(autoCalls,['/rescue ui','/rescue ui auto'])
  assert.match(text(autoInstance.view),/无法确定当前模型窗口/)
  assert.ok(findButton(autoInstance.view,'重新诊断'))
})

test('shows a fixed error when the command transport or result is malformed',async()=>{
  for(const response of [
    {ok:false,error:{code:'x',message:'internal detail'}},
    {ok:true},
    undefined,
  ]){
    let calls=0
    const {mountRescue}=loadClient(async()=>{
      calls++
      if(response===undefined) throw Error('internal detail')
      return response
    })
    const instance=mountRescue('s1')
    await click(instance.view,'诊断')
    assert.match(text(instance.view),/调用宿主失败，请稍后重试|宿主未返回有效结果/)
    assert.doesNotMatch(text(instance.view),/internal detail/)
    assert.equal(calls,1)
  }
})

test('keeps per-session state across remounts and isolates sessions',async()=>{
  const {registration,mountRescue}=loadClient(async()=>ok(capacityText))
  const entry=registration('conversation.session.panel.sectionsession-rescue')
  assert.equal(entry({sessionId:'a'}).props.key,'a')
  assert.equal(entry({sessionId:'b'}).props.key,'b')
  const first=mountRescue('a')
  await click(first.view,'诊断')
  assert.ok(findButton(first.view,'立即修复'))
  const second=mountRescue('b')
  assert.match(text(second.view),/诊断当前会话/)
  assert.equal(findButton(second.view,'立即修复'),undefined)
  const again=mountRescue('a')
  assert.ok(findButton(again.view,'立即修复'))
})
