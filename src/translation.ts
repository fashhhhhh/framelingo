import type { Cue, Issue, Project } from './model'

export type Term = {zh:string; ja:string; variants:string[]}
export type Preferences = {tone:'polite'|'plain'; terms:Term[]}
export const defaults: Preferences = {tone:'polite', terms:[]}
export type Strategy = 'A' | 'B'
export type Mode = 'candidate' | 'fill' | 'pair'
export type Attribution = {
  runId:string; model:string; strategy:Strategy|'agent'; prompt:string; contextIds?:string[]
  stale: ('terms'|'tone'|'context')[]
}
export const labels = {
  running:'翻译中', filled:'已填入', candidate:'等待比较', accepted:'已采用', declined:'保留原文',
  failed:'失败', canceled:'已取消', stale:'结果过期', interrupted:'已中断',
}
export type Usage = {ms:number; inputTokens?:number; outputTokens?:number; estimatedCny?:number}
export type Attempt = Omit<Attribution,'stale'|'strategy'|'contextIds'> & Usage & {
  strategy:Strategy
  provider:string; cueId:string; partnerId?:string; at:string; state:keyof typeof labels; reason:string
}
export type Service = {
  model:string; configured:boolean; local:boolean; endpoint:string; prompt:string
  inputRate?:number; outputRate?:number; providerName?:string; storageError?:boolean
}
export type Item = {members?:{cueId:string;number:number}[]; cueId:string; partnerId?:string; number:number; body:{model:string; messages:{role:string;content:string}[]}}
export type Preview = Service & {batch:string|null; items:Item[]}
export type Plan = {snapshot:Project; preview:Preview; mode:Mode; strategy:Strategy}
export type Answer = Usage & {content?:string;cueId:string; number:number; ja?:string; partnerJa?:string; failure?:string}

const failures:Record<string,string>={
  auth:'鉴权失败，请检查当前服务的密钥与权限', balance:'服务额度不足', model:'找不到模型或服务地址',
  limit:'服务限流，请稍后手动重试', timeout:'服务超时', network:'无法连接模型服务', browser:'无法直连，请检查接口地址、网络及服务商的浏览器跨域设置',
  service:'服务异常或接口参数不兼容', format:'返回结构异常，已保留原稿', mismatch:'返回编号不符，已拒绝写入',
  empty:'未返回日语译文', canceled:'请求已取消', invalid:'预览过期或模型配置发生变化',
  skipped:'前序请求失败，此句尚未发送', stale:'内容或锁定状态已变，未写入结果',
  interrupted:'任务中断，未自动重试', local:'无法访问本机翻译接口', save:'项目保存失败，已停止后续请求',
}
export const why = (reason:string) => failures[reason] || '没有可用结果'

export function termMatches(zh:string, terms:Term[]) {
  if(!terms.length)return []
  const sorted=[...terms].sort((a,b)=>Array.from(b.zh).length-Array.from(a.zh).length)
  const matches=new Set<Term>()
  for(let i=0; i<zh.length;){
    const found=sorted.find(t=>t.zh && zh.startsWith(t.zh,i))
    if(found) matches.add(found)
    i+=found?.zh.length || 1
  }
  return [...matches]
}
export function aiChecks(c:Cue, prefs?: Preferences) {
  const result:Issue[]=[]
  if(!c.ja.trim())return result
  for(const term of termMatches(c.zh,prefs?.terms||[])){
    if(![term.ja,...term.variants].some(word=>c.ja.includes(word))){
      result.push({title:'术语不一致 · '+term.zh,text:'约定译名为「'+term.ja+'」'+
        (term.variants.length?'，也可用 '+term.variants.join('、'):'')+'。'})
    }
  }
  if(!c.ai) return result
  const stale={context:'相邻中文',terms:'命中术语',tone:'日语口吻'}
  for(const key of c.ai.stale)result.push({title:stale[key]+'已更改',text:'本句生成时使用了旧设置或旧文本，请重新复核。'})
  if(c.ja.trim()===c.zh.trim())result.push({title:'译文与原文相同',text:'请确认这是需要保留的专名或原文。'})
  if(/(?:^|\n)\s*(?:译文|翻译|Translation|Here is|日本語訳|解説|説明)\s*[:：]|(?:system prompt|json对象|ignore previous|提示词|以下是翻译)/i.test(c.ja))
    result.push({title:'可能含多余说明',text:'检查是否夹带指令或解释文字。'})
  return result
}

function stale(c:Cue, key:Attribution['stale'][number]):Cue {
  if(!c.ai || c.ai.strategy==='A') return c
  const flags=[...new Set([...c.ai.stale,key])]
  return {...c, confirmed:false, exception:'', ai:{...c.ai,stale:flags}}
}
export function markContextChanged(cues:Cue[], i:number) {
  for(const n of [i-1,i+1]) {
    const c=cues[n]
    if(c && (c.ai?.strategy!=='agent' || c.ai.contextIds?.length)) cues[n]=stale(c,'context')
  }
}
function rules(zh:string,settings:Preferences) {
  return JSON.stringify(termMatches(zh,settings.terms).map(t=>[t.zh,t.ja,...t.variants]))
}
export function applyPreferences(p:Project, preferences:Preferences):Project {
  const old=p.preferences || defaults
  const cues=p.cues.map(c=>{
    let next=c
    if(old.tone!==preferences.tone) next=stale(next,'tone')
    if(rules(c.zh,old)!==rules(c.zh,preferences)) {
      next=stale(next,'terms')
      if(c.ja) next={...next,exception:'', confirmed:next.ai?.strategy==='B' || aiChecks(next,preferences).length ? false : next.confirmed}
    }
    return next
  })
  return {...p,preferences,cues}
}

