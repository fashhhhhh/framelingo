import { useEffect,useState } from 'react'
import { clock,type Project } from '../model'
import { Modal } from '../Modal'
import { applySource,cleanSource,different,sourcePlan } from '../sourceCaptions'

export function SourceReview({p,close,apply}:{p:Project;close:()=>void;apply:(p:Project)=>void}){
  const [{groups,skipped},setPlan]=useState(()=>sourcePlan(p))
  const [checks,setChecks]=useState(new Map<string,{other:string;where:string}>())
  useEffect(()=>{
    let live=true
    import('./sourceSounds').then(({soundChecks})=>{
      if(live)setChecks(soundChecks(p))
    }).catch(()=>{ /* The offline editor also works without the pronunciation dictionary. */ })
    return ()=>{live=false}
  },[p.cues,p.preferences])
  const changes=groups.filter(different)
  const invalid=groups.some(g=>g.after.some(c=>!cleanSource(c.zh)||c.zh.includes('-->')))
  const total=p.cues.length+changes.reduce((n,g)=>n+g.after.length-g.before.length,0)
  function edit(index:number,line:number,zh:string){
    setPlan({skipped,groups:groups.map(g=>g.index!==index?g:{...g,
      after:g.after.map((c,i)=>i===line?{...c,zh}:c)})})
  }
  function submit(){
    if(!changes.length||invalid)return
    apply(applySource(p,groups.map(g=>({...g,after:g.after.map(c=>({...c,zh:cleanSource(c.zh)}))}))))
  }
  return <Modal title="原字幕优化" close={close}>
    <div className="source-review">
      <p>本地重新断句，去掉中文标点。保留小数、时间和百分比。可在预览中订正人名和听错的字。</p>
      {!!skipped&&<p>已跳过 {skipped} 句，保留已有日译、锁定、确认和手改的识别稿。</p>}
      {groups.length>0?<><div className="source-summary">
        <b>全片 {p.cues.length} 句 → {total} 句</b><span>{changes.length?changes.length+' 处调整':'暂无变化'}</span>
      </div>
      <div className="source-list">
        {groups.map(({index,before,after})=><section key={index}>
          <small>原第 {index+1}{before.length>1?'–'+(index+before.length):''} 句</small>
          <div className="source-before">{before.map(c=><div key={c.id}>{c.zh}</div>)}</div>
          {after.map((line,i)=><div key={i}><label>
            <span>{clock(line.start)} – {clock(line.end)}</span>
            <input value={line.zh} aria-label={'原第'+(index+1)+'句优化结果'+(i+1)}
              onChange={e=>edit(index,i,e.target.value)} onBlur={()=>edit(index,i,cleanSource(line.zh))}/>
          </label>
          {[...checks].filter(([word])=>line.rawZh.includes(word)&&line.zh.includes(word))
            .slice(0,2).map(([word,{other,where}])=><button key={word} className="sound-check"
              onClick={()=>edit(index,i,line.zh.replace(word,other))}>
              同音核对 · {where}用「{other}」　将「{word}」改为「{other}」
            </button>)}
          </div>)}
        </section>)}
      </div>
      {invalid?<p role="alert">请填写有效中文，字幕中不能包含时间分隔符。</p>:
        <small>新断点根据原时间码估算，应用后可回听或撤销。</small>}</>:
        <p>没有可优化的未译中文。可在导入原片后、翻译前使用。</p>}
      <div className="actions end"><button onClick={close}>取消</button>
        <button className="primary" disabled={invalid||!changes.length} onClick={submit}>应用优化</button></div>
    </div>
  </Modal>
}
