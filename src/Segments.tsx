import { useState } from 'react'
import { clock, id, readTime, type Project, type Cue } from './model'
import { markContextChanged } from './translation'
import { Modal } from './Modal'

function chunks(text:string){
  // Avoid splitting a combining mark, emoji sequence or surrogate pair.
  return Array.from(new Intl.Segmenter('ja').segment(text),s=>s.segment)
}
function halves(chars:string[],cut:number){
  return [chars.slice(0,cut).join('').trim(),chars.slice(cut).join('').trim()]
}
function Divider({label,chars,cut,set}:{label:string;chars:string[];cut:number;set:(i:number)=>void}){
  if(chars.length<2)return null
  const [a,b]=halves(chars,cut)
  return <div className="cut">
    <label>{label}断点<input type="range" min={1} max={chars.length-1} value={cut}
      onChange={e=>set(+e.target.value)}/></label>
    <div><span>{a}</span><span>{b}</span></div>
  </div>
}

function replace(p:Project,count:number,rows:Cue[]):Project{
  const index=p.selected
  const cues=p.cues.slice()
  cues.splice(index,count,...rows)
  markContextChanged(cues,index)
  if(rows.length===2)markContextChanged(cues,index+1)
  const initialSegments=p.initialSegments??(p.asr?p.cues.map(c=>({id:c.id,...(c.original??{zh:c.zh,start:c.start,end:c.end})})):undefined)
  return {...p,cues,initialSegments}
}

export function Segments({p,position,close,apply}:{p:Project;position:number;close:()=>void;apply:(next:Project)=>void}){
  const c=p.cues[p.selected],next=p.cues[p.selected+1]
  const [merge,setMerge]=useState(false)
  const inRange=position>c.start && position<c.end
  const [time,setTime]=useState(clock(inRange?position:Math.floor((c.start+c.end)/2),true))
  const ms=readTime(time)
  const zh=chunks(c.zh),ja=chunks(c.ja)
  const [z,setZ]=useState(Math.ceil(zh.length/2)),[j,setJ]=useState(Math.ceil(ja.length/2))
  const chinese=halves(zh,z),japanese=halves(ja,j)
  const invalid=(parts:string[])=>parts.some(t=>!t || t.split('\n').some(line=>!line.trim()) || t.includes('-->'))
  const locked=c.locked || (merge && next?.locked)
  const issue=merge?
    !next?'已到最后一句。':!!next.ja.trim()!==!!c.ja.trim()?'两句的翻译进度不同，请先补齐另一句译文。':'':
    !Number.isFinite(ms)||ms<=c.start||ms>=c.end?'分割时间必须在本句起止时间之间。':
    ms>next?.start?'分割时间不能晚于下一句起点。':
    invalid(chinese)?'请为前后两句分别保留中文。':
    c.ja.trim()&&invalid(japanese)?'请为前后两句分别保留日语，或先清空整句译文。':''
  function row(start:number,end:number,zh:string,ja:string):Cue{
    return {id:id(),start,end,zh,ja,source:ja?'manual':'empty',locked:!!locked&&!!ja,confirmed:false,
      changed:!!ja,exception:'',version:1}
  }
  function submit(){
    if(issue)return
    apply(merge?replace(p,2,[row(c.start,Math.max(c.end,next.end),c.zh.trim()+'\n'+next.zh.trim(),
      [c.ja.trim(),next.ja.trim()].filter(Boolean).join('\n'))]):
      replace(p,1,[row(c.start,ms,chinese[0],japanese[0]),row(ms,c.end,chinese[1],japanese[1])]))
  }
  return <Modal title="调整断句" close={close}>
    <div className="seg tone">
      <button aria-pressed={!merge} onClick={()=>setMerge(false)}>拆分本句</button>
      <button aria-pressed={merge} disabled={!next} onClick={()=>setMerge(true)}>与下一句合并</button>
    </div>
    {merge && next?<div className="joined">
      {[c,next].map((r,i)=><div key={r.id}><small>第 {p.selected+i+1} 句　{clock(r.start,true)} – {clock(r.end,true)}</small>
        <b>{r.zh}</b><div lang="ja">{r.ja||'待翻译'}</div></div>)}
      <p>合并后保留两行文字，覆盖两句之间的停顿。</p>
    </div>:<>
      <p>{clock(c.start,true)} – {clock(c.end,true)}　{inRange?'已使用播放位置':'默认从中间拆分'}。拖动滑块调整文字断点。</p>
      <label className="field">分割时间<input value={time} onChange={e=>setTime(e.target.value)}/></label>
      <Divider label="中文" chars={zh} cut={z} set={setZ}/>
      <Divider label="日语" chars={ja} cut={j} set={setJ}/>
    </>}
    {!!issue && <p role="alert">{issue}</p>}
    <p>{locked?'保留锁定。':''}重新断句后需再次确认，原句的 AI 初稿对照将结束。可在下一次编辑或离开项目前撤销。</p>
    <div className="actions end"><button onClick={close}>取消</button>
      <button className="primary" disabled={!!issue} onClick={submit}>{merge?'确认合并':'确认拆分'}</button></div>
  </Modal>
}
