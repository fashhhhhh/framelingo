import {openFixture} from '../sample'
import { test, expect, type Page } from '@playwright/test'
import { readFile,writeFile } from 'node:fs/promises'
import type { Project } from '../../src/model'
const path='records/0.5.0-agent/'
const button=(p:Page,name:string)=>p.getByRole('button',{name,exact:true})
const saved=(p:Page)=>expect(p.locator('.save.saved')).toBeVisible()
const answer=(p:Page)=>p.locator('.agent-turn').last()
const edit=(p:Page)=>p.locator('.translation textarea')
const send=(p:Page)=>button(p,'确认发送本次')
async function say(p:Page,text:string){
  const n=await p.locator('.agent-turn').count()
  await p.getByLabel('助手指令').fill(text)
  await button(p,'发送指令').click()
  await expect(p.locator('.agent-turn')).toHaveCount(Math.min(n+1,8))
  await saved(p)
}
async function open(p:Page){
  await saved(p)
  await button(p,'剪辑助手').click()
  await expect(p.getByLabel('助手指令')).toBeVisible()
}
async function storage(p:Page,next?:Project):Promise<Project>{
  await saved(p)
  await expect(p).toHaveURL(/#edit\/[\da-f-]+$/i)
  const id=p.url().split('#edit/')[1]
  if(!p.url().includes('/framelingo/')){
    if(next)expect((await p.request.put('/api/projects/'+id,{data:next})).ok()).toBeTruthy()
    return (await p.request.get('/api/projects/'+id)).json()
  }
  return p.evaluate(({id,next})=>new Promise<Project>((resolve,reject)=>{
    const db=indexedDB.open('framelingo-v1')
    db.onsuccess=()=>{
      const tx=db.result.transaction('projects',next?'readwrite':'readonly')
      const store=tx.objectStore('projects'),read=store.get(id)
      read.onsuccess=()=>{if(next)store.put({...read.result,project:next},id)}
      tx.oncomplete=()=>resolve(read.result.project)
      tx.onabort=reject
    }
  }),{id,next})
}
type Reply={content?:string;status?:number;delay?:number}
const reply=(action:unknown,delay=0)=>({content:JSON.stringify(action),delay})
const propose=(...items:[string,string][])=>reply({tool:'propose',items:items.map(([cueId,ja])=>({cueId,ja,reason:'保持原意，按目标调整日译'}))})
const secret='synthetic-agent-token'
async function connection(p:Page,model='fixture-model'){
  await button(p,'助手模型设置').click()
  // Opening the dialog and resolving the current service are separate renders.
  const clear=button(p,'清除密钥'),modelId=p.getByLabel('模型 ID')
  await expect(clear.or(modelId)).toBeVisible()
  if(await clear.isVisible())await clear.click()
  await modelId.fill(model)
  await p.getByLabel(/API Key$/).fill(secret)
  await button(p,'保存密钥').click()
  await expect(p.locator('.current-service')).toContainText(model)
  await button(p,'完成设置').click()
}
async function setup(p:Page,modify?:(p:Project)=>void,model=true){
  await p.goto('./')
  await openFixture(p)
  const original=await storage(p)
  if(modify){
    modify(original)
    await storage(p,original)
    await p.reload()
  }
  await open(p)
  const web=p.url().includes('/framelingo/')
  const calls:any[]=[],queue:Reply[]=[]
  if(web){
    await p.route('**/chat/completions',async route=>{
      calls.push(route.request().postDataJSON())
      const r=queue.shift()
      if(r?.delay)await new Promise(resolve=>setTimeout(resolve,r.delay!*1000))
      await route.fulfill({status:r?.status||200,json:{choices:[{finish_reason:'stop',message:{content:r?.content}}],
        usage:{prompt_tokens:120,completion_tokens:15}}}).catch(()=>{})
    })
    if(model)await connection(p)
  }
  async function responses(...list:Reply[]){
    if(web){queue.push(...list);return}
    expect((await p.request.post('/fixture',{data:{responses:list}})).ok()).toBeTruthy()
  }
  await responses()
  return {web,original,responses,calls:async()=>web?calls:await (await p.request.get('/fixture')).json()}
}
const local='找出数字对不上的字幕，先别改。'
const fix='只把第一处改对，保持原来的敬体。'
const undo='撤销刚才的修改。'
const proof=process.env.AGENT_EVIDENCE==='1'

test('T01–03, T11 · offline search, replay, correction, reopen, undo',async({page:p})=>{
  const {calls,web,original}=await setup(p,undefined,false)
  await say(p,local)
  const results=answer(p).locator('.agent-result')
  await expect(results).toHaveCount(2)
  await expect(results.first()).toContainText('20秒')
  await expect(results.last()).toContainText('250g')
  await results.last().locator('button').click()
  await expect(edit(p)).toHaveValue(/250g/)
  await expect(p.locator('video')).toHaveJSProperty('paused',false)
  await results.first().locator('button').click()
  await expect(edit(p)).toHaveValue(/20秒/)
  await expect(p.locator('video')).toHaveJSProperty('paused',false)
  await button(p,'暂停').click()
  expect((await storage(p)).cues).toEqual(original.cues)
  if(proof&&web)await p.screenshot({path:path+'01-search.png'})
  await say(p,fix)
  await expect(answer(p)).toContainText('已采用 1 句')
  await expect(edit(p)).toHaveValue('まずお湯を30g注ぎ、30秒蒸らします。')
  const fixed=await storage(p)
  expect(fixed.cues.filter((_,i)=>i!==5)).toEqual(original.cues.filter((_,i)=>i!==5))
  expect(fixed.cues[5]).toMatchObject({source:'rule',confirmed:false,locked:false})
  if(proof&&web)await p.screenshot({path:path+'02-diff.png'})
  await p.reload()
  await open(p)
  await say(p,undo)
  const restored=await storage(p)
  expect(restored.cues).toEqual(original.cues.map((c,i)=>i===5?{...c,version:c.version+2}:c))
  expect(await calls()).toHaveLength(0)
  expect(restored.agentTasks!.every(t=>!t.calls.length)).toBeTruthy()
  if(proof&&web){
    await p.screenshot({path:path+'03-undo.png'})
    await writeFile(path+'coffee.json',JSON.stringify(restored.agentTasks,null,2))
  }
  for(const [width,height] of [[1280,720],[1024,576],[390,844],[360,740]]){
    await p.setViewportSize({width,height})
    expect(await p.evaluate(()=>document.body.scrollWidth<=innerWidth)).toBeTruthy()
    await expect(p.getByLabel('助手指令')).toBeInViewport()
    if(proof&&web)await p.screenshot({path:'tmp/agent-size-'+width+'.png',fullPage:true})
  }
})
function editable(p:Project){
  for(const c of p.cues)c.locked=c.confirmed=false
}
test('T04, T09 · permissions, immutable draft, partial undo and export',async({page:p})=>{
  const {original,responses,calls}=await setup(p,data=>{
    editable(data)
    data.cues[1].locked=true
    data.cues[2].source='manual'
    data.cues[3].confirmed=true
    for(const c of data.cues.slice(4,6)){
      c.source='ai'
      c.ai={strategy:'B',model:'early',prompt:'B',runId:c.id,stale:[]}
      c.draft={ja:'元の訳',model:'early',runId:c.id}
    }
  })
  const ids=original.cues.map(c=>c.id)
  await responses(propose([ids[4],'粉の表面を軽くならす。'],[ids[5],'まずお湯を30g注ぎ、蒸らしは30秒。']))
  await say(p,'将第2至6句改为常体')
  await expect(answer(p)).toContainText('已锁定')
  await expect(answer(p)).toContainText('人工编辑')
  await expect(answer(p)).toContainText('已确认')
  expect(await calls()).toHaveLength(0)
  await send(p).click()
  await expect(answer(p)).toContainText('已采用 2 句')
  const now=await storage(p)
  expect(now.cues[4].draft).toEqual(original.cues[4].draft)
  expect(now.cues[4].ai?.strategy).toBe('agent')
  expect(now.cues.filter((_,n)=>n!==4&&n!==5)).toEqual(original.cues.filter((_,n)=>n!==4&&n!==5))
  const body=(await calls())[0]
  expect(JSON.parse(body.messages[1].content).targets.map((t:any)=>t.number)).toEqual([5,6])
  expect(JSON.stringify(body)).not.toMatch(/手冲咖啡入门|元の訳|同价位的厂商|expected|local-fixture|synthetic-agent-token/)
  await edit(p).fill('手で修正。')
  await button(p,'解锁').click()
  await say(p,undo)
  await expect(answer(p)).toContainText('已撤销 1 句 · 1 句冲突')
  const end=await storage(p)
  expect(end.cues[5].ja).toBe('手で修正。')
  expect(end.cues[4]).toEqual({...original.cues[4],version:original.cues[4].version+2})
  const download=p.waitForEvent('download')
  await button(p,'导出助手摘要').click()
  const trace=await readFile(await (await download).path(),'utf8')
  expect(trace).not.toMatch(/手で修正|焖蒸|手冲咖啡|粉の表面|local-fixture|synthetic-agent-token|messages/)
  expect(JSON.parse(trace)[0].calls[0].inputTokens).toBe(120)
  expect(JSON.stringify(end)).not.toMatch(/synthetic-agent-token|local-fixture|"messages"/)
})

test('T05 · no reference after switching projects or editing search hits',async({page:p})=>{
  const {calls}=await setup(p)
  await say(p,'找出 00:18 到 00:40 的字幕')
  await expect(answer(p)).toContainText('找到 6 处')
  await edit(p).fill('直しました。')
  await say(p,fix)
  await expect(answer(p)).toContainText('上轮结果已失效')
  await say(p,'查找包含“咖啡”的句子')
  await button(p,'导入视频 / 字幕').click()
  await p.getByLabel('选择中文 SRT').setInputFiles('examples/中文练习.srt')
  await button(p,'进入校对').click()
  await saved(p)
  await say(p,'把刚才那些精简一下')
  await expect(answer(p)).toContainText('当前项目没有可引用的结果')
  expect(await calls()).toHaveLength(0)
})
test('T06 · one approval, scoped context, second preview, cancel',async({page:p})=>{
  const {original,responses,calls,web}=await setup(p)
  await responses(reply({tool:'context',cueId:original.cues[5].id}))
  await button(p,'范围与邻句').click()
  await p.getByLabel('允许查阅目标前后各一句中文').check()
  await say(p,'把第6句改得更自然')
  await button(p,'查看实际请求正文').click()
  const dialog=p.locator('dialog')
  await expect(dialog).not.toContainText(original.cues[6].zh)
  const body=JSON.parse((await dialog.locator('pre').textContent())!)
  await button(p,'返回确认').click()
  await send(p).click()
  await expect(p.locator('.agent-approval')).toContainText('第 2 次请求')
  expect(await calls()).toEqual([body])
  await button(p,'查看实际请求正文').click()
  await expect(dialog).toContainText(original.cues[6].zh)
  await expect(dialog).not.toContainText(original.cues[6].ja)
  if(proof&&web)await p.screenshot({path:path+'04-tool-preview.png'})
  await button(p,'返回确认').click()
  await button(p,'取消').click()
  await expect(answer(p)).toContainText('已取消')
  expect((await storage(p)).cues).toEqual(original.cues)
  expect(await calls()).toHaveLength(1)
})
test('T07 · timeout, double click, retry with changed model and explicit new approval',async({page:p})=>{
  const {web,original,responses,calls}=await setup(p)
  await responses({status:408},reply({tool:'keep',ids:[original.cues[5].id],reason:'保留省略的主语'}))
  await say(p,'检查当前句的语义，只给建议。')
  await send(p).evaluate((b:HTMLButtonElement)=>{b.click();b.click()})
  await expect(p.locator('.agent-approval')).toContainText('服务超时')
  await button(p,'重试并重新预览').click()
  await expect(send(p)).toBeVisible()
  if(web)await connection(p,'replacement')
  else{
    await p.request.post('/fixture',{data:{model:'replacement'}})
    await button(p,'助手模型设置').click()
    await button(p,'完成设置').click()
  }
  await expect(p.locator('.agent-service')).toContainText('replacement')
  expect(await calls()).toHaveLength(1)
  await send(p).click()
  await expect(answer(p)).toContainText('已完成只读复核')
  expect((await calls()).map((b:any)=>b.model)).toEqual(['fixture-model','replacement'])
  expect((await storage(p)).agentTasks![0].calls).toHaveLength(2)
})
test('T08 · a late candidate cannot overwrite a manual edit',async({page:p})=>{
  const {original,responses,calls}=await setup(p)
  await responses({...propose([original.cues[5].id,'30g注ぎ、30秒蒸らします。']),delay:1})
  await say(p,'把当前句改得更自然')
  await send(p).click()
  await expect.poll(async()=> (await calls()).length).toBe(1)
  await edit(p).fill('手で直します。')
  await expect(answer(p)).toContainText('任务过期')
  expect((await storage(p)).cues[5]).toMatchObject({ja:'手で直します。',source:'manual',locked:true})
})
test('T10 · quoted keyword scope rejects a model writing another cue',async({page:p})=>{
  const {original,responses,calls}=await setup(p,editable)
  await responses(propose([original.cues[5].id,'30g注ぎ、30秒蒸らします。']))
  await say(p,'把包含“咖啡”的句子改得更自然')
  await send(p).click()
  await expect(answer(p)).toContainText('拒绝越界')
  const actual=JSON.parse((await calls())[0].messages[1].content)
  expect(actual.targets.map((t:any)=>t.number)).toEqual([2,4,5,7])
  expect((await storage(p)).cues).toEqual(original.cues)
})
test('T12 · failed save before approval dispatch, reload never runs the job',async({page:p})=>{
  const {web,calls,original}=await setup(p)
  await say(p,'把第6句改为常体')
  await expect(send(p)).toBeEnabled()
  if(web)await p.evaluate(()=>{IDBObjectStore.prototype.put=()=>{throw Error('模拟磁盘已满')}})
  else await p.route('**/api/projects/*',r=>r.request().method()==='PUT'?r.fulfill({status:507,json:{detail:'模拟磁盘已满'}}):r.continue())
  await send(p).click()
  await expect(answer(p)).toContainText('保存失败')
  expect(await calls()).toHaveLength(0)
  p.on('dialog',d=>d.accept())
  await p.reload()
  await p.unroute('**/api/projects/*')
  await open(p)
  await expect(answer(p)).toContainText('上次任务已中断')
  expect((await storage(p)).cues).toEqual(original.cues)
  expect(await calls()).toHaveLength(0)
})
test('time window · batch and second pass protect original quantities',async({page:p})=>{
  const {original,responses,calls,web}=await setup(p)
  const c=original.cues
  const proposals:[string,string][]=[
    [c[5].id,'お湯を30g注いで、20秒蒸らします。'],
    [c[6].id,'粉がふくらむまで、ちょっと待ってね。'],
    [c[7].id,'真ん中からゆっくり円を描いて注いでね。'],
    [c[8].id,'ペーパーに直接お湯をかけないでね。'],
    [c[9].id,'お湯の勢いは一定にね。'],
    [c[10].id,'120gくらいで、ちょっと待ってね。'],
  ]
  await responses(propose(...proposals.slice(0,5),[c[10].id,'ここで少し待ってね。']),propose(proposals[5]))
  await say(p,'把 00:18 到 00:40 之间的日译改得更口语，数字和单位别动')
  await send(p).click()
  await expect(p.locator('.agent-approval')).toContainText('回传工具结果')
  expect((await storage(p)).cues).toEqual(c)
  await send(p).click()
  await expect(answer(p)).toContainText('已采用 6 句')
  const reqs=(await calls()).map((b:any)=>JSON.parse(b.messages[1].content))
  expect(reqs[0].targets.map((x:any)=>x.number)).toEqual([6,7,8,9,10,11])
  expect(reqs[1].pendingIds).toEqual([c[10].id])
  expect(reqs[1].toolResults[0].results[5].errors.join()).toContain('数字与单位')
  const result=await storage(p)
  expect(result.cues.map(x=>[x.zh,x.start,x.end])).toEqual(c.map(x=>[x.zh,x.start,x.end]))
  expect(result.cues.slice(5,11).map(x=>x.ja)).toEqual(proposals.map(x=>x[1]))
  expect(result.cues.filter((_,i)=>i<5||i>10)).toEqual(c.filter((_,i)=>i<5||i>10))
  if(proof&&web)await writeFile(path+'batch-simulated.json',JSON.stringify(result.agentTasks,null,2))
  await p.reload()
  await open(p)
  await say(p,undo)
  expect((await storage(p)).cues.map(x=>x.ja)).toEqual(c.map(x=>x.ja))
})
for(const context of [true,false])test('C06 · tool result determines '+(context?'rewrite':'clarification'),async({page:p})=>{
  const item=JSON.parse(await readFile('tests/agent/cases.json','utf8')).cases[5]
  const {web,original,responses,calls}=await setup(p,d=>{
    Object.assign(d.cues[5],{zh:item.zh,ja:item.ja})
    d.cues[4].zh=item.before
    d.cues[6].zh=item.after
  })
  const id=original.cues[5].id
  const fixed='この製品は競争が激しすぎます。'
  await responses(reply({tool:'context',cueId:id}))
  if(context){
    await button(p,'范围与邻句').click()
    await p.getByLabel('允许查阅目标前后各一句中文').check()
  }
  await say(p,'请结合语境改写第6句')
  await send(p).click()
  await button(p,'查看实际请求正文').click()
  const data=JSON.parse(JSON.parse((await p.locator('dialog pre').textContent())!).messages[1].content)
  expect(data.targets[0].evidence.warnings).toEqual([])
  const info=data.toolResults[0].context
  expect(info.length).toBe(context?2:0)
  await button(p,'返回确认').click()
  const action=info.some((x:any)=>x.zh.includes('厂商'))?reply({tool:'propose',items:[{cueId:id,ja:fixed,reason:'相邻句提到厂商比配置、降价，卷指竞争激烈。'}]}):
    reply({tool:'clarify',question:'这里的卷指行业竞争吗？'})
  await responses(action)
  await send(p).click()
  if(!context){
    await expect(answer(p)).toContainText('行业竞争吗')
    expect((await storage(p)).cues[5].ja).toBe(item.ja)
    await button(p,'补充语境').click()
    await p.getByLabel('助手指令').fill('指同价位产品竞争激烈。')
    await button(p,'发送指令').click()
    await responses(propose([id,fixed]))
    await send(p).click()
  }
  await expect(answer(p)).toContainText('已采用 1 句')
  expect((await storage(p)).cues[5].ja).toBe(fixed)
  expect(JSON.stringify(await calls())).not.toContain(item.expected)
  if(proof&&web){
    await answer(p).locator('summary').click()
    await p.screenshot({path:path+(context?'05-context':'06-clarify')+'.png'})
    await writeFile(path+(context?'context':'clarify')+'-simulated.json',JSON.stringify((await storage(p)).agentTasks,null,2))
  }
})
test('read-only suggestions, rate limit and invalid response cannot commit',async({page:p})=>{
  const {original,responses,calls}=await setup(p)
  const id=original.cues[5].id
  await responses(propose([id,'30g注ぎ、30秒蒸らします。']),{status:429},{content:'not JSON'})
  await say(p,'检查第6句语义，只给建议，别改')
  await send(p).click()
  await expect(answer(p)).toContainText('建议译文')
  await say(p,'改写第6句')
  await send(p).click()
  await expect(p.locator('.agent-approval')).toContainText('限流')
  await button(p,'重试并重新预览').click()
  expect(await calls()).toHaveLength(2)
  await send(p).click()
  await expect(answer(p)).toContainText('返回结构异常')
  expect((await storage(p)).cues).toEqual(original.cues)
  expect(await calls()).toHaveLength(3)
})
for(const assisted of [false,true])test('paired workflow smoke · '+(assisted?'agent':'manual'),async({page:p})=>{
  // Identical built-in source and initial translation. Timings are for browser
  // automation including persistence, never human productivity estimates.
  await p.goto('./')
  const web=p.url().includes('/framelingo/')
  const start=performance.now()
  await openFixture(p)
  const original=await storage(p)
  const gold=[5,12]
  if(assisted){
    await open(p)
    await say(p,local)
    await say(p,'修正刚才那些数字不一致的字幕')
    await expect(answer(p)).toContainText('已采用 2 句')
  }
  for(const n of gold){
    await p.locator('article[data-index="'+n+'"] .timestamp').click()
    if(!assisted)await edit(p).fill(original.cues[n].ja.replace('20秒','30秒').replace('250g','225g'))
    await button(p,'确认并继续').click()
  }
  const after=await storage(p)
  const elapsedMs=Math.round(performance.now()-start)
  const changed=after.cues.flatMap((c,i)=>c.ja!==original.cues[i].ja?[i]:[])
  expect(changed).toEqual(gold)
  expect(gold.every(n=>after.cues[n].confirmed&&after.cues[n].locked)).toBe(true)
  expect(after.cues[5].ja).toBe('まずお湯を30g注ぎ、30秒蒸らします。')
  expect(after.cues[12].ja).toBe('今度は合計225gになるまで注ぎます。')
  const report={type:'内置开发样片 · Playwright 脚本，含等待与保存',mode:assisted?'agent':'manual',
    elapsedMs,targetNumbers:[6,13],actualNumbers:changed.map(i=>i+1),outOfScope:changed.filter(i=>!gold.includes(i)).length,
    requested:after.agentTasks?.flatMap(t=>t.calls).length||0,corrections:2,confirmedByScript:2}
  if(proof)await writeFile(path+(web?'web-':'windows-')+report.mode+'.json',JSON.stringify(report,null,2))
})
test('cancel an active request, ignore late reply and preserve approval boundary',async({page:p})=>{
  const {original,responses,calls}=await setup(p)
  await responses({...propose([original.cues[5].id,'30g注ぎ、30秒蒸らします。']),delay:.65})
  await say(p,'改写当前句')
  await send(p).click()
  await expect.poll(async()=> (await calls()).length).toBe(1)
  await button(p,'取消任务').click()
  await expect(answer(p)).toContainText('已取消')
  await saved(p)
  await p.reload()
  await open(p)
  await p.waitForTimeout(700)
  expect((await storage(p)).cues).toEqual(original.cues)
  expect(await calls()).toHaveLength(1)
})
test('ordinary fill queue also pauses before request two',async({page:p})=>{
  const {web}=await setup(p,d=>{
    for(const i of [5,6])Object.assign(d.cues[i],{ja:'',source:'empty'})
  })
  if(web){
    await p.unroute('**/chat/completions')
    await p.route('**/chat/completions',r=>r.fulfill({json:{choices:[{finish_reason:'stop',
      message:{content:JSON.stringify({id:6,ja:'一つ目。'})}}]}}))
  }
  let sent=0
  p.on('request',r=>{if(r.url().endsWith('/run')||r.url().endsWith('/chat/completions'))sent++})
  await button(p,'AI 翻译').click()
  await p.getByLabel('逐句确认').check()
  await button(p,'预览发送内容').click()
  await button(p,'确认发送 1 句').click()
  await expect(p.getByText('确认下一次请求')).toBeVisible()
  expect(sent).toBe(1)
  await button(p,'取消后续翻译').click()
  await expect(p.locator('.job-bar')).toContainText('已取消')
  expect((await storage(p)).cues[6].ja).toBe('')
  expect(sent).toBe(1)
})
test('UX01 · home launch, targeted local correction, history, reversal and draft continuity',async({page:p})=>{
  await p.goto('./')
  await openFixture(p)
  await button(p,'返回项目首页').click()
  await button(p,'剪辑助手').click()
  const choice=p.getByLabel('助手使用的项目')
  await p.getByLabel('视频问题或修改要求').fill('检查数字差异')
  await button(p,'预览请求').click()
  await expect(answer(p)).toContainText('找到 2 处')
  const before=await storage(p)
  expect(before.agentTasks).toHaveLength(1)
  await button(p,'修正第 6 句').click()
  await expect(answer(p).locator('.agent-new')).toContainText('30秒')
  await expect(answer(p).locator('.agent-old')).toContainText('20秒')
  await button(p,'撤销本次').click()
  const after=await storage(p)
  expect(after.cues.map(c=>c.ja)).toEqual(before.cues.map(c=>c.ja))
  expect(after.agentTasks?.flatMap(t=>t.calls)).toEqual([])
  await button(p,'任务历史').click()
  await p.locator('.task-history button').last().click()
  await expect(p.locator('.agent-turn').first()).toBeInViewport()
  await p.getByLabel('助手指令').fill('精简第6句')
  await button(p,'收起助手').click()
  await button(p,'剪辑助手').click()
  await expect(p.getByLabel('助手指令')).toHaveValue('精简第6句')
  await button(p,'返回项目首页').click()
  await button(p,'剪辑助手').click()
  await expect(choice).toHaveValue(before.id)
  await button(p,'打开对话').click()
  await expect(p).toHaveURL(new RegExp('#edit/'+before.id+'$'))
  expect((await storage(p)).id).toBe(before.id)
  await expect(p.locator('.agent-turn')).toHaveCount(3)
  await expect(p.getByLabel('助手指令')).toHaveValue('')
})
test('UX02 · keyword, range and time tasks never trigger irrelevant correction chips',async({page:p})=>{
  const {original,calls}=await setup(p,undefined,false)
  await say(p,'查找包含“咖啡”的字幕')
  await expect(answer(p)).toContainText('找到')
  await expect(p.locator('.agent-chips button:visible')).toHaveCount(0)
  await say(p,'查找第6到第7句')
  await expect(answer(p)).toContainText('找到 2 处')
  await say(p,'查找 00:18 到 00:40 的字幕')
  await expect(answer(p)).toContainText('找到 6 处')
  await expect(p.locator('.agent-chips button:visible')).toHaveCount(0)
  expect((await storage(p)).cues).toEqual(original.cues)
  expect(await calls()).toHaveLength(0)
})
test('UX03 · guided polish previews exact targets and skips protected cues, review stays read-only',async({page:p})=>{
  const {original,calls,responses}=await setup(p)
  await p.getByLabel('助手指令').fill('精简第5到第7句的日译')
  await expect(p.locator('.compose-status')).toContainText('AI 改写 2 句 · 跳过 1 句')
  await button(p,'发送指令').click()
  await expect(answer(p)).toContainText('已确认')
  await button(p,'查看实际请求正文').click()
  const data=JSON.parse(JSON.parse((await p.locator('dialog pre').textContent())!).messages[1].content)
  expect(data.targets.map((v:any)=>v.number)).toEqual([6,7])
  expect(data.goal).toContain('精简')
  await button(p,'返回确认').click()
  await button(p,'收起助手').click()
  await expect(button(p,'剪辑助手')).toContainText('待确认')
  await button(p,'剪辑助手').click()
  await button(p,'取消').click()
  expect(await calls()).toHaveLength(0)
  await say(p,'检查当前句的语义，只给建议')
  await responses(propose([original.cues[5].id,'30g注ぎ、30秒蒸らします。']))
  await send(p).click()
  await expect(answer(p)).toContainText('已完成只读复核')
  expect((await storage(p)).cues).toEqual(original.cues)
  expect(await calls()).toHaveLength(1)
})
test('UX04 · free text and visual selection share the same limit and editable target count',async({page:p})=>{
  const {original,calls}=await setup(p)
  await button(p,'范围与邻句').click()
  await p.getByLabel('限制选区').check()
  await p.getByLabel('选区起始句').fill('5')
  await p.getByLabel('选区结束句').fill('7')
  await p.getByLabel('助手指令').fill('将第4至9句改为常体')
  await expect(p.locator('.compose-status')).toContainText('AI 改写 2 句 · 跳过 1 句')
  await button(p,'发送指令').click()
  await expect(send(p)).toBeVisible()
  await expect(answer(p)).toContainText('已选 3 句')
  await button(p,'取消').click()
  expect((await storage(p)).cues).toEqual(original.cues)
  expect(await calls()).toHaveLength(0)
})
test('UX05 · a narrow desktop keeps the editor and active task visible when toggling the panel',async({page:p})=>{
  await p.setViewportSize({width:901,height:720})
  await p.goto('./')
  await openFixture(p)
  await saved(p)
  await edit(p).fill('少しずつお湯を注ぎ、蒸らしは30秒にします。'.repeat(2))
  await button(p,'剪辑助手').click()
  await expect.poll(()=>edit(p).evaluate(el=>el.scrollHeight<=el.clientHeight+2)).toBe(true)
  await expect(button(p,'精简全片字幕')).toBeInViewport()
  await expect(p.getByLabel('助手指令')).toBeInViewport()
  expect(await p.locator('.player').evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)
  for(const [width,height] of [[1024,576],[390,844],[320,640]]){
    await p.setViewportSize({width,height})
    await expect(button(p,'总结视频')).toBeInViewport()
    await expect(button(p,'精简全片字幕')).toBeInViewport()
    await expect(p.getByLabel('助手指令')).toBeInViewport()
    expect(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
  }
})
test('UX06 · the launcher reuses the selected project and previews free text before any model operation',async({page:p})=>{
  const {original,calls}=await setup(p,undefined,false)
  await button(p,'返回项目首页').click()
  await button(p,'剪辑助手').click()
  await expect(p.getByLabel('助手使用的项目')).toHaveValue(original.id)
  await p.getByLabel('视频问题或修改要求').fill('把 00:18 到 00:40 的日译改得口语一些')
  await button(p,'预览请求').click()
  await expect(p).toHaveURL(new RegExp('#edit/'+original.id+'$'))
  await expect(p.locator('.agent-approval')).toContainText('第 6、7、8、9、10、11 句')
  if(p.url().includes('/framelingo/'))await expect(button(p,'配置模型')).toBeEnabled()
  await button(p,'取消').click()
  await say(p,'精简 00:18 到 00:25 的日译')
  await expect(p.locator('.agent-approval')).toContainText('第 6、7 句')
  await button(p,'取消').click()
  expect(await calls()).toHaveLength(0)
  expect((await storage(p)).cues).toEqual(original.cues)
})

test('UX07 · replay waits for video metadata and keeps the last uncanceled target',async({page:p})=>{
  let ready!:()=>void
  const hold=new Promise<void>(r=>{ready=r})
  await p.route('**/demo.mp4',async route=>{await hold;await route.continue()})
  try{
    await setup(p,undefined,false)
    await say(p,'检查数字差异')
    const results=answer(p).locator('.agent-result button')
    await results.first().click()
    await button(p,'取消等待回放').click()
    await expect(button(p,'播放')).toBeVisible()
    await results.first().click()
    await results.last().click()
    await expect(button(p,'取消等待回放')).toBeVisible()
    ready()
    const video=p.locator('video')
    await expect(video).toHaveJSProperty('paused',false)
    await expect.poll(()=>video.evaluate((e:HTMLVideoElement)=>e.currentTime)).toBeGreaterThanOrEqual(46)
    await button(p,'暂停').click()
    await expect(edit(p)).toHaveValue(/250g/)
  }finally{ready()}
})

test('one confirmation translates 17 blanks in two batches, preserving the existing line',async({page:p})=>{
  const {calls,responses,original}=await setup(p,d=>d.cues.forEach((c,i)=>{
    if(i!==3)Object.assign(c,{ja:'',locked:false,confirmed:false,source:'empty'})
  }))
  const items=original.cues.flatMap((_,i)=>i===3?[]:[{id:i+1,ja:'訳文'+(i+1)}])
  await responses(reply({items:items.slice(0,16)}),reply({items:items.slice(16)}))
  await p.getByLabel('助手指令').fill('帮我把全部字幕一次性翻译成日文')
  await button(p,'发送指令').click()
  await button(p,'预览发送内容').click()
  await expect(p.locator('.review-title')).toContainText('17 句 · 2 批')
  await button(p,'下个请求').click()
  await expect(p.locator('.batch-preview')).toContainText('第 18 句')
  expect(await calls()).toHaveLength(0)
  await button(p,'确认翻译 17 句').click()
  await expect(p.locator('.job-bar')).toContainText('已填入 17 句')
  const result=await storage(p)
  expect(result.cues[3]).toEqual(original.cues[3])
  for(const item of items)expect(result.cues[item.id-1].ja).toBe(item.ja)
  const sent=await calls()
  expect(sent).toHaveLength(2)
  expect(sent.flatMap((body:any)=>JSON.parse(body.messages[1].content).items.map((r:any)=>r.id))).toEqual(items.map(r=>r.id))
  expect(result.attempts?.length).toBe(17)
})
test('batch rejects wrong IDs and supports a retry without touching existing text',async({page:p})=>{
  const {responses,original}=await setup(p,d=>{
    for(const i of [5,7])Object.assign(d.cues[i],{ja:'',locked:false,confirmed:false,source:'empty'})
  })
  await responses(reply({items:[{id:6,ja:'一'},{id:7,ja:'二'}]}),reply({items:[{id:6,ja:'一'},{id:8,ja:'二'}]}))
  await button(p,'AI 翻译').click()
  await button(p,'预览发送内容').click()
  await button(p,'确认翻译 2 句').click()
  await expect(p.locator('.job-bar')).toContainText('编号不符')
  expect((await storage(p)).cues).toEqual(original.cues)
  await button(p,'只重试失败的 2 句').click()
  await button(p,'预览发送内容').click()
  await button(p,'确认翻译 2 句').click()
  await expect(p.locator('.job-bar')).toContainText('已填入 2 句')
})
test('cancel an in-flight full translation and discard a late answer',async({page:p})=>{
  const {responses,original,calls}=await setup(p,d=>d.cues.forEach(c=>Object.assign(c,{ja:'',locked:false,confirmed:false,source:'empty'})))
  await responses(reply({items:original.cues.slice(0,16).map((_,i)=>({id:i+1,ja:'遅い'}))},1))
  await button(p,'AI 翻译').click()
  await button(p,'预览发送内容').click()
  await button(p,'确认翻译 18 句').click()
  await expect.poll(async()=> (await calls()).length).toBe(1)
  await button(p,'取消翻译').click()
  await expect(p.locator('.job-bar')).toContainText('已取消')
  await p.waitForTimeout(1100)
  expect(await calls()).toHaveLength(1)
  expect((await storage(p)).cues).toEqual(original.cues)
})
test('ask, follow up within the same range, reject attempted writing in chat',async({page:p})=>{
  const {responses,original,calls}=await setup(p)
  await responses(reply({tool:'answer',text:'这里的蒸らす指焖蒸。'}),reply({tool:'answer',text:'可以说少し蒸らす。'}),propose([original.cues[5].id,'注ぐ']))
  await say(p,'第六句为什么用这个词？')
  await send(p).click()
  await expect(answer(p)).toContainText('这里的蒸らす')
  await say(p,'那换一种说法呢？')
  await expect(p.locator('.agent-approval')).toContainText('上一轮问答')
  await send(p).click()
  await expect(answer(p)).toContainText('可以说')
  expect(JSON.parse((await calls())[1].messages[1].content).prior.answer).toContain('焖蒸')
  await say(p,'再举一个例子')
  await send(p).click()
  await expect(answer(p)).toContainText('问答仅支持')
  expect((await storage(p)).cues).toEqual(original.cues)
})
test('simplified copy keeps the original project and translation',async({page:p})=>{
  const {original}=await setup(p,d=>{d.cues[5].zh='滬蘇湖高鐵開通運營'},false)
  const old=p.url()
  await button(p,'项目工具').click()
  await button(p,'转为简体').click()
  await expect(p.locator('dialog')).toContainText('沪苏湖高铁开通运营')
  await button(p,'创建简体副本').click()
  await expect(p).not.toHaveURL(old)
  const copy=await storage(p)
  expect(copy.cues[5].zh).toBe('沪苏湖高铁开通运营')
  expect(copy.cues[5].ja).toBe(original.cues[5].ja)
  await p.goto(old)
  await p.reload()
  expect((await storage(p)).cues[5].zh).toBe('滬蘇湖高鐵開通運營')
})

test('older recordings show simplified source text without overwriting edits or approved translations',async({page:p})=>{
  await p.goto('./')
  await openFixture(p)
  const project=await storage(p)
  project.asr={engine:'fixture',model:'test',device:'CPU',at:new Date().toISOString(),
    audioMs:72000,extractMs:10,loadMs:20,recognitionMs:100,totalMs:130}
  project.selected=0
  const [a,b]=project.cues
  a.zh='滬蘇湖高鐵開通運營'
  a.original={zh:a.zh,start:a.start,end:a.end}
  b.original={zh:'高鐵',start:b.start,end:b.end}
  b.zh='使用者手改的繁體字'
  await storage(p,project)
  await p.reload()
  await expect(p.locator('.selected .chinese')).toHaveText('沪苏湖高铁开通运营')
  await expect(p.locator('.chinese').nth(1)).toHaveText(b.zh)
  await expect(edit(p)).toHaveValue(a.ja)
  await expect(button(p,'撤销确认')).toBeVisible()
  await button(p,'修改原文').click()
  await expect(p.getByLabel('中文原文',{exact:true})).toHaveValue('沪苏湖高铁开通运营')
  await p.locator('.original summary').click()
  await expect(p.locator('.original details')).toContainText(a.zh)
  await button(p,'取消').click()
  await p.locator('article').nth(1).locator('.timestamp').click()
  await saved(p)
  const reopened=await storage(p)
  expect(reopened.cues[0]).toMatchObject({zh:'沪苏湖高铁开通运营',ja:a.ja,locked:true,confirmed:true,
    original:{zh:'沪苏湖高铁开通运营',rawZh:a.zh}})
  expect(reopened.cues[1].zh).toEqual(b.zh)
})

test('原字幕优化 previews broken clauses locally, protects translations and can be undone',async({page:p})=>{
  const first='上海虹桥至湖州站最快55分钟可达轨道上的长三角再'
  const {calls,original}=await setup(p,project=>{
    project.selected=0
    for(const [i,zh] of [first,'添新动脉。','纹旅消费3.5元。'].entries()){
      Object.assign(project.cues[i],{zh,ja:'',locked:false,confirmed:false,source:'empty',changed:false,
        start:[0,5200,6700][i],end:[5200,6600,8500][i]})
    }
    project.preferences!.terms.push({zh:'文旅',ja:'文化観光',variants:[]})
  },false)
  await p.getByLabel('助手指令').fill('原字幕优化')
  await button(p,'发送指令').click()
  const dlg=p.getByRole('dialog',{name:'原字幕优化'})
  await expect(dlg).toBeVisible()
  const lines=dlg.locator('input')
  await expect(lines.nth(0)).toHaveValue('上海虹桥至湖州站最快55分钟可达')
  await expect(lines.nth(1)).toHaveValue('轨道上的长三角再添新动脉')
  await expect(lines.nth(2)).toHaveValue('纹旅消费3.5元')
  await dlg.locator('.sound-check').first().click()
  await expect(lines.nth(2)).toHaveValue('文旅消费3.5元')
  await dlg.getByRole('button',{name:'取消'}).click()
  expect((await storage(p)).cues[0].zh).toBe(first)
  await p.getByLabel('助手指令').fill('优化原字幕')
  await button(p,'发送指令').click()
  await lines.nth(2).fill('文旅票价3.5元。')
  await button(p,'应用优化').click()
  const after=await storage(p)
  expect(after.cues[1].zh).toBe('轨道上的长三角再添新动脉')
  expect(after.cues[2].zh).toBe('文旅票价3.5元')
  expect(after.cues[0].end).toBe(after.cues[1].start)
  expect(after.cues[1].end).toBe(6600)
  expect(after.cues[3]).toEqual(original.cues[3])
  await button(p,'撤销断句').click()
  expect((await storage(p)).cues[0].zh).toBe(first)
  expect(await calls()).toHaveLength(0)
})

test('video dialogue · open questions see the whole transcript, frames are sampled only for approved requests',async({page:p})=>{
  const {calls,responses,original}=await setup(p)
  await responses(reply({tool:'answer',text:'先准备滤纸，再分次注水。'}),reply({tool:'answer',text:'抽帧中有咖啡壶。'}))
  await say(p,'用三句话总结视频，再给几个适合发到社交平台的标题。')
  await expect(p.locator('.agent-approval')).toContainText('第 1–18 句')
  await expect(p.locator('.frame-strip')).toHaveCount(0)
  await send(p).click()
  await expect(answer(p)).toContainText('先准备滤纸')
  const text=JSON.parse((await calls())[0].messages[1].content)
  expect(text.targets).toHaveLength(18)
  expect(text.targets.at(-1)).toMatchObject({number:18,startMs:67000,endMs:72000})
  await say(p,'从画面看，桌上用了什么器具？')
  await expect(p.locator('.frame-strip img')).toHaveCount(8)
  expect(await calls()).toHaveLength(1)
  await expect(p.locator('.player video')).toHaveJSProperty('currentTime',18)
  await send(p).click()
  await expect(answer(p)).toContainText('抽帧中有咖啡壶')
  const parts=(await calls())[1].messages[1].content
  expect(JSON.parse(parts[0].text).frameTimesMs).toHaveLength(8)
  expect(parts.slice(1).every((x:any)=>x.image_url.url.startsWith('data:image/jpeg;base64,'))).toBe(true)
  const end=await storage(p)
  expect(end.cues).toEqual(original.cues)
  expect(JSON.stringify(end)).not.toContain('data:image')
})

test('video dialogue · preview and undo whole-film Chinese and Japanese edits across 65 cues',async({page:p})=>{
  const {responses,calls,original}=await setup(p,data=>{
    data.cues=Array.from({length:65},(_,i)=>({...data.cues[0],id:crypto.randomUUID(),
      zh:'嗯，欢迎回来。',ja:'',start:i*1000,end:i*1000+900,confirmed:false,locked:false,source:'empty'}))
  })
  const changes=original.cues.map((_,i)=>({number:i+1,zh:'欢迎回来。',ja:'おかえりなさい。'}))
  const patch=(items:typeof changes)=>reply({tool:'edit',text:'移除语气词并补全日译。',items})
  await responses(patch(changes.slice(0,40)),patch(changes.slice(40)))
  await say(p,'去掉整个视频中文字幕里的语气词，并补全日译。')
  await expect(p.locator('.agent-approval')).toContainText('第 1 / 2 批')
  await send(p).click()
  await expect(p.locator('.agent-approval')).toContainText('第 2 / 2 批')
  expect((await storage(p)).cues).toEqual(original.cues)
  await send(p).click()
  await expect(p.locator('.draft-preview .agent-result')).toHaveCount(65)
  expect((await storage(p)).cues).toEqual(original.cues)
  await button(p,'应用 65 句修改').click()
  await expect(answer(p)).toContainText('已采用 65 句')
  const end=await storage(p)
  expect(end.cues.every(c=>c.zh==='欢迎回来。'&&c.ja==='おかえりなさい。')).toBe(true)
  expect(await calls()).toHaveLength(2)
  await p.reload()
  await open(p)
  await button(p,'撤销本次').click()
  await expect(answer(p)).toContainText('已撤销 65 句')
  expect((await storage(p)).cues).toEqual(original.cues.map(c=>({...c,version:c.version+2})))
})

test('video dialogue · discarded and stale drafts never overwrite a manual change',async({page:p})=>{
  const {responses,original}=await setup(p)
  const draft=reply({tool:'edit',text:'修改中文',items:[{number:6,zh:'焖蒸需要30秒。'}]})
  await responses(draft,draft)
  for(const discard of [true,false]){
    await say(p,'帮我统一全片中文的术语表达')
    await send(p).click()
    await expect(button(p,'应用 1 句修改')).toBeVisible()
    if(discard)await button(p,'放弃修改').click()
    else{
      await edit(p).fill('手動の内容')
      await button(p,'结束任务').click()
    }
    expect((await storage(p)).cues[5].zh).toEqual(original.cues[5].zh)
  }
  expect((await storage(p)).cues[5].ja).toBe('手動の内容')
})

test('video dialogue · exact frame in a subtitle gap and switching a later request to text only',async({page:p})=>{
  const {calls,responses}=await setup(p,data=>{data.cues[5].start=19000})
  const answerOnly=reply({tool:'answer',text:'画面内容已核对。'})
  await responses(answerOnly,answerOnly)
  await say(p,'00:18 的画面里有什么？')
  await expect(p.locator('.frame-strip img')).toHaveCount(1)
  await expect(p.locator('.agent-approval')).toContainText('指定时间没有字幕')
  await send(p).click()
  await expect(answer(p)).toContainText('画面内容已核对')
  const first=JSON.parse((await calls())[0].messages[1].content[0].text)
  expect(first.frameTimesMs).toEqual([18000])
  expect(first.targets).toHaveLength(0)
  await say(p,'根据画面和字幕分析整段视频')
  await expect(p.locator('.frame-strip img')).toHaveCount(8)
  await button(p,'仅用字幕').click()
  await expect(p.locator('.agent-approval')).toContainText('只发送文字')
  expect(await calls()).toHaveLength(1)
  await send(p).click()
  await expect.poll(async()=>(await calls()).length).toBe(2)
  const second=JSON.parse((await calls())[1].messages[1].content)
  expect(second.targets).toHaveLength(18)
  expect(second.frameTimesMs).toBeUndefined()
})
