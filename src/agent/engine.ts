import { checks, type Project } from '../model'
import { defaults, termMatches } from '../translation'
import { checkCandidate, evidence, numeric } from './quality'
import { dialogue, dialoguePayload, respond, type Dialogue } from './dialogue'
import { instruction, parseAction, type Action } from './protocol'
import { resolve, type Selection } from './scope'
import { commit, fresh, maxCalls, protection, record, row, task, undo, type AgentTask, type Proposal } from './records'

export type Job={
  dialogue?:Dialogue; prior?:{question:string;answer:string};snapshot:Project; t:AgentTask; goal:string; targets:number[]; neighbors:boolean
  reads:Set<number>; context:Map<string,string[]>; pending:Set<string>
  outputs:unknown[];seen:Set<string>;candidates:Map<string,Proposal>
}
type Start={project:Project;play?:number}|{job:Job}
// The composer and execution path use the same scope, permissions and local checks.
export function planTask(p:Project,goal:string,previous?:AgentTask,selection?:Selection,visual=false){
  const scope=resolve(p,goal,previous,selection)
  if(visual && !scope.question)scope.kind='chat'
  const {indices,kind}=scope
  const targets:number[]=[],skip=new Map<number,string>(),proposals=new Map<string,Proposal>()
  const modelTask=kind==='chat'||kind==='rewrite'||kind==='review'
  if(modelTask){
    for(const i of indices){
      const c=p.cues[i],reason=kind==='rewrite'?protection(c):kind!=='chat'&&!c.ja.trim()?'缺少日译':''
      if(reason)skip.set(i,reason)
      else targets.push(i)
    }
    if(kind==='rewrite'&&scope.numericFix){
      for(const i of targets){
        const c=p.cues[i],{issue,ja}=numeric(c)
        if(!ja)continue
        const result=checkCandidate(p,i,ja,goal)
        if(!result.errors.length)proposals.set(c.id,{ja,reason:issue+' · 按相同单位纠正数值',check:result.check})
      }
    }
  }
  return {scope,targets,skip,proposals,localFix:targets.length>0 && proposals.size===targets.length}
}
export function begin(p:Project,goal:string,previous?:AgentTask,neighbors=false,selection?:Selection,visual=false):Start{
  const {scope,targets,skip,proposals,localFix}=planTask(p,goal,previous,selection,visual)
  const {kind,indices}=scope
  const t=task(p,kind)
  const done=(summary:string,question=false,play?:number)=>({
    project:record(p,{...t,summary,status:question?'question':'done'}),play,
  })
  if(kind==='undo')return {project:undo(p)}
  if(scope.question)return done(scope.question,true)
  t.steps.push('范围 · '+scope.label+' · '+indices.length+' 句')
  const frameOnly=visual && scope.continuous && scope.window
  if(!indices.length && !frameOnly)return done('没有匹配的字幕，未修改。')
  if(kind==='play' && indices.length!==1)return done('请指定要回放的某一句。',true)
  if(kind==='search'||kind==='play'){
    const issues=checks(p)
    t.rows=indices.map(i=>{
      const c=p.cues[i],info=evidence(p,i)
      const reason=[info.numberIssue,...issues[i].filter(x=>x.title!=='数字不一致').map(x=>x.title),
        ...info.reading,protection(c)].filter(Boolean).join(' · ')
      return row(p,i,'found',reason||'匹配指定范围')
    })
    t.steps.push('本地检查 · 只读')
    return done(kind==='play'?'已定位第 '+(indices[0]+1)+' 句':'找到 '+indices.length+' 处，未修改。',false,kind==='play'?indices[0]:undefined)
  }
  t.rows=indices.map(i=>row(p,i,skip.has(i)?'skipped':'pending',skip.get(i)||'待处理'))
  if(kind!=='chat')t.steps.push('检查权限 · 跳过 '+skip.size+' 句')
  if(!targets.length && !frameOnly)return done('没有符合条件的字幕，已全部跳过。')
  if(localFix){
    t.steps.push('本地纠正 · 只替换数值，保留原有语尾')
    return {project:commit(p,t,proposals)}
  }
  t.status='running'
  const chat=kind==='chat'?dialogue(p,targets,!!scope.editing,visual,scope):undefined
  t.steps.push(chat?(visual?'结合字幕与视频抽帧':'根据字幕与时间码回答'):'本地复查 · 数字、单位、术语与阅读速度')
  return {job:{dialogue:chat,snapshot:p,goal,targets,neighbors,t,reads:new Set(targets),context:new Map(),
    pending:new Set(targets.map(i=>p.cues[i].id)),outputs:[],seen:new Set(),candidates:new Map()}}
}
export const validJob=(job:Job,p:Project)=>(!job.dialogue?.visual || job.snapshot.mediaId===p.mediaId) && fresh(job.snapshot,p,job.reads)
export const budget=(j:Job)=>maxCalls+(j.dialogue?j.dialogue.batches.length-1:0)
export function payload(j:Job){
  if(j.dialogue)return dialoguePayload(j,j.dialogue)
  const p=j.snapshot
  const targets=j.targets.map(i=>{
    const c=p.cues[i]
    return {cueId:c.id,number:i+1,zh:c.zh,ja:c.ja,durationMs:c.end-c.start,evidence:evidence(p,i)}
  })
  const data={goal:j.goal,prior:j.prior,mode:j.t.kind,tone:(p.preferences||defaults).tone==='plain'?'常体':'敬体',
    contextScope:j.neighbors?'允许前后各一句':'仅限所选目标',targets,pendingIds:[...j.pending],
    toolResults:j.outputs,remainingIncludingThis:maxCalls-j.t.calls.length}
  const content=JSON.stringify(data)
  if(content.length>100000)throw new Error('请求过长，请缩小字幕范围。')
  return {instruction,content,cueId:targets[0].cueId}
}

