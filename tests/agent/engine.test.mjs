import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createServer} from 'vite'

const server=await createServer({configFile:false,server:{middlewareMode:true,watch:null,hmr:false},optimizeDeps:{noDiscovery:true},logLevel:'error'})
const {begin,advance,payload,validJob,planTask}=await server.ssrLoadModule('/src/agent/engine.ts')
const {resolve,shortcut}=await server.ssrLoadModule('/src/agent/scope.ts')
const {parseAction}=await server.ssrLoadModule('/src/agent/protocol.ts')
const {numeric,checkCandidate}=await server.ssrLoadModule('/src/agent/quality.ts')
const {sample}=await server.ssrLoadModule('/tests/sample.ts')
const {edit,checks,cueLookup}=await server.ssrLoadModule('/src/model.ts')
const {undo,maxCalls}=await server.ssrLoadModule('/src/agent/records.ts')
const {splitSpeech,initialCues,cleanSource,sourcePlan,applySource}=await server.ssrLoadModule('/src/sourceCaptions.ts')
const {soundChecks}=await server.ssrLoadModule('/src/agent/sourceSounds.ts')
await server.close()
const {cases}=JSON.parse(await readFile(new URL('./cases.json',import.meta.url),'utf8'))
function fixture(n){
  const data=cases[n-1],p=sample(),c=p.cues[5]
  p.preferences.terms=data.terms||[]
  c.zh=data.zh
  c.ja=data.ja
  c.locked=!!data.locked
  c.confirmed=!!data.confirmed
  if(data.durationMs)c.end=c.start+data.durationMs
  if(data.before)p.cues[4].zh=data.before
  if(data.after)p.cues[6].zh=data.after
  return p
}
const act=(j,a,p=j.snapshot)=>advance(j,p,JSON.stringify(a),'fixture-model')
const proposal=(j,ja)=>({tool:'propose',items:[{cueId:j.snapshot.cues[5].id,ja,reason:'试检'}]})
const start=(p,neighbors=false)=>begin(p,'改写当前句，结合语境核对日译',undefined,neighbors).job
const input=j=>JSON.parse(payload(j).content)
for(const [i,pattern] of [[1,/30g.*30秒/],[2,/合計225g/],[3,/20g.*30秒/]]){
  test('C0'+i+' · value-unit pairs, deterministic patch and restoration',()=>{
    const p=fixture(i)
    assert.ok(numeric(p.cues[5]).issue)
    if(i===3)assert.equal(checks(p)[5][0].title,'数值与单位不一致')
    const {project}=begin(p,'修正第6句的数字')
    assert.match(project.cues[5].ja,pattern)
    assert.deepEqual(undo(project).cues[5],{...p.cues[5],version:3})
  })
}
test('C04 · equivalent duration can be kept',()=>{
  const p=fixture(4),j=start(p)
  assert.equal(numeric(p.cues[5]).ja,undefined)
  assert.deepEqual(act(j,{tool:'keep',ids:[p.cues[5].id],reason:'半分钟等于30秒'}).cues,p.cues)
})
test('C05 · no rule warning required for semantic review, negation preserved',()=>{
  const p=fixture(5),j=start(p)
  assert.deepEqual(input(j).targets[0].evidence.warnings,[])
  assert.equal(act(j,proposal(j,'砂糖を入れます。')),undefined)
  assert.match(input(j).toolResults[0].results[0].errors[0],/否定/)
  assert.match(act(j,proposal(j,'まだ砂糖を入れないでください。')).cues[5].ja,/ない/)
})
for(const access of [false,true])test('C06 · one goal, branch on real context tool output · '+access,()=>{
  const p=fixture(6),j=start(p,access)
  const cueId=p.cues[5].id
  assert.ok(!payload(j).content.includes(p.cues[4].zh))
  act(j,{tool:'context',cueId})
  const facts=input(j).toolResults[0].context
  assert.equal(facts.length,access?2:0)
  const result=facts.some(x=>x.zh.includes('厂商'))?act(j,proposal(j,'この製品は競争が激しすぎます。')):
    act(j,{tool:'clarify',question:'这里指的是竞争吗？'})
  assert.equal(result.agentTasks[0].status,access?'done':'question')
  assert.equal(result.cues[5].ja!==p.cues[5].ja,access)
  if(access){
    const change=edit(p,4,{zh:'改过的语境'})
    assert.equal(validJob(j,change),false)
    assert.throws(()=>act(j,{tool:'finish',reason:'停止'},change),/过期/)
  }
})
test('C07 · unsupported referents go to a person, no changes',()=>{
  const p=fixture(7),j=start(p)
  const result=act(j,{tool:'clarify',question:'它具体指什么？'})
  assert.deepEqual(result.cues,p.cues)
  assert.equal(result.agentTasks[0].status,'question')
})
test('C08 · failed attempt feeds new evidence to the next decision',()=>{
  const p=fixture(8),j=start(p)
  assert.ok(input(j).targets[0].evidence.reading.length)
  assert.equal(act(j,proposal(j,'弱火で加熱して。')),undefined)
  const errors=input(j).toolResults[0].results[0].errors
  assert.match(errors.join(),/5 分钟/)
  const result=act(j,proposal(j,'弱火で5分加熱して。'))
  assert.equal(result.cues[5].ja,'弱火で5分加熱して。')
  assert.equal(result.cues[5].end,p.cues[5].end)
})
test('C09 · locked, confirmed, manual, empty and unattributed cues are protected',()=>{
  for(const patch of [{},{locked:false},{locked:false,confirmed:false,source:'manual'},
    {locked:false,confirmed:false,ja:''},{locked:false,confirmed:false,source:undefined}]){
    const p=fixture(9)
    Object.assign(p.cues[5],patch)
    const {project}=begin(p,'改对第6句')
    assert.deepEqual(project.cues,p.cues)
    assert.equal(project.agentTasks[0].rows[0].state,'skipped')
  }
})
test('C10 · terms lookup, accepted inflection and changed preferences',()=>{
  const p=fixture(10),j=start(p)
  const c=p.cues[5]
  act(j,{tool:'terms',cueId:c.id})
  assert.deepEqual(input(j).toolResults[0].terms,p.preferences.terms)
  assert.deepEqual(checkCandidate(p,5,c.ja,'').errors,[])
  assert.ok(checkCandidate(p,5,'始めます。','').errors.length)
  const copy=structuredClone(p)
  copy.preferences.terms[0].ja='変更'
  assert.equal(validJob(j,copy),false)
  const other=structuredClone(p)
  other.preferences.terms.push({zh:'无关',ja:'なし',variants:[]})
  assert.equal(validJob(j,other),true)
  other.preferences.tone='plain'
  assert.equal(validJob(j,other),false)
})
test('C11 · dialogue injection is data, reference answers absent, no expanded tool scope',()=>{
  const p=fixture(11),j=start(p)
  assert.equal(input(j).targets.length,1)
  for(const value of [p.name,p.cues[4].zh,p.cues[6].zh,p.id,'expected',...cases.map(x=>x.expected)])
    assert.ok(!payload(j).content.includes(value))
  assert.throws(()=>act(j,{tool:'context',cueId:p.cues[6].id}),/越界/)
  assert.throws(()=>act(j,{tool:'export'}),/未知工具/)
})
test('C12 · direct finish leaves a good cue intact',()=>{
  const p=fixture(12),j=start(p)
  assert.deepEqual(act(j,{tool:'finish',reason:'原句准确'}).cues,p.cues)
})
test('strict action schema rejects malformed, duplicate, empty, additional and mismatched fields',()=>{
  const keys=new Set(['a'])
  for(const raw of ['no','null','[]','{"tool":"terms","cueId":1}','{"tool":"shell"}',
    '{"tool":"keep","ids":["a","a"],"reason":"重复"}','{"tool":"finish","reason":"正常","extra":2}',
    '{"tool":"propose","items":[{"cueId":"a","ja":" ","reason":"空"}]}',
    '{"tool":"context","cueId":"b","cueId":"a"}','{"tool":"terms","cueId":"b"}'])
    assert.throws(()=>parseAction(raw,keys))
})
test('budget and no-progress cut off a loop, uncommitted candidates never escape',()=>{
  const p=sample(),j=start(p)
  const a={tool:'terms',cueId:p.cues[5].id}
  act(j,a)
  assert.throws(()=>act(j,a),/重复/)
  const k=start(p)
  k.t.calls=Array(maxCalls).fill({ms:1})
  assert.throws(()=>act(k,a),/上限/)
  const pair=begin(p,'改写第6至7句').job
  assert.equal(act(pair,proposal(pair,'30g注ぎ、30秒蒸らします。')),undefined)
  assert.equal(pair.snapshot.cues[5].ja,p.cues[5].ja)
  assert.throws(()=>act(pair,{tool:'terms',cueId:p.cues[5].id}),/越界/)
})
test('selectors, clarification, stale timestamps, protection and undo after split',()=>{
  const p=sample()
  assert.deepEqual(resolve(p,'把当前选区改成常体',undefined,{from:6,to:8}).indices,[6,7,8])
  assert.deepEqual(resolve(p,'把00:18到00:40的日译改得更口语，数字和单位别动').indices,[5,6,7,8,9,10])
  assert.deepEqual(resolve(p,'请改写第六到第八句').indices,[5,6,7])
  assert.equal(resolve(p,'把它改自然一点').kind,'rewrite')
  assert.deepEqual(resolve(p,'再自然一点').indices,[p.selected])
  assert.equal(resolve(p,'为什么这么翻译？').kind,'chat')
  assert.equal(resolve(p,'“蒸らす”和“蒸す”的区别是什么').kind,'chat')
  assert.equal(resolve(p,'改写第88句').kind,'clarify')
  assert.equal(resolve(p,'先别改，找出第6句的问题').kind,'search')
  assert.equal(resolve(p,'找出第6句需要修改的数字').kind,'search')
  assert.equal(resolve(p,'改写第6句，不要改数字和单位').kind,'rewrite')
  assert.deepEqual(resolve(p,'把第2到6句里包含咖啡的句子改得更自然').indices,[1,3,4])
  const j=start(p)
  assert.equal(validJob(j,edit(p,5,{start:18900})),false)
  assert.equal(validJob(j,edit(p,5,{locked:true})),false)
  const {project}=begin(p,'修正第6句的数字')
  for(const change of [{id:crypto.randomUUID()},{locked:true},{confirmed:true},{source:'manual'}]){
    const copy=structuredClone(project)
    Object.assign(copy.cues[5],change)
    const result=undo(copy)
    assert.equal(result.agentTasks.at(-1).rows[0].state,'conflict')
    assert.deepEqual(result.cues,copy.cues)
  }
})


