// @author 智能平台部/陈淼
// @date 2026/12/18 10:29
// DSH 桌面集成演练。父进程只管理隔离目录，两个子进程分别压缩和重启续聊。
// 测试不接受外部会话 ID。宿主控制台可能含本地认证地址，仅向外输出固定检查项。
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {createRequire} from 'node:module'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {mkdtempSync,mkdirSync,cpSync,writeFileSync,readFileSync,existsSync} from 'node:fs'
import {setTimeout as wait} from 'node:timers/promises'

const runtime=resolve(process.env.DSH_RUNTIME)
const name='@chenmiao8563/dsh-session-rescue'
const phase=process.argv[2]
if(!phase){
  const base=mkdtempSync(join(tmpdir(),'dsh-sandbox-'))
  for(const step of ['compact','resume']){
    const r=spawnSync(process.execPath,[fileURLToPath(import.meta.url),step,base],{
      timeout:90000,encoding:'utf8',env:{...process.env,DSH_RUNTIME:runtime,DSH_HOME:join(base,'home'),
        USERPROFILE:base,LOCALAPPDATA:join(base,'portable'),DSH_RESCUE_LOCAL:'1',DSH_PRIMARY_RUNTIME:resolve(process.env.DSH_PRIMARY_RUNTIME)}
    })
    for(const line of (r.stdout+'\n'+r.stderr).split(/\r?\n/))
      if(line.startsWith('CHECK '))console.log(line)
    assert.equal(r.status,0,'桌面测试失败 '+step)
  }
  process.exit(0)
}
const base=process.argv[3]
const project=join(base,'home','profiles','desktop')
const dir=join(project,'node_modules',name)
const identity=join(base,'fixture-id')
const req=createRequire(join(runtime,'package.json'))
/** 解析 DSH 发行包内的模块，测试工程不下载宿主依赖。 */
const host=key=>import(pathToFileURL(req.resolve('@deepseek-ai/'+key)))
if(phase==='compact'){
  mkdirSync(dir,{recursive:true})
  for(const file of ['lib','cordis.patch.yml','package.json','restore.ps1'])
    cpSync(resolve(process.env.RESCUE_PACKAGE??'.',file),join(dir,file),{recursive:true})
  writeFileSync(join(project,'package.json'),JSON.stringify({name:'dsh-desktop-profile',private:true,version:'0.0.0',
    dependencies:{[name]:'0.1.0-preview.1'},dsh:{profile:{bundles:['@deepseek-ai/dsh-base','@deepseek-ai/dsh-web-app',name]}}}))
  writeFileSync(join(project,'cordis.patch.yml'),'- id: desktop-product-telemetry\n  disabled: true\n- id: product-analytics\n  disabled: true\n')
}
const {loadLayeredEnv,loadProfileDirectory}=await host('dsh-app-boot')
const {runProfile}=await host('dsh/profile-boot')
const {LlmAdapter}=await host('dsh-llm')
const installAnchor=join(runtime,'node_modules','@deepseek-ai','dsh','package.json')
const profile=loadProfileDirectory('dsh',project,installAnchor)
const run=await runProfile({environment:loadLayeredEnv('dsh'),profile:'desktop',resolvedProfile:{profile,installAnchor},
  patchFiles:[],args:['--no-open','--host','127.0.0.1','--port','0']})
