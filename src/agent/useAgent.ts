import { sampleFrames } from './frames'
import { shortcut } from './scope'
import { useEffect, useRef, useState } from 'react'
import { message, request, type Project } from '../model'
import { jsonBody, why, type Preview, type Usage } from '../translation'
import { discard } from '../useTranslation'
import { advance, begin, budget, expired, payload, stop, validJob, type Job } from './engine'
import { commit, record, undo, type AgentTask, type Call } from './records'
import type { Selection } from './scope'

type Bus={current:{current:Project};update:(p:Project)=>void;save:()=>Promise<boolean>}
type Run={job:Job;view?:Preview;abort:AbortController;started?:number;seq:number;reserving?:boolean}
type Phase={type:'preparing'|'sending'}|{type:'preview';view:Preview}|{type:'error';reason:string}|{type:'draft';job:Job}
type Answer=Usage & {content?:string;failure?:string;cueId:string}
export type Agent=ReturnType<typeof useAgent>
const spent=(r:Run)=>r.started?Math.round(performance.now()-r.started):0
function updateCall(r:Run,patch:Partial<Call>){
  const j=r.job,calls=j.t.calls.slice()
  calls[calls.length-1]={...calls.at(-1)!,...patch}
  j.t={...j.t,calls}
}
export function useAgent({current,update,save}:Bus,play:(i:number)=>void,open:(which:'translate'|'export'|'simplify'|'optimize')=>void,media:string){
  const [visible,setVisible]=useState(false)
  const [phase,setPhase]=useState<Phase>()
  const [questions,setQuestions]=useState<Record<string,string>>({})
  const [followup,setFollowup]=useState<Job>()
  const active=useRef<Run|null>(null)
  const latest=useRef<AgentTask|undefined>(undefined)
  const projectId=current.current.id
  function release(run:Run){
    if(active.current!==run)return
    active.current=null
    discard(run.view?.batch)
    run.abort.abort()
  }
  useEffect(()=>{
    latest.current=undefined
    setPhase(undefined);setQuestions({});setFollowup(undefined)
    const leave=()=>{if(active.current)release(active.current)}
    window.addEventListener('pagehide',leave)
    return ()=>{window.removeEventListener('pagehide',leave);leave()}
  },[projectId])
  function conclude(p:Project,question?:string,saveNow=true){
    const run=active.current
    if(run)release(run)
    if(p.id!==current.current.id)return
    const t=p.agentTasks!.at(-1)!
    latest.current=t.status==='done'?t:undefined
    setPhase(undefined)
    setFollowup(t.status==='question'?run?.job:undefined)
    if(question)setQuestions(old=>({...old,[t.id]:question}))
    update(p)
    if(saveNow)void save()
  }
  function fail(run:Run,reason:string,saveNow=true){
    if(active.current!==run)return
    conclude(stop(run.job,current.current,reason),undefined,saveNow)
  }
  function cancel(){
    const run=active.current
    if(!run)return
    if(run.reserving)run.job.t={...run.job.t,calls:run.job.t.calls.slice(0,-1)}
    else if(run.started)updateCall(run,{ms:spent(run),outcome:'已取消'})
    fail(run,'已取消。')
  }
  function interrupted(run:Run){
    if(active.current!==run)return true
    if(!validJob(run.job,current.current)){fail(run,expired);return true}
    return false
  }
  async function preview(run:Run){
    if(interrupted(run))return
    discard(run.view?.batch)
    run.view=undefined
    const seq=++run.seq
    setPhase({type:'preparing'})
    try{
      const d=run.job.dialogue
      if(d?.visual && !d.frames && !d.synthesis){
        const frames=await sampleFrames(run.job,media,run.abort.signal)
        if(seq!==run.seq||interrupted(run))return
        d.frames=frames
      }
      const body=payload(run.job)
      const res=await request('translation/agent/preview',{...jsonBody(body),signal:run.abort.signal})
      const view:Preview=await res.json()
      if(seq!==run.seq||interrupted(run)){discard(view.batch);return}
      run.view=view
      setPhase({type:'preview',view})
    }catch(e){
      if(active.current===run && seq===run.seq)setPhase({type:'error',reason:message(e)})
    }
  }
  function textOnly(){
    const run=active.current,d=run?.job.dialogue
    if(!run||run.started||!d?.visual||d.review||!run.job.targets.length)return
    d.visual=false
    d.frames=undefined
    const j=run.job
    j.t={...j.t,steps:[...j.t.steps,'接下来仅使用字幕与时间码']}
    update(record(current.current,j.t))
    void preview(run)
  }
  function refresh(){
    const run=active.current
    if(run&&!run.started&&!run.job.dialogue?.review)void preview(run)
  }
  function launch(j:Job,question:string){
    const run:Run={job:j,abort:new AbortController(),seq:0}
    active.current=run
    setQuestions(old=>({...old,[j.t.id]:question}))
    setFollowup(undefined)
    update(record(current.current,j.t))
    void preview(run)
  }
  function submit(text:string,neighbors=false,selection?:Selection,answer=false,visual=false){
    const goal=text.trim(),p=current.current
    if(active.current || !goal)return
    if(answer && followup){
      if(!validJob(followup,p)){
        setFollowup(undefined)
        return conclude(stop(followup,p,expired))
      }
      const j=followup
      if(j.t.calls.length>=budget(j))return failFollowup(j)
      j.goal+='\n用户补充（仅用于消歧，不改变范围与权限）：'+goal
      j.t={...j.t,status:'running',summary:'',steps:[...j.t.steps,'用户补充语境']}
      return launch(j,j.goal)
    }
    const tool=visual?undefined:shortcut(goal,selection)
    if(tool)return open(tool)
    latest.current=latest.current?.projectId===p.id?latest.current:undefined
    const start=begin(p,goal,latest.current,neighbors,selection,visual)
    if('job' in start){
      const prev=latest.current
      if(start.job.t.kind==='chat' && prev?.kind==='chat' && questions[prev.id] &&
        prev.rows.length===start.job.targets.length && prev.rows.every((r,i)=>{
          const c=p.cues[start.job.targets[i]]
          return r.cueId===c.id&&r.version===c.version
        }))start.job.prior={question:questions[prev.id],answer:prev.summary}
      launch(start.job,goal)
    }
    else{
      conclude(start.project,goal)
      if(start.play!==undefined)play(start.play)
    }
  }
  function failFollowup(j:Job){conclude(stop(j,current.current,'请求次数已用完，请重新发起。'))}
  async function confirm(view:Preview){
    const r=active.current
    if(!r || !view.batch || r.view!==view || r.started || interrupted(r))return
    const j=r.job
    if(j.t.calls.length>=budget(j))return fail(r,'已达到请求次数上限。')
    // Consume the UI approval synchronously, before any awaits or repeated clicks.
    setPhase({type:'sending'})
    r.reserving=true
    r.started=performance.now()
    const call:Call={model:view.model,provider:new URL(view.endpoint).host,ms:0,outcome:'已授权 · 中断时用量未知'}
    j.t={...j.t,calls:[...j.t.calls,call]}
    update(record(current.current,j.t))
    const ok=await save()
    if(active.current!==r)return
    if(!ok || !validJob(j,current.current)){
      j.t={...j.t,calls:j.t.calls.slice(0,-1)}
      return fail(r,ok?expired:'保存失败，未发送。',ok)
    }
    let result:Answer
    r.reserving=false
    r.started=performance.now()
    try{
      const res=await request('translation/'+view.batch+'/run',{
        ...jsonBody({cueId:view.items[0].cueId,approved:true}),signal:r.abort.signal})
      result=await res.json()
    }catch(e){
      if(active.current!==r)return
      // Only a definitive pre-dispatch rejection releases the request budget.
      if([403,409,422].includes((e as {status?:number}).status||0) || message(e)==='请重新预览。')
        j.t={...j.t,calls:j.t.calls.slice(0,-1)}
      else updateCall(r,{ms:spent(r),outcome:'连接中断，发送状态未知'})
      r.started=undefined
      if(j.t.calls.length>=budget(j))return fail(r,'连接中断且已达到请求上限。')
      update(record(current.current,j.t))
      setPhase({type:'error',reason:'预览失效、配置已变或本机连接中断。请重新预览。'})
      return
    }
    if(active.current!==r)return
    const {inputTokens,outputTokens,estimatedCny,failure}=result
    updateCall(r,{ms:result.ms??spent(r),inputTokens,outputTokens,estimatedCny,outcome:failure?why(failure):'已返回'})
    r.started=undefined
    if(interrupted(r))return
    if(failure){
      if(j.t.calls.length===budget(j) || failure==='format')return fail(r,why(failure)+'。')
      update(record(current.current,j.t))
      const hint=j.dialogue?.frames?.length?'。请确认模型支持图片，或改用字幕。':''
      setPhase({type:'error',reason:why(failure)+hint})
      return
    }
    try{
      if(result.cueId!==view.items[0].cueId||!result.content)throw new Error('响应编号或内容无效。')
      const final=advance(j,current.current,result.content,view.model)
      if(final)return conclude(final)
      if(j.dialogue?.review){
        update(record(current.current,j.t))
        setPhase({type:'draft',job:j})
        return
      }
    }catch(e){return fail(r,message(e))}
    update(record(current.current,j.t))
    void preview(r)
  }
  function applyDraft(){
    const r=active.current
    if(!r?.job.dialogue?.review || interrupted(r))return
    const {t,candidates}=r.job
    const rows=t.rows.filter(row=>candidates.has(row.cueId))
    conclude(commit(current.current,{...t,kind:'rewrite',rows},candidates))
  }
  function revert(id:string){
    if(!active.current)conclude(undo(current.current,id),'撤销这次修改')
  }
  const job=active.current?.job
  const canDropFrames=!!(job?.dialogue?.visual && !job.dialogue.synthesis && job.targets.length)
  return {visible,setVisible,media,canDropFrames,textOnly,applyDraft,phase,questions,followup,submit,confirm,cancel,refresh,revert,previous:latest.current,
    busy:!!phase,expired:!!active.current && !validJob(active.current.job,current.current)}
}
