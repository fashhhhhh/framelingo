import { useEffect, useRef, useState } from 'react'
import { id, request, type Project } from './model'
import { batchResult, applicable, why, jsonBody, setAttempt, writeTranslation,
  type Answer, type Attempt, type Item, type Plan } from './translation'

type Bus = {current:{current:Project}; update:(p:Project)=>void; save:()=>Promise<boolean>}
type Job = {key:string; stop:boolean; unloading:boolean; abort:AbortController}
type Progress = {number:number; complete:number; total:number; failed:number}
type Choice = {plan:Plan; item:Item; text:string; partnerJa?:string; attempt:Attempt}

export function discard(key?:string|null) {
  if (key) void request('translation/'+key,{method:'DELETE'}).catch(()=>{})
}

export function useTranslation({current,update,save}:Bus, toast:(msg:string)=>void) {
  const active = useRef<Job|null>(null)
  const [progress,setProgress]=useState<Progress|null>(null)
  const [choice,setChoice]=useState<Choice|null>(null)
  const [approval,setApproval]=useState<{plan:Plan;allow:()=>void}|null>(null)
  const pending=useRef<((ok:boolean)=>void)|null>(null)
  const [summary,setSummary]=useState<{project:string; label:string; failed:boolean}|null>(null)
  function stop(){
    const job=active.current
    if(!job) return
    job.stop=true
    pending.current?.(false)
    discard(job.key)
    job.abort.abort()
  }
  useEffect(()=>{
    // The in-flight attempt was saved before dispatch. Do not let a closing tab
    // race the reopened project with a last-minute "user canceled" write.
    const leave=()=>{
      if(active.current) {
        active.current.unloading=true
        stop()
      }
    }
    // Navigation can interrupt fetch before pagehide. Suspend before the browser
    // tears down the request, without interfering with an unsaved-edits prompt.
    const navigating=(e:BeforeUnloadEvent)=>{if(!e.defaultPrevented)leave()}
    window.addEventListener('beforeunload',navigating)
    window.addEventListener('pagehide',leave)
    return ()=>{
      window.removeEventListener('beforeunload',navigating)
      window.removeEventListener('pagehide',leave)
    }
  },[])
  function decide(accept:boolean) {
    if(!choice)return
    const {plan,item,text,attempt}=choice
    const value=current.current
    setChoice(null)
    if(value.id!==plan.snapshot.id)return
    if(!accept) return update(setAttempt(value,{...attempt,state:'declined'}))
    if(!applicable(plan,item,value)) {
      update(setAttempt(value,{...attempt,state:'stale',reason:'stale'}))
      return toast('内容已改变，候选已失效。')
    }
    const record:Attempt={...attempt,state:'accepted'}
    let next=writeTranslation(value,item,record,text,true)
    if(item.partnerId && choice.partnerJa){
      const partner={...item,number:item.number+1,cueId:item.partnerId}
      next=writeTranslation(next,partner,record,choice.partnerJa,true)
    }
    update(next)
    toast('已采用新译文并锁定，请复核后确认。')
  }

  async function start(plan:Plan) {
    const {preview,mode,strategy}=plan
    const key=preview.batch
    if(active.current || !key || !preview.configured)return
    const job:Job={key,stop:false,unloading:false,abort:new AbortController()}
    active.current=job
    setSummary(null)
    const total=preview.items.reduce((sum,it)=>sum+(it.members?.length||1),0)
    let complete=0, success=0, failed=0, stale=0
    let blocked='',firstFailure=''
    try {
      for(const [index,item] of preview.items.entries()) {
        if(job.stop || current.current.id!==plan.snapshot.id)break
        setProgress({number:item.number,complete,total,failed})
        const attempt:Attempt={runId:id(),cueId:item.cueId,partnerId:item.partnerId,at:new Date().toISOString(),model:preview.model,
          provider:new URL(preview.endpoint).host,strategy,prompt:preview.prompt,ms:0,state:'running',reason:''}
        const targets:Item[]=item.members?.map(m=>({...m,body:item.body}))||[item]
        const attempts=targets.map((t,i)=>i?{...attempt,cueId:t.cueId,runId:id()}:attempt)
        const fresh=()=>targets.every(t=>applicable(plan,t,current.current))
        const markAll=(state:Attempt['state'],reason:string)=>{
          update(attempts.reduce((p,a)=>setAttempt(p,{...a,state,reason}),current.current))
        }
        if(!fresh()){
          markAll('stale','stale')
          stale+=targets.length;complete+=targets.length;continue
        }
        if(blocked){
          markAll('failed','skipped')
          failed+=targets.length;complete+=targets.length;continue
        }
        if(index>0 && !item.members){
          const accepted=await new Promise<boolean>(resolve=>{
            pending.current=resolve
            setApproval({plan:{...plan,preview:{...preview,items:[item]}},allow:()=>resolve(true)})
          })
          pending.current=null
          setApproval(null)
          if(!accepted || job.stop)break
        }
        markAll('running','')
        const saved=await save()
        if(!saved) blocked='save'
        let result:Answer={cueId:item.cueId, number:item.number, ms:0}
        if(saved && !job.stop && !fresh()){
          markAll('stale','stale')
          stale+=targets.length;complete+=targets.length;continue
        }
        if(!job.stop && saved) {
          try {
            const res=await request('translation/'+key+'/run',{
              ...jsonBody({cueId:item.cueId,approved:true}),signal:job.abort.signal})
            result=await res.json()
          } catch {
            result.failure='invalid'
          }
        }
        if(job.unloading || current.current.id!==plan.snapshot.id)break
        const {ms,inputTokens,outputTokens,estimatedCny}=result
        let value=current.current
        if(job.stop || result.failure==='canceled'){
          markAll('canceled','canceled')
          job.stop=true
          break
        }
        const texts=item.members?batchResult(result.content,item.members):[result.ja]
        const failure=blocked || result.failure || (result.cueId!==item.cueId || result.number!==item.number?'mismatch':
          typeof texts==='string'?texts:(!texts[0]||item.partnerId&&!result.partnerJa)?'format':'')
        for(const [i,target] of targets.entries()){
          // Attribute usage once per provider request, while tracking every cue separately.
          const record={...attempts[i],ms,...(i===0?{inputTokens,outputTokens,estimatedCny}:{})}
          if(!applicable(plan,target,value)){
            value=setAttempt(value,{...record,state:'stale',reason:'stale'})
            stale++
          }else if(failure){
            firstFailure ||= failure
            value=setAttempt(value,{...record,state:'failed',reason:failure})
            failed++
            if(['invalid','limit','auth','network','browser','balance','model'].includes(failure))blocked=failure
          }else if(mode!=='fill'){
            const chosen:Attempt={...record,state:'candidate'}
            value=setAttempt(value,chosen)
            setChoice({plan,item,text:texts[i]!,partnerJa:result.partnerJa,attempt:chosen})
            success++
          }else{
            value=writeTranslation(value,target,{...record,state:'filled'},texts[i]!,false)
            success++
          }
          complete++
        }
        update(value)
        if(item.members&&!await save())blocked='save'
      }
    } finally {
      discard(key)
      if(!job.unloading) await save()
      active.current=null
      setProgress(null)
      if(mode==='fill'||!success){
        const label=[job.stop?'已取消后续翻译':mode==='fill'?'已填入 '+success+' 句':'未替换现有译文',
          failed ? failed+' 句失败或未发送':'',stale ? stale+' 句变更后已跳过':'',firstFailure?why(firstFailure):''].filter(Boolean).join(' · ')
        setSummary({project:plan.snapshot.id,label,failed:Boolean(failed || stale)})
      }
    }
  }
  return {progress,choice,approval,start,stop,decide,summary:summary?.project===current.current.id ? summary : null,
    hide:()=>setSummary(null)}
}
