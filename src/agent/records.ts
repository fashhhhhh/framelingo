import { id, type Cue, type Project } from '../model'
import { defaults, termMatches, type Usage } from '../translation'

export const promptVersion='fl.agent.4'
export const maxCalls=5
export const maxTargets=64
export type Call=Usage & {model:string;provider:string;outcome:string}
export type Row={
  cueId:string;number:number;version:number;start:number
  state:'found'|'pending'|'skipped'|'kept'|'advice'|'applied'|'restored'|'conflict'
  reason:string;check?:string;before?:Cue;after?:Cue;undone?:boolean
}
export type AgentTask={
  id:string;projectId:string;at:string;kind:'chat'|'search'|'play'|'rewrite'|'review'|'undo'|'clarify'
  status:'running'|'done'|'stopped'|'question';summary:string;prompt:string
  steps:string[];rows:Row[];calls:Call[];undoOf?:string;ms:number
}
export type Proposal={zh?:string;ja:string;reason:string;check:string;model?:string;contextIds?:string[]}
export function task(p:Project,kind:AgentTask['kind']):AgentTask {
  return {id:id(),projectId:p.id,at:new Date().toISOString(),kind,status:'done',summary:'',prompt:promptVersion,
    steps:[],calls:[],rows:[],ms:0}
}
export function record(p:Project,t:AgentTask):Project{
  if(p.id!==t.projectId)return p
  const list=[...(p.agentTasks||[])]
  const item={...t,ms:Math.max(0,Date.now()-Date.parse(t.at))}
  const index=list.findIndex(old=>old.id===t.id)
  if(index<0)list.push(item)
  else list[index]=item
  return {...p,agentTasks:list}
}
export function row(p:Project,n:number,state:Row['state'],reason:string):Row {
  const c=p.cues[n]
  return {cueId:c.id,number:n+1,start:c.start,version:c.version,state,reason}
}
export function protection(c:Cue){
  if(c.locked)return '已锁定'+(c.confirmed?'、已确认':'')
  if(c.confirmed)return '已确认'
  if(c.source==='manual')return '人工编辑过，解锁后仍受保护'
  if(!c.ja.trim())return '还没有日译，请先翻译'
  if(!['sample','ai','rule'].includes(c.source))return '译文来源不明'
  if(!c.zh.trim())return '缺少中文'
  return ''
}
export function draftProtection(c:Cue){
  return c.source==='empty'&&!c.ja&&!c.locked&&!c.confirmed?'':protection(c)
}
export function matches(p:Project,r:Row){
  const c=p.cues[r.number-1]
  return !!c && c.id===r.cueId && c.start===r.start && c.version===r.version
}
const terms=(p:Project,n:number)=>termMatches(p.cues[n].zh,(p.preferences||defaults).terms)
export function fresh(snapshot:Project,now:Project,indices:Set<number>){
  return snapshot.id===now.id && (snapshot.preferences||defaults).tone===(now.preferences||defaults).tone &&
    [...indices].every(i=>!!now.cues[i] && JSON.stringify(snapshot.cues[i])===JSON.stringify(now.cues[i]) &&
      JSON.stringify(terms(snapshot,i))===JSON.stringify(terms(now,i)))
}

// Build both sides of the undo record and the new cues in one project update.
// No network operation or state update is allowed between validation and commit.
export function commit(p:Project,t:AgentTask,proposals:Map<string,Proposal>){
  const cues=[...p.cues]
  let count=0
  const rows=t.rows.map((r):Row=>{
    const candidate=proposals.get(r.cueId)
    if(!candidate || r.state!=='pending' || t.kind!=='rewrite')return r
    const i=r.number-1, before=cues[i]
    if(!matches(p,r) || (candidate.zh===undefined?protection(before):draftProtection(before)))return {...r,state:'conflict',reason:'内容或保护状态已变'}
    const {zh=before.zh,ja,reason,check,model,contextIds}=candidate
    const draft=before.draft || (before.ai ? {ja:before.ja,model:before.ai.model,runId:before.ai.runId}
      : model?{ja,model,runId:t.id}:undefined)
    const after:Cue=zh!==before.zh && ja===before.ja
      ? {...before,zh,changed:!!ja,exception:'',confirmed:false,version:before.version+1}
      : {...before,zh,ja,version:before.version+1,confirmed:false,locked:false,exception:'',
      changed:model?false:before.changed,reviewReason:undefined,source:model?'ai':'rule',draft,
      ai:model?{strategy:'agent',model,runId:t.id,prompt:t.prompt,stale:[],contextIds}:before.ai}
    cues[i]=after
    count++
    return {...r,state:'applied',reason,check,before,after,version:after.version}
  })
  const skipped=rows.filter(r=>['skipped','conflict'].includes(r.state)).length
  const summary=[count?'已采用 '+count+' 句，待人工确认':'未修改译文',skipped?'跳过 '+skipped+' 句':''].filter(Boolean).join(' · ')
  return record({...p,cues:count?cues:p.cues},{...t,rows,status:'done',summary,
    steps:[...t.steps,'复查完成 · 写入 '+count+' 句']})
}
export function undoable(t:AgentTask){return t.rows.some(r=>r.state==='applied' && !r.undone)}
export function undo(p:Project,taskId?:string){
  const t=task(p,'undo')
  const last=p.agentTasks?.slice().reverse().find(a=>a.projectId===p.id && (!taskId || a.id===taskId) && undoable(a))
  if(!last)return record(p,{...t,summary:'当前项目没有可撤销的助手修改。'})
  const cues=[...p.cues],byId=new Map(cues.map((c,i)=>[c.id,i]))
  let restored=0
  const rows=last.rows.map(r=>{
    if(r.state!=='applied'||r.undone||!r.after||!r.before)return r
    const n=byId.get(r.cueId),now=n===undefined?undefined:cues[n]
    const reason=!now?'已删除或重新断句':draftProtection(now) || (
      now.version!==r.after.version || now.ja!==r.after.ja || now.zh!==r.after.zh ||
      now.start!==r.after.start || now.end!==r.after.end || now.source!==r.after.source ||
      now.reviewReason!==r.after.reviewReason || now.exception!==r.after.exception ||
      JSON.stringify(now.ai)!==JSON.stringify(r.after.ai) ? '写入后已变更':'')
    if(reason || n===undefined || !now){
      t.rows.push({cueId:r.cueId,version:r.version,number:n===undefined?r.number:n+1,start:r.start,state:'conflict',reason})
      return r
    }
    const {zh,ja,source,ai,draft,reviewReason,changed,exception}=r.before
    const after={...now,zh,ja,source,ai,draft,reviewReason,changed,exception,version:now.version+1}
    for(const key of ['ai','draft','reviewReason'] as const)if(!(key in r.before))delete after[key]
    cues[n]=after
    t.rows.push({...row(p,n,'restored','已恢复改写前的字幕和来源'),before:now,after,version:after.version})
    restored++
    return {...r,undone:true}
  })
  const conflicts=t.rows.length-restored
  t.undoOf=last.id
  t.steps=['逐句核对版本与保护状态','恢复 '+restored+' 句']
  t.summary='已撤销 '+restored+' 句'+(conflicts?' · '+conflicts+' 句冲突，保留当前内容':'')
  return record({...p,cues,agentTasks:p.agentTasks!.map(a=>a.id===last.id?{...a,rows}:a)},t)
}
