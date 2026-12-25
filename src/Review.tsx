import { type Project, type Cue, clock } from './model'
import { Modal } from './Modal'
import { download } from './video'

export function readability(c:Cue){
  const text=c.ja.trim()
  const speed=Array.from(text.replace(/\s/g,'')).length*1000/(c.end-c.start)
  const rows=(value:string,limit:number)=>value.split('\n').reduce((n,line)=>n+Math.ceil(
    Array.from(line.trim()).reduce((w,ch)=>w+(/^[ -~]$/.test(ch)?.66:1),0)/limit),0)
  const lines=rows(text,27)
  const notes:string[]=[]
  if(speed>8)notes.push('语速偏快，建议回放或缩短译文')
  if(lines>2)notes.push('日语预计超过两行')
  if(lines*45+rows(c.zh,35)*34>334)notes.push('双语字幕可能超出画面')
  return {speed,lines,notes}
}

function original(c:Cue){
  return c.draft || (c.ai ? {ja:c.ja,model:c.ai.model,runId:c.ai.runId}:undefined)
}
const reasons=['误译','术语','语气','断句','精简','重写','其他']
export function Review({p,close,change,move}:{p:Project;close:()=>void;change:(d:Partial<Cue>)=>void;move:(i:number)=>void}){
  const c=p.cues[p.selected],draft=original(c)
  const metrics=readability(c)
  const records=p.cues.flatMap((cue,i)=>{
    const initial=original(cue)
    if(!initial)return []
    const status=!cue.ja.trim()?'已清空':initial.ja===cue.ja?'与初稿相同':cue.reviewReason==='重写'?'标为重写':'已修改'
    return [{number:i+1,model:initial.model,status,reason:cue.reviewReason||'',confirmed:cue.confirmed}]
  })
  const warnings=p.cues.map((r,i)=>({i,notes:readability(r).notes})).filter(r=>r.notes.length)
  const confirmed=records.filter(r=>r.confirmed).length
  const kept=records.filter(r=>r.status==='与初稿相同').length
  function exportStats(){
    const report={total:p.cues.length,withDraft:records.length,unchanged:kept,confirmed,readabilityWarnings:warnings.length,records}
    const url=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}))
    download(url,'FrameLingo-review.json')
    setTimeout(()=>URL.revokeObjectURL(url),10000)
  }
  return <Modal title="校对记录" close={close}>
    <h3>第 {p.selected+1} 句　{clock(c.start,true)} – {clock(c.end,true)}</h3>
    <div className="review-stats">{metrics.speed.toFixed(1)} 字/秒 · 日语约 {metrics.lines} 行
      {metrics.notes.map(note=><div key={note}>{note}</div>)}
    </div>
    {draft?<><div className="choice"><small>AI 初稿 · {draft.model}</small><div lang="ja">{draft.ja}</div></div>
      <div className="choice new"><small>当前译文</small><div lang="ja">{c.ja||'已清空'}</div></div>
      {draft.ja!==c.ja && <div className="review-reasons"><b>修改原因（选填）</b>
        {reasons.map(r=><button key={r} aria-pressed={r===c.reviewReason}
          onClick={()=>change({reviewReason:r===c.reviewReason?undefined:r})}>{r}</button>)}</div>}</>:
      <p>本句没有可对照的 AI 初稿。使用模型生成并采用后，这里会保留第一版译文。</p>}
    <h3>全片阅读提示 · {warnings.length} 句</h3>
    <p>按每秒超过 8 个非空白字符及 16∶9 画面估算，仅供回放时参考。实际排版请查看导出预览。</p>
    <div className="review-warnings">{warnings.map(({i,notes})=>
      <button key={i} onClick={()=>move(i)}>第 {i+1} 句　{notes.join(' · ')}</button>)}</div>
    <h3>全片 AI 初稿 · {records.length} 句</h3>
    <p>{kept} 句与初稿相同，{confirmed} 句已人工确认。摘要不含字幕正文，未修改不代表翻译准确。</p>
    <div className="actions end"><button onClick={close}>返回校对</button>
      <button className="primary" onClick={exportStats}>导出校对摘要</button></div>
  </Modal>
}
