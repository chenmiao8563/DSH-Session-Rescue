// @author 智能平台部/陈淼
// @date 2026/12/18 09:54
// 集成测试只使用新建临时目录。加载 DSH 发行版的真实组件，模拟模型与空闲准入。
import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,readFile,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createRequire} from 'node:module'
import {pathToFileURL} from 'node:url'
import {spawnSync} from 'node:child_process'

const runtime=process.env.DSH_RUNTIME
test('DSH 0.3.0-rc.2 · same ID · locked restore · compaction · restart', {skip:!runtime},async()=>{
  const req=createRequire(join(runtime,'package.json'))
  /** 只从测试者指定的宿主解析 npm 包。 */
  const load=name=>import(pathToFileURL(req.resolve('@deepseek-ai/'+name)))
  const {Context,Service}=await load('cordis')
  const {JsonlSessionPersistence}=await load('dsh-session-persistence-jsonl')
  const {SessionStore}=await load('dsh-session-store')
  const {PersistedSessionDataService}=await load('dsh-session-data-persisted')
  const {SessionProjectionRegistry}=await load('dsh-session-projection')
  const {CommandRuntime}=await load('dsh-commands')
  const {TokenMeter}=await load('dsh-token-meter')
  const {BasicCompactionEngine}=await load('dsh-compaction-basic')
  const base=await mkdtemp(join(tmpdir(),'rescue-test-'))
  process.env.USERPROFILE=base
  process.env.LOCALAPPDATA=join(base,'portable')
  const home=join(base,'AppData','Local')
  process.env.DSH_RESCUE_LOCAL='1'
  const root=join(base,'sessions')
  const id='session-mock-1'
  const ctx=new Context()
  const db=new JsonlSessionPersistence(ctx,{root})
  const dataService=new PersistedSessionDataService(ctx)
  const store=new SessionStore(ctx)
  new SessionProjectionRegistry(ctx)
  const meter=new TokenMeter(ctx)
  await meter[Service.init]()
  const commands=new CommandRuntime(ctx)
  const engine=new BasicCompactionEngine(ctx,{auto:false})
  const data=await dataService.create(id,{cwd:'E:\\sandbox'})
  ctx.on('session/flush',()=>data.flush())
  const session=store.prepare(data,{mode:'create'})
  const leave=store.enter(session)
  store.announce(session)
  /** 仅写合成纯文本，不引用真实附件或模型。 */
  const send=text=>session.append('user/message',{id:crypto.randomUUID(),role:'user',source:{kind:'user'},content:[{type:'text',text}]},{surfaceOp:'append'})
  for(let i=0;i<12;i++) send('sample '+i+' '+ 'abcd '.repeat(1800))
  send('最后一条需求')
  await data.flush()
  const stat=await db.stat(id)
  assert.equal(stat.location.kind,'jsonl')
  assert.ok(meter.measure(session).totalTokens>10000)
  const agent={ctx,session,options:{provider:'mock',model:'test'},runMaintenance:fn=>fn(new AbortController().signal)}
  const run=async line=>(await commands.execute(agent,'/rescue'+line,[],new AbortController().signal)).result
  let calls=0
  ctx.provide('llm',{
    async resolveModelInfo(provider,id){
      return {provider,id,context:{contextWindow:id==='small'?8192:262144},defaultMaxTokens:4096}
    },
    async *stream(){
    calls++
    yield {type:'text-delta',text:'合成摘要'}
    yield {type:'usage',usage:{inputTokens:500,outputTokens:8}}
    yield {type:'finish',reason:{kind:'stop'}}
  }})
  const plugin=await import('../lib/index.js')
  plugin.apply(ctx)
  assert.ok(engine)
  assert.match((await run('')).text,/诊断/)
  assert.equal(calls,0)
  assert.equal((await run(' plan 262144 32768 mock/test 1 extra')).kind,'error')
  assert.equal((await run(' plan 262144 262144 mock/small 1')).kind,'error')
  const stale=await run(' plan 262144 32768 mock/test 1')
  const oldCode=stale.text.match(/confirm ([0-9a-f]{16})/)[1]
  await new Promise(resolve=>setTimeout(resolve,150))
  send('changed')
  assert.equal((await run(' confirm '+oldCode)).kind,'error')
  assert.equal(calls,0)
  send('最后一条需求')
  // 丢失清单时必须在模型调用前停止。
  const corrupt=await run(' plan 262144 32768 mock/test 1')
  const corruptCode=corrupt.text.match(/confirm ([0-9a-f]{16})/)[1]
  await new Promise(resolve=>setTimeout(resolve,200))
  await writeFile(join(home,'DSH-Session-Rescue',corruptCode,'manifest.json'),'{}')
  assert.equal((await run(' confirm '+corruptCode)).kind,'error')
  assert.equal(calls,0)
  const preview=await run(' plan 262144 32768 mock/test 1')
  assert.equal(preview.kind,'success',preview.text)
  const code=preview.text.match(/confirm ([0-9a-f]{16})/)[1]
  const dir=join(home,'DSH-Session-Rescue',code)
  /** 等待持久化回调，避免依赖宿主 IO 完成时间。 */
  async function waitFor(state){
    for(let attempt=0;attempt<100;attempt++){
      const current=await readFile(join(dir,'state.json'),'utf8').catch(()=>null)
      if(current&&JSON.parse(current).state===state) return
      await new Promise(resolve=>setTimeout(resolve,20))
    }
    assert.fail('snapshot state '+state)
  }
  await waitFor('ready')
  const before=await readFile(stat.location.path)
  const done=await run(' confirm '+code)
  assert.equal(done.kind,'success',done.text)
  await waitFor('sealed')
  assert.ok(calls>=2)
  assert.equal(session.deriveMessages().length,2)
  assert.equal(session.deriveMessages()[1].content[0].text,'最后一条需求')
  const restore=()=>spawnSync('pwsh',['-NoProfile','-File','restore.ps1','-Code',code,'-SessionsRoot',root,'-ConfirmId',id],{encoding:'utf8'})
  assert.match(restore().stderr,/SESSION_BUSY/)
  const compressed=await readFile(stat.location.path)
  const statePath=join(dir,'state.json')
  assert.equal((await commands.find(agent,'rescue').handler({agent,rawInput:'confirm '+code})).kind,'error')
  assert.equal(JSON.parse(await readFile(statePath)).state,'sealed')
  leave()
  await data.close()
  const read=async()=>{
    const copy=await dataService.open(id,{mode:'read'})
    const events=await copy.readEvents()
    return events
  }
  assert.ok((await read()).some(e=>e.type==='compaction/summary'))
  // 在离线测试副本上模拟备份损坏，验证拒绝覆盖。
  await writeFile(join(dir,'before.bin'),'corrupt')
  assert.notEqual(restore().status,0)
  assert.deepEqual(await readFile(stat.location.path),compressed)
  await writeFile(join(dir,'before.bin'),before)
  const restored=restore()
  assert.equal(restored.status,0,restored.stderr)
  assert.deepEqual(await readFile(stat.location.path),before)
  assert.match(restore().stderr,/SESSION_CHANGED/)
  assert.equal((await read()).filter(e=>e.type==='user/message').length,15)
  const reopened=await dataService.open(id,{mode:'write'})
  const again=store.prepare(reopened,{mode:'restore'})
  const detach=store.enter(again)
  store.announce(again)
  assert.equal(again.id,id)
  assert.equal(again.deriveMessages().length,15)
  detach()
  await reopened.close()
})