function fingerprint(a:Action){
  if(a.tool==='propose')return JSON.stringify(a.items.map(r=>[r.cueId,r.ja]).sort())
  if(a.tool==='context'||a.tool==='terms')return a.tool+a.cueId
  return JSON.stringify(a)
}
export const expired='字幕、保护状态或设置已变，任务过期。请重新指定范围。'
export function stop(j:Job,p:Project,reason:string,question=false){
  return record(p,{...j.t,status:question?'question':'stopped',summary:reason+(j.dialogue?' 未修改字幕。':' 未写入，待处理 '+(j.pending.size+j.candidates.size)+' 句。'),
    rows:j.t.rows.map(r=>r.state==='pending'?{...r,reason:j.candidates.has(r.cueId)?'候选未提交':'未处理'}:r)})
}

// A single action may terminate the job or add actual tool output to the next
// preview. Valid proposals stay in memory until the entire batch is resolved.
export function advance(j:Job,p:Project,raw:string,model:string):Project|undefined{
  if(!validJob(j,p))throw new Error(expired)
  if(j.dialogue)return respond(j,j.dialogue,p,raw,model)
  const a=parseAction(raw,j.pending)
  if(a.tool==='answer')throw new Error('本轮需要校对动作，未写入。')
  const key=fingerprint(a)
  if(j.seen.has(key))throw new Error('重复动作没有新进展，已停止。')
  j.seen.add(key)
  const step=(text:string)=>{j.t={...j.t,steps:[...j.t.steps,text]}}
  const byId=(id:string)=>j.targets.find(i=>p.cues[i].id===id)!
  const keep=(ids:string[],reason:string)=>{
    ids.forEach(k=>j.pending.delete(k))
    j.t={...j.t,rows:j.t.rows.map(r=>ids.includes(r.cueId)?{...r,state:'kept',reason}:r)}
  }
  switch(a.tool){
    case 'context':{
      const n=byId(a.cueId)
      const neighbors=[n-1,n+1].filter(i=>p.cues[i] && (j.neighbors||j.targets.includes(i)))
      neighbors.forEach(i=>j.reads.add(i))
      if(!validJob(j,p))throw new Error(expired)
      const context=neighbors.map(i=>({side:i<n?'before':'after',number:i+1,zh:p.cues[i].zh}))
      j.context.set(a.cueId,neighbors.map(i=>p.cues[i].id))
      j.outputs.push({...a,context})
      step('第 '+(n+1)+' 句 · 查阅邻句'+(context.length?' '+context.map(x=>'#'+x.number).join('、'):' · 无授权范围内的邻句'))
      break
    }
    case 'terms':{
      const n=byId(a.cueId),terms=termMatches(p.cues[n].zh,p.preferences?.terms||[])
      j.outputs.push({...a,terms})
      step('第 '+(n+1)+' 句 · 命中 '+terms.length+' 个术语')
      break
    }
    case 'propose':{
      const results=a.items.map(({cueId,ja,reason})=>{
        const n=byId(cueId)
        const {errors,check}=checkCandidate(p,n,ja,j.goal)
        step('第 '+(n+1)+' 句 · 试检'+(errors.length?'未通过 · ':'通过 · ')+check)
        if(!errors.length){
          if(p.cues[n].ja===ja)keep([cueId],reason)
          else if(j.t.kind==='review'){
            j.pending.delete(cueId)
            j.t={...j.t,rows:j.t.rows.map(r=>r.cueId===cueId?
              {...r,state:'advice',reason:reason+' · 建议译文「'+ja+'」',check}:r)}
          }else{
            j.pending.delete(cueId)
            j.candidates.set(cueId,{ja,reason,check,model,contextIds:j.context.get(cueId)})
          }
        }
        return {cueId,ja,errors,check}
      })
      j.outputs.push({tool:'propose',results})
      break
    }
    case 'keep':
      keep(a.ids,a.reason)
      step('保留原句 · '+a.ids.length+' 句')
      j.outputs.push(a)
      break
    case 'clarify':
      step('请求人工澄清')
      j.outputs.push(a)
      return stop(j,p,a.question,true)
    case 'finish':
      step('模型结束复核')
      keep([...j.pending],a.reason)
      break
  }
  if(!j.pending.size){
    if(j.t.kind==='review')return record(p,{...j.t,status:'done',summary:'已完成只读复核，未修改。'})
    return commit(p,j.t,j.candidates)
  }
  if(j.t.calls.length>=maxCalls)throw new Error('本次任务已达到 '+maxCalls+' 次请求上限。')
}
