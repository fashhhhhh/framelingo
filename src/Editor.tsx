import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Check, CheckCheck, CircleAlert, CircleCheck, Clock3, LockKeyhole, LockKeyholeOpen, Pencil, RotateCcw, Sparkles } from 'lucide-react'
import { Modal } from './Modal'
import { why, type Attempt } from './translation'
import { type Cue, type Issue, type Project, clock, missing, pad, readTime, numbers } from './model'

export function Inspection({p, issues, edit, accept, children}: {
  children: ReactNode
  p:Project; issues:Issue[]; edit:()=>void; accept:()=>void
}) {
  const c = p.cues[p.selected]
  return <section className="card inspect">
    <div className="section-title"><h2>本句检查</h2><code>第 {pad(p.selected+1)} 句</code></div>
    {missing(c) ? <div className="notice"><CircleAlert/><div><b>需要补全字幕</b>
      <div>{!c.zh.trim()?'请先补充中文原文。':!c.ja.trim()?'填写日语译文后，可检查数字是否一致。':'请移除空白行或时间分隔符。'}</div></div></div>
      : issues.length && !c.exception ? issues.map(item=><div className="notice" key={item.title}>
        <CircleAlert/><div><b>{item.title}</b><div>{item.text}</div></div></div>) :
      <div className="notice ok"><CircleCheck/><div><b>{c.exception?'已接受本句例外':c.confirmed?'已人工确认':'未发现规则疑点'}</b>
        <div>{c.exception || '请结合原片核对语义、称谓和日语表达。'}</div></div></div>}
    <div className="inspect-foot">
      <span title={c.ai?.model}>{c.source==='rule'?'助手 · 本地纠正':c.ai?.strategy==='agent'?'助手 · 模型改写':c.source==='sample'?'原始译文':c.source==='manual'?'人工编辑':c.source==='ai'?'AI · '+(c.ai?.strategy==='B'?'参考上下文':'独立翻译'):'待翻译'}</span>
      <button onClick={edit}><Pencil/>修改原文</button>
      {!!issues.length && !missing(c) && <button onClick={accept}>{c.exception?'撤销例外':'接受例外'}</button>}
    </div>
    {children}
  </section>
}

export function ChangeDialog({p, type, close, apply}:{
  p:Project; type:'source'|'time'|'exception'|'rename'; close:()=>void
  apply:(patch:Partial<Cue>,name?:string)=>void
}) {
  const i=p.selected, c=p.cues[i]
  const [zh,setZh]=useState(c.zh)
  const [start,setStart]=useState(clock(c.start,true))
  const [end,setEnd]=useState(clock(c.end,true))
  const [reason,setReason]=useState('')
  const [name,setName]=useState(p.name)
  const [error,setError]=useState('')
  const titles={source:'修改中文原文', time:'调整时间码', exception:'接受本句例外',rename:'重命名项目'}
  function submit(){
    if(type==='time') {
      const a=readTime(start),b=readTime(end)
      if(!Number.isFinite(a+b) || a>=b) return setError('时间格式有误，或结束时间不晚于起点。')
      if(a<p.cues[i-1]?.start || a>p.cues[i+1]?.start) return setError('起点须位于相邻字幕起点之间。')
      if(a===c.start && b===c.end) return close()
      apply({start:a,end:b})
    } else if(type==='source') {
      if(zh===c.zh) return close()
      if(zh.split('\n').some(t=>!t.trim()) || zh.includes('-->')) return setError('原文不能包含空白行或时间分隔符。')
      apply({zh})
    } else if(type==='exception') {
      if(!reason.trim()) return setError('请简述保留原译的原因。')
      apply({exception:reason.trim()})
    } else {
      if(!name.trim()) return setError('请输入项目名称。')
      apply({},name.trim())
    }
  }
  return <Modal title={titles[type]} close={close}>
    {type==='source' && <><p>修改中文后会保留日语译文，并提示重新复核。</p>
      {c.original && <div className="original"><small>识别原稿　{clock(c.original.start,true)} → {clock(c.original.end,true)}</small>
        <div>{c.original.zh}</div>
        {p.asr && <small>{p.asr.model} · {p.asr.device}　共 {p.cues.length} 句，已改 {p.cues.filter(x=>x.original && x.original.zh!==x.zh).length} 句</small>}
      </div>}
      <textarea rows={4} autoFocus aria-label="中文原文" value={zh} onChange={e=>setZh(e.target.value)}/></>}
    {type==='time' && <><p>格式为 分:秒.毫秒 或 时:分:秒.毫秒，修改只影响本句。</p>
      <div className="times"><label>开始时间<input autoFocus value={start} onChange={e=>setStart(e.target.value)}/></label>
      <label>结束时间<input value={end} onChange={e=>setEnd(e.target.value)}/></label></div></>}
    {type==='exception' && <><p>仅对当前句的现有内容有效。修改字幕后将重新检查。</p>
      <textarea aria-label="例外理由" rows={3} placeholder="请说明原因，例如单位经过了换算" autoFocus value={reason} onChange={e=>setReason(e.target.value)}/></>}
    {type==='rename' && <label className="field">项目名称<input autoFocus value={name} maxLength={160} onChange={e=>setName(e.target.value)}/></label>}
    {error && <p role="alert">{error}</p>}
    <div className="actions end"><button onClick={close}>取消</button><button className="primary" onClick={submit}>确定</button></div>
  </Modal>
}