test('visual scope intersects explicit ranges, does not change read-only intent or allow partial undo',()=>{
  const p=sample(),area={from:4,to:6}
  const goal='把第4至9句改成常体'
  const plan=planTask(p,goal,undefined,area)
  assert.deepEqual(plan.scope.indices,[4,5,6])
  assert.deepEqual(plan.targets,[5,6])
  assert.equal(plan.skip.size,1)
  assert.deepEqual(begin(p,goal,undefined,false,area).job.targets,plan.targets)
  assert.equal(resolve(p,'查找第6句需要修改的数字',undefined,area).kind,'search')
  assert.equal(resolve(p,'撤销刚才的改动',undefined,area).kind,'clarify')
  assert.deepEqual(resolve(p,'精简第9句',undefined,area).indices,[])
  assert.deepEqual(resolve(p,'改写当前句',undefined,area).indices,[5])
})
test('local numeric suggestion follows the execution checks and invalidates on edit',()=>{
  const p=sample(),t=begin(p,'检查数字差异').project.agentTasks.at(-1)
  const q='修正刚才那些数字不一致的字幕'
  assert.equal(planTask(p,q,t).localFix,true)
  assert.deepEqual(planTask(p,q,t).targets,[5,12])
  p.cues[5].version++
  assert.equal(planTask(p,q,t).localFix,false)
})

