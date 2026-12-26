import { useEffect, useRef, useState } from 'react'
import { AlertCircle, ArrowRight, Check, ChevronLeft, ChevronRight, CircleCheck, Download, KeyRound, LoaderCircle, Plus, Sparkles, Trash2, X } from 'lucide-react'
import { Modal } from './Modal'
import { pages } from './runtime'
import { KeySettings } from './web/KeySettings'
import { clock, message, pad, request, type Project } from './model'
import { defaults, failed, jsonBody, labels, retryable, why, type Plan, type Preferences, type Preview,
  type Service, type Term, type Strategy } from './translation'
import { discard } from './useTranslation'
import './translate.css'

type Tab = 'translate'|'settings'|'history'
export type TranslationEntry = {tab:Tab; single?:boolean; retry?:boolean; pair?:boolean}
type Props = {p:Project; entry:TranslationEntry; close:()=>void; save:(settings:Preferences)=>void
  run:(plan:Plan)=>void; jump:(n:number)=>void}

function Settings({value,save}:{value:Preferences;save:Props['save']}) {
  const [tone,setTone]=useState(value.tone)
  const [rows,setRows]=useState(value.terms.map(t=>({...t,variants:t.variants.join('、')})))
  const [error,setError]=useState('')
  function submit(){
    const terms:Term[]=rows.map(t=>({zh:t.zh.trim(),ja:t.ja.trim(),variants:
      [...new Set(t.variants.split(/[,，、|]/).map(v=>v.trim()).filter(v=>v && v!==t.ja.trim()))]}))
    if(terms.some(t=>!t.zh || !t.ja))return setError('请补全中文和约定日语，或移除空白行。')
    if(new Set(terms.map(t=>t.zh)).size<terms.length)return setError('中文词条重复，请把其他译名补充到允许变体中。')
    save({tone,terms})
  }
  return <>
    <h3>日语口吻</h3>
    <div className="seg tone">{(['polite','plain'] as const).map((k,i)=>
      <button key={k} aria-pressed={tone===k} onClick={()=>setTone(k)}>{i?'常体 · だ／である':'敬体 · です／ます'}</button>)}</div>
    <div className="term-heading"><h3>项目术语 <small>{rows.length}</small></h3>
      <button onClick={()=>setRows([...rows,{zh:'',ja:'',variants:''}])}><Plus/>添加术语</button></div>
    {rows.length>0 && <div className="terms">
      <div className="term"><small>中文原词</small><small>约定日语</small><small>允许变体（选填）</small></div>
      {rows.map((r,i)=><div key={i} className="term">
        {(['zh','ja','variants'] as const).map((k,j)=><input key={k} value={r[k]} aria-label={['中文原词','约定日语','允许变体'][j]+(i+1)}
          placeholder={['焖蒸','蒸らし','蒸らします'][j]}
          onChange={e=>setRows(rows.map((t,n)=>n===i?{...t,[k]:e.target.value}:t))}/>)}
        <button className="icon" aria-label={'移除词条'+(i+1)} onClick={()=>setRows(rows.filter((_,n)=>n!==i))}><Trash2/></button>
      </div>)}
    </div>}
    {!!rows.length && <small>多个变体用顿号分隔。</small>}
    {error && <p role="alert">{error}</p>}
    <div className="actions end"><button className="primary" onClick={submit}><Check/>保存翻译设置</button></div>
  </>
}