function Japanese({c, flag}:{c:Cue; flag:boolean}) {
  if (!c.ja) return <span className="placeholder">填写日语译文…</span>
  if(!flag) return c.ja
  const left=numbers(c.zh)
  return c.ja.split(/([0-9０-９]+(?:[.．][0-9０-９]+)?)/g).map((t,i)=>{
    if(i%2===0) return t
    const j=left.indexOf(numbers(t)[0])
    if(j<0) return <mark key={i}>{t}</mark>
    left.splice(j,1)
    return t
  })
}

type RowProps = {
  c:Cue; i:number; active:boolean; playing:boolean; flagged:boolean; focus:boolean
  choose:(typing:boolean)=>void; time:()=>void; patch:(d:Partial<Cue>)=>void; confirm:()=>void
  onTyping:(state:boolean)=>void
  translate:()=>void; busy:boolean; failure?:Attempt
}
export function Row({c,i,active,playing,flagged,focus,choose,time,patch,confirm,onTyping,translate,busy,failure}:RowProps) {
  const area = useRef<HTMLTextAreaElement>(null)
  const [editing,setEditing]=useState(false)
  useLayoutEffect(()=>{
    const el=area.current
    if(!el) return
    if(focus && !editing) el.focus({preventScroll:true})
    function fit(){
      if(!el)return
      el.style.height='auto'
      el.style.height=el.scrollHeight+2+'px'
    }
    fit()
    let width=el.clientWidth
    const observer=new ResizeObserver(()=>{
      if(width!==el.clientWidth){width=el.clientWidth;fit()}
    })
    observer.observe(el)
    window.addEventListener('resize',fit)
    return ()=>{observer.disconnect();window.removeEventListener('resize',fit)}
  },[c.ja,active,focus,editing])
  return <article className={'cue '+(active?'selected ':'')+(playing?'playing':'')} data-index={i}
    onClick={e=>{if(!(e.target as HTMLElement).closest('button,textarea'))choose(false)}}>
    <button className="timestamp" title="定位到本句" onClick={()=>choose(false)}>
      <b>{pad(i+1)}{playing && <i/>}</b><span>{clock(c.start,true)}</span><span>{clock(c.end,true)}</span>
    </button>
    <div className="cue-content">
      <div className="cue-head">
        <div className="chinese">{c.zh}</div>
        <span className={'status '+(flagged||failure?'warn':c.confirmed?'green':'')} title={failure && why(failure.reason)}>
          {c.locked && <LockKeyhole/>}{failure?<><CircleAlert/>{failure.state==='interrupted'?'已中断':failure.reason==='skipped'?'未发送':'翻译失败'}</>:flagged?<><CircleAlert/>有疑点</>:c.confirmed?<><Check/>已确认</>:c.ja.trim()?'待确认':'未翻译'}
        </span>
      </div>
      {active ? <>
        {failure && <div className="notice">{why(failure.reason)}。可手动编辑或重新预览后重试。</div>}
        <div className="translation">
          <textarea ref={area} lang="ja" aria-label={'第 '+(i+1)+' 句日语'} spellCheck={false}
            rows={1} value={c.ja} className={editing?'':'transparent'} placeholder={editing?'在这里输入日语译文':''}
            onFocus={()=>{setEditing(true);onTyping(true)}}
            onBlur={()=>{setEditing(false);onTyping(false)}}
            onChange={e=>patch({ja:e.target.value})}
            onKeyDown={e=>{
              if(e.key==='Enter' && e.ctrlKey && !e.nativeEvent.isComposing) {
                e.preventDefault(); e.currentTarget.blur(); confirm()
              }
            }}/>
          {!editing && <div className="underlay" lang="ja" aria-hidden="true"><Japanese c={c} flag={flagged}/></div>}
        </div>
        <div className="row-actions">
          <button disabled={busy} onClick={translate}><Sparkles/>{c.ja.trim()?'单句重译':'翻译本句'}</button>
          <button onClick={time}><Clock3/>调整时间</button>
          <button disabled={!c.ja.trim()} onClick={()=>patch({locked:!c.locked})}>{c.locked?<><LockKeyhole/>解锁</>:<><LockKeyholeOpen/>锁定</>}</button>
          <button className={c.confirmed?'outline undo':'primary'} title={c.confirmed?'重新打开本句':'Ctrl + Enter'}
            disabled={missing(c)} onClick={c.confirmed?()=>patch({confirmed:false}):confirm}>
            {c.confirmed?<><RotateCcw/>撤销确认</>:<><CheckCheck/>确认并继续</>}
          </button>
        </div>
      </> : <button className="translation-static" lang="ja" onClick={()=>choose(true)}>
        <Japanese c={c} flag={flagged}/></button>}
    </div>
  </article>
}