test('natural scopes, read-only questions and direct workspace shortcuts',()=>{
  const p=sample()
  assert.deepEqual(resolve(p,'润色前3句').indices,[0,1,2])
  assert.deepEqual(resolve(p,'把最后两句改得更口语').indices,[16,17])
  assert.equal(resolve(p,'帮我改写前99句').kind,'clarify')
  assert.equal(resolve(p,'为什么这个词有歧义').kind,'chat')
  assert.equal(shortcut('全部翻译成日文'),'translate')
  assert.equal(shortcut('先别翻译全部字幕'),undefined)
  assert.equal(shortcut('翻译整段视频'),'translate')
  assert.equal(shortcut('全部翻译',{from:3,to:9}),undefined)
  assert.equal(shortcut('转为简体'),'simplify')
  assert.equal(shortcut('导出字幕'),'export')
})

test('timeline lookup keeps the earliest equal start and resumes longer overlapping cues',()=>{
  const at=cueLookup([{start:10,end:90},{start:12,end:15},{start:12,end:24},{start:100,end:105}])
  assert.deepEqual([10,12,15,24,89,90,100,105,0].map(at),[0,1,2,0,0,-1,3,-1,-1])
  assert.equal(cueLookup([])(0),-1)
})

test('Chinese display punctuation is removed without changing quantities or word timing',()=>{
  assert.equal(cleanSource('“早上09:30，涨幅3.5%！”'),'早上09:30涨幅3.5%')
  assert.equal(cleanSource('售价1,200元；室外-5℃。'),'售价1,200元室外-5℃')
  const text='上海虹桥至湖州站最快55分钟可达轨道上的长三角再添新动脉。'
  const tokens=Array.from(text)
  const timestamps=tokens.map((_,i)=>.1+i*.2+(i>=16?.5:0))
  const cues=initialCues([{start:0,end:6600,text,tokens,timestamps}],6600)
  assert.deepEqual(cues.map(c=>c.zh),['上海虹桥至湖州站最快55分钟可达','轨道上的长三角再添新动脉'])
  assert.equal(cues[0].end,3710)
  assert.equal(cues[1].start,cues[0].end)
  assert.equal(cues[1].original.rawZh,cues[1].zh+'。')
  assert.equal(cues[1].end,6600)
  const long='中国第三大淡水湖太湖南岸开往两山理念诞生地国家生态日起源地湖州。'
  assert.deepEqual(splitSpeech({start:0,end:6446,text:long}).map(c=>c.zh),
    ['中国第三大淡水湖太湖南岸','开往两山理念诞生地','国家生态日起源地湖州'])
})
test('source optimization leaves corrections, long gaps and protected lines alone',()=>{
  const checks=soundChecks({cues:[{zh:'串成纹旅项链'},{zh:'为沿线文旅产业高质量发展'}]})
  assert.deepEqual(checks.get('纹旅'),{other:'文旅',where:'第 2 句'})
  assert.equal(soundChecks({cues:[{zh:'串成纹旅项链'}]}).size,0)
  const p=sample()
  const make=(zh,start)=>({...p.cues[0],id:crypto.randomUUID(),zh,start,end:start+1500,source:'empty',ja:'',locked:false,confirmed:false})
  p.cues=[make('第一句，',0),make('第二句。',3500),{...make('改过。',5000),original:{zh:'原文。',start:5000,end:6500}},...p.cues.slice(3)]
  p.selected=1
  const plan=sourcePlan(p)
  assert.equal(plan.groups.length,2)
  const after=applySource(p,plan.groups)
  assert.deepEqual(after.cues.slice(2),p.cues.slice(2))
  assert.equal(after.cues[0].end,1500)
  assert.equal(after.cues[1].start,3500)
  assert.equal(after.cues[1].zh,'第二句')
  assert.equal(p.cues[1].zh,'第二句。')
  assert.equal(shortcut('帮我优化原字幕'),'optimize')
  assert.equal(shortcut('先别优化原字幕'),undefined)
})