function History({p,jump,retry}:{p:Project;jump:Props['jump'];retry:()=>void}) {
  const rows=p.attempts||[]
  const positions = new Map(p.cues.map((c,i)=>[c.id,i]))
  const todo=retryable(p)
  function download(){
    const records=rows.map(r=>({...r,number:positions.has(r.cueId)?positions.get(r.cueId)!+1:null}))
    const link=document.createElement('a')
    const url=URL.createObjectURL(new Blob([JSON.stringify(records,null,2)],{type:'application/json'}))
    link.href=url;link.download='FrameLingo-runs.json';link.click()
    setTimeout(()=>URL.revokeObjectURL(url),10000)
  }
  if(!rows.length)return <p className="empty">暂无翻译记录</p>
  return <>
    <div className="term-heading"><button onClick={download}><Download/>导出记录</button>
      {!!todo.length && <button className="outline" onClick={retry}>只重试失败的 {todo.length} 句</button>}</div>
    <p>每批用量和费用计在首句，以账单为准。</p>
    <div className="attempts">{[...rows].reverse().map(a=>{
      const n=positions.get(a.cueId)
      const hasUsage=a.inputTokens!=null && a.outputTokens!=null
      return <button key={a.runId} className="attempt" disabled={n===undefined} onClick={()=>{if(n!==undefined)jump(n)}}>
        <div><strong>{n===undefined?'已重新断句':'第 '+pad(n+1)+' 句'}</strong>　{a.partnerId?'联合':a.prompt.startsWith('zh-ja.batch')?'整片':a.strategy==='B'?'增强':'逐句'} · {a.model}
          <small>{a.provider} · {a.prompt} · {new Date(a.at).toLocaleString('zh-CN',{hour12:false})}</small>
          <small>{(a.ms/1000).toFixed(2)} 秒　{hasUsage?'输入 '+a.inputTokens+' / 输出 '+a.outputTokens+' tokens':'用量未知'}
           　{a.estimatedCny!=null?'约 ¥'+a.estimatedCny:'费用未知'}</small>
          {!!a.reason && <small className="warn">{why(a.reason)}</small>}</div>
        <span className={a.reason?'warn':''}>{labels[a.state]}</span><ChevronRight/></button>
    })}</div>
  </>
}

export function ServiceSettings(){
  const [service,setService]=useState<Service>()
  const [error,setError]=useState('')
  const [version,reload]=useState(0)
  useEffect(()=>{
    let active=true
    request('translation/status').then(r=>r.json()).then(value=>{
      if(active){setService(value);setError('')}
    }).catch(e=>{if(active)setError(message(e))})
    return ()=>{active=false}
  },[version])
  const refresh=()=>reload(v=>v+1)
  if(error)return <p role="alert">{error}<button onClick={refresh}>重试</button></p>
  return service?<Status service={service} refresh={refresh}/>:<LoaderCircle className="spin"/>
}

function Status({service,refresh}:{service:Service;refresh?:()=>void}){
  const [open,setOpen]=useState(false)
  if(pages)return <KeySettings service={service} refresh={refresh}/>
  return <div className="provider">
    <div>{service.configured?<CircleCheck/>:<KeyRound/>}
      <div><b>{service.configured?service.model:'尚未配置模型'}</b>
        {service.configured && <small>{service.endpoint}</small>}</div>
      {refresh && <button onClick={()=>setOpen(!open)}>{open?'收起':'配置说明'}</button>}
    </div>
    {open && <div className="config-help">
      <p>双击「配置翻译.cmd」填写接口地址、模型和密钥，保存后重新打开此窗口。</p>
    </div>}
  </div>
}

