import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Check, ChevronDown, ChevronsRight, Download, History, ListChecks, LoaderCircle, Play, Settings2, ShieldCheck, Sparkles, Undo2, X } from 'lucide-react'
import { clock, request, type Project } from '../model'
import { Modal } from '../Modal'
import { ServiceSettings } from '../TranslationPanel'
import type { Service } from '../translation'
import { maxCalls, undoable, type AgentTask, type Row } from './records'
import type { Agent } from './useAgent'
import { Composer } from './Composer'
import { Suggestions } from './Starters'

const kinds={chat:'视频问答',rewrite:'修改字幕',search:'查找字幕',play:'定位回放',review:'只读复核',clarify:'确认范围',undo:'撤销修改'}
const labels={found:'匹配',pending:'待处理',skipped:'已跳过',kept:'保留原句',advice:'建议',applied:'已采用',restored:'已恢复',conflict:'有冲突'}
export function AgentToggle({agent:a}:{agent:Agent}){
  return <button className="agent-toggle" aria-label="剪辑助手" title="分析视频、回答问题或修改字幕" aria-expanded={a.visible} aria-controls="agent-panel"
    onClick={()=>a.setVisible(!a.visible)}><Sparkles/>剪辑助手{a.busy&&!a.visible&&<span>{a.expired?'已过期':a.phase?.type==='preview'||a.phase?.type==='draft'?'待确认':a.phase?.type==='error'?'需处理':'执行中'}</span>}</button>
}
function exportTrace(p:Project){
  const records=p.agentTasks?.map(({id,kind,status,at,ms,prompt,calls,steps,rows,undoOf})=>({
    id,kind,status,at,ms,prompt,calls,undoOf,steps:steps.map(s=>s.includes(' · 试检')?s.split(' · ').slice(0,2).join(' · '):s),
    rows:rows.map(({number,state,version,undone,after,before,cueId})=>({
      number,state,version,undone,beforeVersion:before?.version,
      confirmedNow:after && p.cues.find(c=>c.id===cueId)?.confirmed,
    })),
  }))
  const link=document.createElement('a')
  link.href=URL.createObjectURL(new Blob([JSON.stringify(records,null,2)],{type:'application/json'}))
  link.download='FrameLingo-agent.json'
  link.click()
  setTimeout(()=>URL.revokeObjectURL(link.href),10000)
}
function Trace({task:t}:{task:AgentTask}){
  return <details className="agent-trace"><summary><ListChecks/>执行记录 · {t.calls.length? t.calls.length+' 次请求':'本地 · 0 次请求'}<ChevronDown/></summary>
    <ol>{t.steps.map((s,i)=><li key={i}>{s}</li>)}</ol>
    {t.calls.map((c,i)=><div key={i}>#{i+1} {c.provider} · {c.model} · {c.outcome} · {c.ms} ms
      {c.inputTokens!=null && ' · 输入 '+c.inputTokens}{c.outputTokens!=null && ' / 输出 '+c.outputTokens}
      {c.estimatedCny!=null && ' · 估算 ¥'+c.estimatedCny}</div>)}
    <small>{t.prompt} · {t.ms/1000} s · {t.id.slice(0,8)}</small>
  </details>
}
type Props={p:Project;agent:Agent;replay:(i:number)=>void;disabled:boolean;saved:boolean;pause:()=>void}
function highlight(value:string,other:string){
  const tokens=(s:string)=>s.match(/[0-9０-９]+(?:[.．][0-9０-９]+)?|[^0-9０-９]/gu)||[]
  const a=tokens(value),b=tokens(other)
  let from=0,end=a.length,right=b.length
  while(from<end && a[from]===b[from])from++
  while(end>from && right>from && a[end-1]===b[right-1]){end--;right--}
  return <>{a.slice(0,from).join('')}<mark>{a.slice(from,end).join('')}</mark>{a.slice(end).join('')}</>
}
function Result({r,p,replay}:{r:Row;p:Project;replay:Props['replay']}){
  const n=p.cues.findIndex(c=>c.id===r.cueId), c=p.cues[n]
  const changed=!c||c.version!==r.version
  const original=r.before || (!changed?c:undefined)
  const state=r.undone?'已撤销':r.after && c?.confirmed && c.ja===r.after.ja?'人工已确认':labels[r.state]
  return <div className={'agent-result '+r.state}>
    <div className="agent-number">
      <button onClick={()=>replay(n)} disabled={!c} title="定位并回放"><Play/>第 {r.number} 句 <code>{clock(r.start)}</code> 回放</button>
      <span>{state}</span>
    </div>
    {original && <div className="agent-zh">{original.zh}</div>}
    {r.after && r.after.zh!==original?.zh && <div className="agent-new"><b>改后中文</b>{highlight(r.after.zh,original?.zh||'')}</div>}
    {original && <div className="agent-old" lang="ja">{r.after && r.after.ja!==original.ja?<><b>原译</b>{highlight(original.ja,r.after.ja)}</>:original.ja||'暂无日译'}</div>}
    {r.after && r.after.ja!==original?.ja && <div lang="ja" className="agent-new"><b>{r.undone||changed?'改后':'现译'}</b>{highlight(r.after.ja,original?.ja||'')}</div>}
    <div className="agent-reason">{r.reason}</div>
    {r.check&&<small>{r.check}</small>}
    {changed&&!r.undone && <small>{c?'当前内容或状态已更新':'原句已删除或重新断句'}</small>}
  </div>
}
function Turn({task:t,agent:a,p,replay,disabled,saved}:Props & {task:AgentTask}){
  const [all,setAll]=useState(false)
  const running=t.status==='running'
  const pending=t.rows.filter(r=>r.state==='pending')
  const skipped=t.rows.filter(r=>r.state==='skipped')
  const reverted=t.rows.some(r=>r.undone)&&!undoable(t)
  return <div className="agent-turn" data-task={t.id}>
    <div className="agent-user">{a.questions[t.id]||kinds[t.kind]}</div>
    <div className="agent-response">
      <strong className={t.kind==='chat'&&!running?'chat-text':''}>{running?t.kind==='chat'?(t.rows.length?'参考 '+t.rows.length+' 句字幕':'参考指定时间的画面'):'已选 '+t.rows.length+' 句 · 跳过 '+skipped.length+' 句':reverted?'本次改动已撤销':t.summary}</strong>
      {running && <div className="agent-stage">{t.steps.at(-1)}</div>}
      {running&&!!skipped.length&&<div className="skip-list">{skipped.map(r=><div key={r.cueId}>第 {r.number} 句 · {r.reason}</div>)}</div>}
      {running&&t.kind!=='chat'&&<div className="pending-targets">
        {pending.slice(0,3).map(r=><div key={r.cueId} className="scope-row">
          <small>第 {r.number} 句 · {clock(r.start)}</small>
          {p.cues[r.number-1]?.zh}<div lang="ja">{p.cues[r.number-1]?.ja}</div>
        </div>)}
        {pending.length>3&&<small>可在请求正文查看全部目标句。</small>}
      </div>}
      {(running||t.kind==='chat'?[]:all?t.rows:t.rows.slice(0,3)).map(r=><Result key={r.cueId} r={r} p={p} replay={replay}/>)}
      {!running&&t.kind!=='chat'&&t.rows.length>3 && <button className="agent-more" onClick={()=>setAll(!all)}>{all?'收起结果':'查看全部 '+t.rows.length+' 句'}<ChevronDown/></button>}
      <div className="agent-turn-end">
        <Trace task={t}/>
        {undoable(t) && <button className="agent-revert" disabled={a.busy||disabled} onClick={()=>a.revert(t.id)} title={saved?'逐句检查后恢复':'保存完成后仍可撤销'}>
          <Undo2/>撤销本次</button>}
      </div>
    </div>
  </div>
}
function Connection({close}:{close:()=>void}){
  return <Modal title="助手模型设置" close={close}>
    <ServiceSettings/>
    <div className="actions end"><button className="primary" onClick={close}>完成设置</button></div>
  </Modal>
}
function Approval({agent:a,settings}:{agent:Agent;settings:()=>void}){
  const [detail,show]=useState(false)
  function cancel(){a.cancel()}
  const dropFrames=a.canDropFrames&&<button className="agent-detail" onClick={a.textOnly}>仅用字幕</button>
  const phase=a.phase!
  if(a.expired)return <div className="agent-approval">内容已变，预览已失效。<button onClick={cancel}>结束任务</button></div>
  if(phase.type==='draft'){
    const j=phase.job
    return <div className="agent-approval draft-preview">
      <strong>核对修改 · {j.candidates.size} 句</strong>
      <div>{j.t.summary}</div>
      {j.targets.map(i=>{
        const c=j.snapshot.cues[i],next=j.candidates.get(c.id)
        if(!next)return null
        return <div className="agent-result" key={c.id}>
          <b>第 {i+1} 句 · {clock(c.start)}</b>
          {next.zh!==c.zh&&<><div className="agent-old">{highlight(c.zh,next.zh!)}</div><div className="agent-new">{highlight(next.zh!,c.zh)}</div></>}
          {next.ja!==c.ja&&<><div className="agent-old">{highlight(c.ja,next.ja)}</div><div className="agent-new">{highlight(next.ja,c.ja)}</div></>}
        </div>
      })}
      <div className="agent-actions"><button onClick={cancel}>放弃修改</button>
        <button className="primary" onClick={a.applyDraft}>应用 {j.candidates.size} 句修改</button></div>
    </div>
  }
  if(phase.type!=='preview')return <div className="agent-approval" role="status">
    {phase.type==='error'?<>{phase.reason}<div>{dropFrames}<button onClick={settings}>模型设置</button>
      <button className="outline" onClick={a.refresh}>重试并重新预览</button></div></>:
    <span><LoaderCircle className="spin"/>{phase.type==='sending'?'等待模型返回…':'正在准备预览…'}</span>}
    <button onClick={cancel}>取消任务</button>
  </div>
  const view=phase.view,body=view.items[0].body
  const content:unknown=body.messages[1].content
  const frames=Array.isArray(content)?content.slice(1):[]
  const data=JSON.parse(Array.isArray(content)?content[0].text:String(content))
  const count=data.mode==='chat'?null:maxCalls-data.remainingIncludingThis+1
  const nums=data.targets.map((t:{number:number})=>t.number)
  const range=nums.length>10&&nums.at(-1)-nums[0]+1===nums.length?nums[0]+'–'+nums.at(-1):nums.join('、')
  const title=data.mode==='chat'?(data.partialAnswers?'汇总分段回答':'视频对话'+(data.batches>1?' · 第 '+data.batch+' / '+data.batches+' 批':'')):
    '第 '+count+' 次请求 · '+(data.toolResults.length?'回传工具结果':data.mode==='review'?'只读复核':'选择工具或改写')
  data.toolResults??=[]
  const neighbors=data.toolResults.flatMap((v:{context?:{number:number}[]})=>v.context?.map(x=>'#'+x.number)??[])
  const terms=data.toolResults.flatMap((v:{terms?:{zh:string}[]})=>v.terms?.map(x=>x.zh)??[])
  return <div className="agent-approval">
    <strong>{title}</strong>
    {view.configured?<div className="agent-service">{view.providerName || new URL(view.endpoint).host} · {view.model}</div>:
      <div className="agent-service">尚未配置模型，当前未发送。</div>}
    <div>{data.partialAnswers?'将发送前面各段的回答':!nums.length?'指定时间没有字幕，仅使用画面。':<>第 {range} 句 · 中文、已有日译、{data.mode==='chat'?'时间码和相关术语':'目标与检查结果'}</>}</div>
    {frames.length>0?<><div className="frame-strip">{frames.map((f,i)=><figure key={i}><img src={f.image_url.url} alt={'抽帧 '+(i+1)}/><figcaption>{clock(data.frameTimesMs[i])}</figcaption></figure>)}</div>
      <b>将发送以上 {frames.length} 张截图，需要支持图片的模型。</b>{dropFrames}</>:data.mode==='chat'&&<small>只发送文字，不含画面或声音。字幕草稿需确认后应用。</small>}
    {data.prior&&<div>包含同一范围的上一轮问答</div>}
    {!!neighbors.length && <div>只读邻句中文 · {neighbors.join('、')}</div>}
    {!!terms.length && <div>命中术语及变体 · {terms.join('、')}</div>}
    {data.toolResults.some((v:{results?:unknown})=>v.results) && <div>包含上轮候选及本地试检结果</div>}
    <button className="agent-detail" onClick={()=>show(true)}>查看实际请求正文 <ChevronsRight/></button>
    <small>本次只发 1 个请求，可能收费。{count && '每个任务最多 '+maxCalls+' 次。'}</small>
    <div className="agent-actions">

      <button onClick={cancel}>取消</button>
      {view.configured?<button className="primary" disabled={!view.batch} onClick={()=>{void a.confirm(view)}}>确认发送本次</button>:
        <button className="primary" onClick={settings}>配置模型</button>}</div>
    {detail && <Modal title={title} close={()=>show(false)}>
      <p>{view.endpoint || '尚未启用服务'} · {view.model}</p>
      <div className="request-preview agent-preview"><div><small>用户目标</small>{data.goal}</div>
        {data.prior&&<div><small>上轮问答</small><span>{data.prior.question}<br/>{data.prior.answer}</span></div>}
        {data.targets.map((t:{number:number;zh:string;ja:string})=><div key={t.number} className="target">
          <small>第 {t.number} 句</small><span>{t.zh}<br/>{t.ja}</span></div>)}
        {data.toolResults.map((v:{context?:{number:number;zh:string}[];terms?:{zh:string;ja:string;variants:string[]}[]},i:number)=>
          <div key={i} className="agent-feedback">
            {v.context?.map(c=><div key={c.number}><small>邻句 #{c.number}</small>{c.zh}</div>)}
            {v.terms?.map(t=><div key={t.zh}><small>命中术语</small>{t.zh} → {[t.ja,...t.variants].join('、')}</div>)}
          </div>)}
      </div>
      <h3>实际请求正文</h3><pre>{JSON.stringify(body,null,2)}</pre>
      <div className="actions end"><button onClick={()=>show(false)}>返回确认</button></div>
    </Modal>}
  </div>
}

function Activity({a}:{a:Agent}){
  const phase=a.phase
  if(!phase)return null
  const waiting=phase.type==='preview'||phase.type==='draft'
  return <span className="agent-activity" role="status">{a.expired?'已过期':waiting?'待确认':phase.type==='sending'?'执行中':phase.type==='error'?'需处理':'准备中'}</span>
}
export function AgentPanel(props:Props){
  const {p,agent:a}=props
  const [settings,configure]=useState(false)
  const [draft,write]=useState('')
  const [history,setHistory]=useState(false)
  const [opened,markOpened]=useState(a.visible)
  const jump=useRef<string|undefined>(undefined)
  const [limit,more]=useState(8)
  const list=useRef<HTMLDivElement>(null)
  const [service,setService]=useState<Service>()
  const tasks=p.agentTasks||[],last=tasks.at(-1)
  const welcome=!last&&!a.busy
  useEffect(()=>{
    if(!a.visible||settings)return
    let stale=false
    request('translation/status').then(r=>r.json()).then(v=>{if(!stale)setService(v)}).catch(()=>{if(!stale)setService(undefined)})
    return ()=>{stale=true}
  },[a.visible,settings,a.phase?.type])
  useLayoutEffect(()=>{
    const el=list.current
    if(!a.visible||!el)return
    const target=Array.from(el.querySelectorAll<HTMLElement>('.agent-turn')).find(t=>t.dataset.task===(jump.current??last?.id))
    el.scrollTop=target?target.offsetTop-12:0
    jump.current=undefined
  },[last?.id,last?.status,last?.steps.length,a.phase,a.visible,welcome,limit,history])
  useEffect(()=>{
    if(!a.visible)return
    markOpened(true)
    const phone=window.matchMedia('(max-width:900px)')
    function reveal(){if(phone.matches)document.getElementById('agent-panel')?.scrollIntoView({block:'center'})}
    reveal()
    phone.addEventListener('change',reveal)
    return ()=>phone.removeEventListener('change',reveal)
  },[a.visible])
  if(!opened&&!a.visible)return null
  const model=service?.configured?service.model:'模型设置'
  return <section className="card agent-panel" hidden={!a.visible} id="agent-panel" aria-label="剪辑助手对话">
    <div className="agent-head"><Sparkles/><h2>剪辑助手</h2><Activity a={a}/>
      <button className="icon" disabled={!tasks.length} aria-label="任务历史" title="任务历史" onClick={()=>setHistory(true)}><History/></button>
      <button className="icon" disabled={!tasks.length} aria-label="导出助手摘要" title="导出执行摘要，不含字幕正文" onClick={()=>exportTrace(p)}><Download/></button>
      <button className="icon" title="收起助手" aria-label="收起助手" onClick={()=>a.setVisible(false)}><X/></button>
    </div>
    {a.busy&&a.phase?.type!=='draft'&&<div className="agent-steps">
      <span><Check/>已选范围</span><span aria-current={a.phase?.type!=='sending'?'step':undefined}>核对发送</span>
      <span aria-current={a.phase?.type==='sending'?'step':undefined}>执行与复查</span>
    </div>}

      <div className="agent-list" ref={list} aria-live="polite">
        {welcome?<div className="agent-welcome">
          <h3>想聊聊这段视频，还是改改字幕？</h3>
          <p>直接提问，或说明要改哪里。例如「开头为什么不够吸引人？」或「把全片日译改得更口语」。</p>
          <Suggestions choose={write}/>
          <small><ShieldCheck/>手改、锁定和已确认的译文受保护。</small>
        </div>:<>
          {tasks.length>limit && <button className="agent-more" onClick={()=>{jump.current=tasks[Math.max(0,tasks.length-limit-8)].id;more(limit+8)}}>查看更早的记录</button>}
          {tasks.slice(-limit).map(t=><Turn key={t.id} task={t} {...props}/>)}
        </>}
      </div>
      {a.busy&&<Approval agent={a} settings={()=>configure(true)}/>}
    <div hidden={a.busy}><Composer {...props} draft={draft} write={write}/></div>
    <div className="agent-bottom">
      <button disabled={a.phase?.type==='sending'} title={'助手模型设置 · '+model} aria-label="助手模型设置" onClick={()=>configure(true)}>
        <Settings2/><span>{model}</span><ChevronDown/>
      </button>
      <small>{!service?.configured?'本地查找可用':service.local?'本地模型':'逐次确认发送'}</small>
    </div>
    {history&&<Modal title="任务历史" close={()=>setHistory(false)}>
      <div className="task-history">{tasks.slice().reverse().map((t,i)=><button key={t.id} onClick={()=>{
        more(Math.max(limit,i+1));jump.current=t.id;setHistory(false)
      }}>
        <span>{kinds[t.kind]}<small>{new Date(t.at).toLocaleString('zh-CN')}</small></span>
        <span>{t.status==='running'?'当前任务':t.summary}</span>
      </button>)}</div>
    </Modal>}
    {settings && <Connection close={()=>{configure(false);a.refresh()}}/>}
  </section>
}