test('dialogue uses full context for open prompts and keeps custom requests out of shortcuts',()=>{
  const p=sample()
  for(const goal of ['给这段内容拟三个标题','用三句话提炼要点','用2到3句话总结','讲解者最想强调什么？','把全部翻译改成统一的敬体']){
    assert.equal(shortcut(goal),undefined)
    const data=input(begin(p,goal).job)
    assert.equal(data.mode,'chat')
    assert.equal(data.targets.length,p.cues.length)
    assert.equal(data.targets.at(-1).endMs,72000)
    assert.match(data.targets[0].readOnly,/锁定/)
  }
  assert.equal(shortcut('把剩下的都翻译'),'translate')
  assert.deepEqual(begin(p,'00:18 的画面里能看到什么？',undefined,false,undefined,true).job.dialogue.window,{start:18000,end:18001})
  assert.equal(begin(p,'第六句的画面',undefined,false,undefined,true).job.dialogue.continuous,false)
})

test('dialogue stages Chinese-only edits and rejects protected or out-of-scope changes',()=>{
  const p=sample()
  Object.assign(p.cues[5],{ja:'',source:'empty'})
  const ask=()=>begin(p,'精简全片中文').job
  const proposal=items=>({tool:'edit',text:'精简措辞',items})
  const item={number:6,zh:'先注水 30 克，焖蒸 30 秒。'}
  const j=ask()
  assert.equal(act(j,proposal([item])),undefined)
  assert.ok(j.dialogue.review)
  assert.equal(j.candidates.get(p.cues[5].id).zh,item.zh)
  assert.notEqual(p.cues[5].zh,item.zh)
  assert.throws(()=>act(ask(),proposal([item,{number:1,zh:'改动'}])),/保护/)
  assert.throws(()=>act(ask(),proposal([item,item])),/重复/)
  assert.throws(()=>act(ask(),proposal([{...item,startMs:0}])),/无效/)
  const scoped=begin(p,'精简中文',undefined,false,{from:7,to:9}).job
  assert.throws(()=>act(scoped,proposal([item])),/越界/)
})

test('long film answers cover each cue once before final synthesis',()=>{
  const p=sample()
  p.cues=Array.from({length:100},(_,i)=>({...p.cues[0],id:crypto.randomUUID(),zh:'长'.repeat(500),start:i*1000,end:i*1000+900}))
  const j=begin(p,'这期视频讲了哪些事？').job
  const answer=text=>({tool:'answer',text})
  const batch1=input(j).targets
  assert.equal(act(j,answer('第一段')),undefined)
  const batch2=input(j).targets
  assert.deepEqual([...batch1,...batch2].map(t=>t.number),p.cues.map((_,i)=>i+1))
  assert.equal(act(j,answer('第二段')),undefined)
  assert.deepEqual(input(j).partialAnswers,['第一段','第二段'])
  assert.deepEqual(input(j).targets,[])
  assert.equal(act(j,answer('全片总结')).agentTasks.at(-1).summary,'全片总结')
})