export function ReviewRequest({plan,back,send,queued=false}:{plan:Plan;back:()=>void;send:()=>void;queued?:boolean}){
  const {preview:v,mode}=plan
  const [idx,setIdx]=useState(0)
  const item=v.items[idx], count=v.items.length
  const total=v.items.reduce((sum,r)=>sum+(r.members?.length||1),0)
  const data=JSON.parse(item.body.messages[1].content) as {zh:string;items?:{id:number;zh:string;before?:string;after?:string;terms?:Term[];tone?:string}[];before?:string;after?:string;tone?:string;terms?:Term[]}
  return <>
    <Status service={v}/>
    <div className="review-title"><b>{item.members?'整片翻译 · '+total+' 句 · '+count+' 批':<>第 {pad(item.number)} 句 · {mode==='pair'?'与下一句联合重译':plan.strategy==='B'?'参考上下文':'逐句独立翻译'}</>}</b>
      {count>1 && <div><button className="icon" aria-label="上个请求" disabled={!idx} onClick={()=>setIdx(idx-1)}><ChevronLeft/></button>
        <select aria-label="预览句子" value={idx} onChange={e=>setIdx(+e.target.value)}>{v.items.map((t,i)=>
          <option key={t.cueId} value={i}>{i+1} / {count}</option>)}</select>
        <button className="icon" aria-label="下个请求" disabled={idx===count-1} onClick={()=>setIdx(idx+1)}><ChevronRight/></button></div>}
    </div>
    <div className={item.members?"request-preview batch-preview":"request-preview"}>
      {data.before && <div><small>前句</small>{data.before}</div>}
      {data.items?data.items.map(row=><div key={row.id} className="target"><small>第 {row.id} 句</small><span>{row.zh}
        {item.members && <small>{[row.tone,row.before&&'前句 '+row.before,row.after&&'后句 '+row.after,
          ...row.terms?.map(t=>t.zh+' → '+t.ja)||[]].filter(Boolean).join(' · ')}</small>}</span></div>):
        <div className="target"><small>待译</small>{data.zh}</div>}
      {data.after && <div><small>后句</small>{data.after}</div>}
      {data.tone && <div><small>口吻</small>{data.tone}</div>}
      {data.terms?.map(t=><div key={t.zh}><small>术语</small>{t.zh} → {t.ja}{t.variants.length?'（'+t.variants.join('、')+'）':''}</div>)}
    </div>
    <details><summary>{pages&&!v.configured?'查看预览正文':'查看实际请求正文'}</summary><pre>{JSON.stringify(item.body,null,2)}</pre></details>
    {v.configured && <div className="notice"><AlertCircle/><div>
      {item.members?'确认后自动发送 '+count+' 批。':count>1?'逐句确认，本次发送 1 句。':''}
      仅发送预览中的文本，可能产生费用。
      {v.inputRate!=null && v.outputRate!=null && <div>每百万 tokens 输入 ¥{v.inputRate}，输出 ¥{v.outputRate}。</div>}
    </div></div>}
    <div className="actions end"><button onClick={back}>{queued?'取消后续翻译':'返回'}</button>
      {item.members?<button disabled={!v.configured} className="primary" onClick={send}><Sparkles/>确认翻译 {total} 句</button>:idx>0?<button className="outline" onClick={()=>setIdx(0)}>回到首句确认</button>:
        <button disabled={!v.configured} className="primary" onClick={send}><Sparkles/>确认发送 {mode==='pair'?2:1} 句</button>}</div>
  </>
}

