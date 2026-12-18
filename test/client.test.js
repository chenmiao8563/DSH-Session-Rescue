// @author 智能平台部/陈淼
// @date 2026/12/18 10:24
// 用宿主公开的 ModuleLoader 及 React 接口形状检查卡片注册，不依赖 DOM。
import test from 'node:test'
import assert from 'node:assert/strict'
import {runInNewContext} from 'node:vm'
import {readFileSync} from 'node:fs'
test('rescue card binds only its own key and turns untrusted errors into plain text',()=>{
  let mod,view
  const react={createElement:(tag,props,...children)=>({tag,props,children}),useState:v=>[v,()=>{}]}
  const window={__ModuleLoader__:{load(entry){mod=entry.factory(()=>react)}}}
  runInNewContext(readFileSync(new URL('../lib/client.js',import.meta.url),'utf8'),{window})
  mod.apply({slots:{inject:(key,cb)=>cb(),register:(target,component)=>{
    assert.equal(target.name,'conversation.chat.commandview')
    assert.equal(target.key,'rescue')
    view=component
  }}})
  for(const outcome of [null,{kind:'error',text:'<script>'},{kind:'success',text:'会话急救 · 诊断'}]){
    const html=JSON.stringify(view({node:{outcome}}))
    assert.doesNotMatch(html,/dangerouslySetInnerHTML/)
    if(outcome)assert.ok(html.includes(outcome.text))
  }
})