// Only compare inputs the model used. Editing a timestamp increments the target version.
// Neighbor translations and changes to unrelated glossary entries must not invalidate the result.
export function applicable(plan:Plan, item:Item, p:Project) {
  const i=item.number-1, initial=plan.snapshot, before=initial.cues[i], now=p.cues[i]
  if(p.id!==initial.id || !now || !before || now.id!==item.cueId || now.id!==before.id ||
    now.version!==before.version || now.zh!==before.zh || now.ja!==before.ja ||
    now.locked!==before.locked || now.confirmed!==before.confirmed || now.exception!==before.exception) return false
  if(plan.mode==='pair' && item.partnerId){
    const partner={...item,number:item.number+1,cueId:item.partnerId,partnerId:undefined}
    if(!applicable(plan,partner,p))return false
  }
  if(plan.mode==='fill' && (now.locked || now.ja.trim()))return false
  if(plan.strategy==='A')return true
  const a=initial.preferences||defaults, b=p.preferences||defaults
  return a.tone===b.tone && rules(before.zh,a)===rules(now.zh,b) && (plan.mode==='pair' ||
    [i-1,i+1].every(j=>initial.cues[j]?.zh===p.cues[j]?.zh))
}

export function setAttempt(p:Project, attempt:Attempt):Project {
  const list=[...(p.attempts||[])]
  const index=list.findIndex(a=>a.runId===attempt.runId)
  if(index>=0)list[index]=attempt
  else list.push(attempt)
  return {...p,attempts:list}
}
export function writeTranslation(p:Project, item:Item, result:Attempt, text:string, lock:boolean):Project {
  const cues=[...p.cues], index=item.number-1, cue=cues[index]
  const {runId,model,strategy,prompt}=result
  cues[index]={...cue, ja:text, version:cue.version+1, confirmed:false, locked:lock, exception:'',
    draft:cue.draft || (cue.ai && cue.ja ? {ja:cue.ja,model:cue.ai.model,runId:cue.ai.runId} : {ja:text,model,runId}),
    reviewReason:undefined, source:'ai', changed:false, ai:{runId,model,strategy,prompt,stale:[]}}
  return setAttempt({...p,cues},result)
}
export function resume(p:Project):Project {
  if(p.agentTasks?.some(t=>t.status==='running')) p={...p,agentTasks:p.agentTasks.map(t=>
    t.status==='running'?{...t,status:'stopped',summary:'上次任务已中断，未写入。请重新发起。'}:t)}
  if(!p.attempts?.length)return p
  const attempts=p.attempts.map((a):Attempt=>a.state==='running' || a.state==='candidate'
    ? {...a,state:'interrupted',reason:'interrupted'}:a)
  return {...p,attempts}
}
export function failed(p:Project) {
  const seen=new Map<string,Attempt>(), last=new Map<string,Attempt>()
  for(const a of p.attempts||[]) if(!a.partnerId)last.set(a.cueId,a)
  for(const c of p.cues){
    const a=last.get(c.id)
    if(!c.locked && !c.ja.trim() && a && ['interrupted','failed'].includes(a.state)) seen.set(c.id,a)
  }
  return seen
}
export function retryable(p:Project){
  return [...failed(p).keys()]
}
export const jsonBody = (data:unknown) => ({
  method:'POST',body:JSON.stringify(data),headers:{'Content-Type':'application/json'},
})

export function batchResult(raw:string|undefined,members:NonNullable<Item['members']>):string[]|string{
  if(!raw)return 'format'
  try{
    // JSON.parse alone would silently accept duplicate keys.
    if(Array.from(raw.matchAll(/"(?:[^"\\]|\\.)*"\s*:/g)).length!==1+members.length*2)return 'format'
    const data=JSON.parse(raw)
    if(!Array.isArray(data.items)||Object.keys(data).length!==1||data.items.length!==members.length)return 'mismatch'
    const texts:string[]=[]
    for(const [i,row] of data.items.entries()){
      if(!row||Object.keys(row).length!==2||row.id!==members[i].number)return 'mismatch'
      if(typeof row.ja!=='string'||!row.ja.trim())return 'empty'
      const ja=row.ja.trim().replace(/\r\n/g,'\n')
      if(/-->|[\x00-\x09\x0b-\x1f\ud800-\udfff]/u.test(ja)||ja.split('\n').some((line:string)=>!line.trim()))return 'format'
      texts.push(ja)
    }
    return texts
  }catch{return 'format'}
}