export function TranslationPanel({p,entry,close,save,run,jump}:Props){
  const [tab,setTab]=useState<Tab>(entry.tab)
  const failures=failed(p)
  const todo=[...failures.keys()]
  const available=p.cues.filter(c=>!c.locked&&!c.ja.trim()).map(c=>c.id)
  const [mode,setMode]=useState<'candidate'|'fill'|'retry'|'pair'>(entry.pair?'pair':entry.retry?'retry':entry.single||!available.length?'candidate':'fill')
  const failedStrategies=new Set([...failures.values()].map(a=>a.strategy))
  const retryStrategy=failedStrategies.size===1 && failedStrategies.has('A')?'A':'B'
  const [strategy,setStrategy]=useState<Strategy>(entry.retry?retryStrategy:'B')
  const [plan,setPlan]=useState<Plan>()
  const [individual,setIndividual]=useState(false)
  const [pending,setPending]=useState(false)
  const [error,setError]=useState('')
  const ticket=useRef<string|null>(null)
  const live=useRef(true)
  const prefs=p.preferences || defaults
  const ids=mode==='pair'?p.cues.slice(p.selected,p.selected+2).map(c=>c.id):mode==='retry'?todo:mode==='fill'?available:[p.cues[p.selected].id]
  const multiple=(mode==='fill'||mode==='retry') && ids.length>1
  const group=multiple && strategy==='B' && !individual
  useEffect(()=>{
    live.current=true
    return ()=>{live.current=false;discard(ticket.current)}
  },[])
  async function preview(){
    if(pending || !ids.length)return
    setPending(true);setError('')
    const selectedMode=mode==='retry'?'fill':mode
    try{
      const response=await request('translation/preview',jsonBody({project:p,mode:selectedMode,strategy,targets:ids,...(group?{group}:{})}))
      const view:Preview=await response.json()
      if(!live.current){discard(view.batch);return}
      ticket.current=view.batch
      setPlan({snapshot:p,mode:selectedMode,strategy,preview:view})
    }catch(e){setError(message(e))}
    finally{setPending(false)}
  }
  return <Modal title={plan?'确认发送内容':'AI 翻译'} close={close}>
    {plan?<ReviewRequest plan={plan} back={()=>{discard(ticket.current);ticket.current=null;setPlan(undefined)}}
      send={()=>{ticket.current=null;run(plan)}}/>:<>
      <div className="seg ai-tabs">{(['translate','settings','history'] as const).map((k,i)=>
        <button key={k} disabled={pending} aria-pressed={tab===k} onClick={()=>setTab(k)}>{['生成日译','口吻与术语','调用记录'][i]}</button>)}</div>
      {tab==='translate' && <>
        <ServiceSettings/>
        <h3>翻译范围</h3>
        <div className="radios">
          {!!available.length && <label className="full-range"><input type="radio" name="mode" checked={mode==='fill'} onChange={()=>setMode('fill')}/>
            <div>整片翻译 · 未译 {available.length} 句</div></label>}
          <label><input type="radio" name="mode" checked={mode==='candidate'} onChange={()=>setMode('candidate')}/>
            <div>当前第 {pad(p.selected+1)} 句</div></label>
          {p.cues[p.selected+1] && <label><input type="radio" name="mode" checked={mode==='pair'} onChange={()=>{setMode('pair');setStrategy('B')}}/>
            <div>与下一句联合重译</div></label>}
          {!!todo.length && <label><input type="radio" name="mode" checked={mode==='retry'} onChange={()=>{setMode('retry');setStrategy(retryStrategy)}}/>
            <div>只重试失败的 {todo.length} 句</div></label>}
        </div>
        {mode==='retry' && failedStrategies.size>1 && <p>失败句包含两种策略，请确认本次统一使用的策略。</p>}
        {mode!=='pair' && <><h3>翻译方式</h3><div className="seg tone"><button aria-pressed={strategy==='B'} onClick={()=>setStrategy('B')}>参考上下文</button>
          <button aria-pressed={strategy==='A'} onClick={()=>setStrategy('A')}>逐句独立翻译</button></div></>}
        {multiple && strategy==='B' && <label className="individual"><input type="checkbox" checked={individual}
          onChange={e=>setIndividual(e.target.checked)}/>逐句确认</label>}
        {error && <p role="alert">{error}</p>}
        <div className="actions end"><button onClick={close}>取消</button>
          <button disabled={pending || !ids.length} className="primary" onClick={preview}>
            {pending?<LoaderCircle className="spin"/>:<ArrowRight/>}预览发送内容</button></div>
      </>}
      {tab==='settings' && <Settings value={prefs} save={settings=>{save(settings);setTab('translate')}}/>}
      {tab==='history' && <History p={p} jump={jump} retry={()=>{setMode('retry');setStrategy(retryStrategy);setTab('translate')}}/>}
    </>}
  </Modal>
}

export function Compare({p,text,partnerJa,choose}:{p:Project;text:string;partnerJa?:string;choose:(accept:boolean)=>void}) {
  const c=p.cues[p.selected]
  if(partnerJa)return <Modal title="联合重译 · 比较两句" close={()=>choose(false)}>
    {[text,partnerJa].map((ja,i)=>{
      const row=p.cues[p.selected+i]
      return <section key={row.id} className="pair-comparison">
        <small>第 {p.selected+i+1} 句　{clock(row.start,true)} – {clock(row.end,true)}</small>
        <b>{row.zh}</b>
        <div className="choice"><small>当前译文{row.locked?' · 已锁定':''}</small><div lang="ja">{row.ja||'尚无译文'}</div></div>
        <div className="choice new"><small>模型候选</small><div lang="ja">{ja}</div></div>
      </section>
    })}
    <p>采用会同时替换两句，包括已锁定的译文。时间码保持不变。</p>
    <div className="actions end"><button onClick={()=>choose(false)}>保留原稿</button>
      <button className="primary" onClick={()=>choose(true)}>采用两句并锁定</button></div>
  </Modal>
  return <Modal title={'第 '+pad(p.selected+1)+' 句 · 比较译文'} close={()=>choose(false)}>
    <p>{c.zh}</p><div className="choice"><small>当前译文{c.locked?' · 已锁定':''}</small><div lang="ja">{c.ja||'尚无译文'}</div></div>
    <div className="choice new"><small>模型候选</small><div lang="ja">{text}</div></div>
    <div className="actions end"><button onClick={()=>choose(false)}><X/>保留原稿</button>
      <button className="primary" onClick={()=>choose(true)}><Check/>采用并锁定</button></div>
  </Modal>
}
