// @author 智能平台部/陈淼
// @date 2026/12/18 09:52
// 合成模型输入测试。无文件、网络或 DSH 依赖。
import test from 'node:test'
import assert from 'node:assert/strict'
import { classify, plan, summarize } from '../lib/core.js'

/** 按一个字符一个 token 构造可预测的测试样本。 */
function fixture(count=5) {
  return {
    messages: Array.from({length:count}, (_,i)=>({role:'user',content:[{type:'text',text:String(i).repeat(9000)}]})),
    prices: Array(count).fill(9000), fixed: 3000, route:'mock/model',
    chat:65536, summary:32768, keep:1, threshold:50000
  }
}
test('capacity errors differ from gateway failures',()=>{
  assert.equal(classify('MODEL_SWITCH_COMPACTION_FAILED'),'切换模型时压缩失败')
  assert.equal(classify('context_length_exceeded'),'上下文超限')
  for(const [v,t] of [['413','请求体过大'],['429','限流'],['HTTP 403','鉴权或权限'],['timeout','超时']])
    assert.equal(classify(v),t)
})
test('route evidence, oversized unit and incomplete references fail closed',()=>{
  for(const bad of [{summary:0},{chat:NaN},{keep:5},{summary:12000},{chat:11000},{route:''}])
    assert.throws(()=>plan({...fixture(),...bad}))
  const f=fixture()
  f.messages[1].content=[{type:'image'}]
  assert.throws(()=>plan(f))
})
test('balanced boundaries keep the entire last turn, including tools',()=>{
  const f=fixture()
  f.messages[4].role='assistant'
  f.messages[1]={role:'assistant',content:[{type:'tool-call',id:'a'}]}
  f.messages[2].role='tool'
  f.messages[2].toolCallId='a'
  f.prices.fill(3000)
  f.messages.forEach(m=>m.content[0].text='x'.repeat(3000))
  const p=plan(f)
  assert.equal(p.keepFrom,3)
  assert.ok(p.parts.every(x=>x[0].role==='user'))
})
test('500K / 256K uses multiple calls, accounts usage once and aborts on failure',async()=>{
  const f={...fixture(57),chat:262144,summary:262144,threshold:196608}
  const p=plan(f)
  assert.ok(p.parts.length>=3)
  let calls=0
  const llm={async *stream(options){
    assert.equal(options.purpose,'compaction')
    assert.equal(options.tools,undefined)
    calls++
    yield {type:'text-delta',text:'保留目标与约束'}
    yield {type:'usage',usage:{inputTokens:100,outputTokens:10}}
    yield {type:'finish',reason:{kind:'stop'}}
  }}
  const res=await summarize(p,llm,'test',new AbortController().signal)
  assert.equal(calls,p.parts.length)
  assert.equal(res.usage.inputTokens,100*calls)
  assert.equal(res.llmStreamCall,undefined)
  const controller=new AbortController()
  calls=0
  const fail={async *stream(o){
    if(calls===1) throw Error('second')
    yield* llm.stream(o)
  }}
  await assert.rejects(summarize(p,fail,'test',controller.signal),/second/)
  controller.abort()
  await assert.rejects(summarize(p,llm,'test',controller.signal))
  assert.equal(calls,1)
})
test('detect incomplete tool pairs and interrupted generation',async()=>{
  const f=fixture()
  f.messages[1]={role:'assistant',content:[{type:'tool-call',id:'call',name:'read'}]}
  assert.throws(()=>plan(f),/工具/)
  const p=plan(fixture())
  await assert.rejects(summarize(p,{async *stream(){
    yield {type:'text-delta',text:'partial'}
    yield {type:'usage',usage:{inputTokens:23,outputTokens:2}}
    yield {type:'finish',reason:{kind:'max-tokens'}}
  }},'s',new AbortController().signal))
})
test('a tool result cannot be separated from its call',()=>{
  const f=fixture()
  f.messages[1]={role:'assistant',content:[{type:'tool-call',id:'x'}]}
  f.messages[2]={role:'tool',toolCallId:'x',content:[{type:'text',text:'data'}]}
  assert.throws(()=>plan(f),/单轮/)
  f.summary=65536
  assert.equal(plan(f).parts[0][2].toolCallId,'x')
})
test('never dispatch an oversized encoded request',async()=>{
  const p=plan(fixture())
  let count=0
  const llm={async *stream(){count++}}
  await assert.rejects(summarize(p,llm,'s',new AbortController().signal,()=>{},()=>p.summary+1))
  assert.equal(count,0)
})
test('rollback seal rejects any inserted event, even during host flush',async()=>{
  const {validateSuffix}=await import('../lib/backup.js')
  const marker={compactionId:'txn',sourceCommandId:'confirm'}
  const events=[
    {type:'command/run',data:{commandId:'confirm',name:'rescue'}},
    {type:'compaction/start',data:marker},
    {type:'compaction/summary',seq:2,data:marker},
    {type:'user/message',surfaceOp:{op:'replace'},sourceEventSeqs:[1,2]},
    {type:'compaction/end',data:marker},
    {type:'command/done',data:{commandId:'confirm',kind:'success'}}
  ]
  validateSuffix(events,'confirm')
  assert.throws(()=>validateSuffix(events.toSpliced(5,0,{type:'user/message'}),'confirm'))
  assert.throws(()=>validateSuffix(events,'other'))
})