const ctx=run.ctx
let calls=0, failNext=false
/** 仅在本进程注册 mock，不代理任何网络请求。 */
class Fake extends LlmAdapter {
  async resolveModel(provider,id){return {provider,id,name:id,context:{contextWindow:262144}}}
  async *stream(options){
    calls++
    if(failNext) throw Error('DO_NOT_PERSIST_TEST_STRING')
    assert.equal(options.provider,'mock')
    yield {type:'text-delta',index:0,text:'sample reply'}
    yield {type:'usage',usage:{inputTokens:100,outputTokens:6}}
    yield {type:'finish',reason:{kind:'stop'}}
  }
}
let result=1
try{
  ctx.get('llm').registerAdapter(['mock'],new Fake())
  const ctl=ctx.get('sessionController')
  const id=phase==='compact'?(await ctl.create({cwd:base,agentPreset:'standard'})).sessionId:readFileSync(identity,'utf8')
  const agent=(await ctl.resolveAgent(id)).agent
  assert.equal(agent.id,id)
  const s=agent.session
  const invoke=async line=>(await ctx.get('commands').execute(agent,'/rescue'+line,[],new AbortController().signal)).result
  if(phase==='compact'){
    agent.model.select({provider:'mock',model:'test'})
    writeFileSync(identity,id)
    const send=text=>s.append('user/message',{id:crypto.randomUUID(),role:'user',source:{kind:'user'},content:[{type:'text',text}]},{surfaceOp:'append'})
    for(let i=0;i<51;i++)send('synthetic sample '.repeat(2400))
    send('last')
    const measure=()=>ctx.get('tokenMeter').measure(s).totalTokens
    assert.ok(measure()>500000)
    console.log('CHECK initial tokens',measure())
    assert.equal((await invoke('')).kind,'success')
    const info=await invoke(' plan 262144 262144 mock/test 1')
    assert.equal(info.kind,'success')
    const code=info.text.match(/confirm ([a-f0-9]+)/)[1]
    const state=join(base,'AppData','Local','DSH-Session-Rescue',code,'state.json')
    for(let i=0;i<100&&!existsSync(state);i++)await wait(50)
    await wait(100)
    assert.equal(JSON.parse(readFileSync(state)).state,'ready')
    assert.equal((await invoke(' confirm '+code)).kind,'success')
    for(let i=0;i<100&&!existsSync(join(base,'AppData','Local','DSH-Session-Rescue',code,'after.sha256'));i++)await wait(50)
    await wait(200)
    assert.equal(JSON.parse(readFileSync(state)).state,'sealed')
    assert.equal(calls,3)
    assert.equal((await s.readEvents()).filter(e=>e.type==='compaction/summary').length,1)
    console.log('CHECK summary calls',calls,'remaining tokens',measure())
  }else{
    assert.equal(s.deriveMessages().at(-1).content[0].text,'last')
    assert.equal(agent.model.current().provider,'mock')
    for(let i=0;i<2;i++){
      const seq=s.seq
      await ctl.prompt({sessionId:id,requestId:crypto.randomUUID(),mode:'queue',content:[{type:'text',text:'continue'}]},new AbortController().signal)
      for(let n=0;n<100;n++){if((await s.readEvents(seq)).some(e=>e.type==='turn/end'))break;await wait(100)}
      assert.equal((await s.readEvents(seq)).find(e=>e.type==='turn/end')?.data.reason.kind,'completed')
    }
    console.log('CHECK same ID after restart, two mock turns')
    const preview=await invoke(' fork 1')
    const code=preview.text.match(/branch ([a-f0-9]+)/)?.[1]
    assert.ok(code)
    const branch=await invoke(' branch '+code)
    assert.equal(branch.kind,'success')
    assert.ok(!branch.text.includes(id))
    console.log('CHECK fork confirmed')
    const stale=await invoke(' plan 262144 262144 mock/test 1')
    assert.equal(stale.kind,'success',stale.text)
    const next=stale.text.match(/confirm ([a-f0-9]+)/)[1]
    await wait(400)
    failNext=true
    const cursor=s.seq
    const failed=await invoke(' confirm '+next)
    assert.equal(failed.kind,'error')
    const appended=await s.readEvents(cursor)
    assert.ok(!appended.some(e=>e.type==='compaction/summary'))
    assert.ok(!JSON.stringify(appended).includes('DO_NOT_PERSIST_TEST_STRING'))
    console.log('CHECK failed generation leaves no new summary or raw provider error')
  }
  result=0
}catch(e){
  console.log('CHECK failure',e.name,e.stack?.split('\n').find(l=>l.includes('desktop.mjs'))?.match(/:(\d+):\d+/)?.[1]??'boot')
}finally{await run.shutdown.shutdown(0)}
process.exit(result)
