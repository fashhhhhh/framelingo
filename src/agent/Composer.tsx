import { shortcut } from './scope'
import { useMemo, useRef, useState } from 'react'
import { ArrowUp, ChevronDown, Image, ListFilter } from 'lucide-react'
import { type Project } from '../model'
import { planTask } from './engine'
import { matches } from './records'
import { wantsFrames } from './Starters'
import type { Agent } from './useAgent'

type Props={p:Project;agent:Agent;disabled:boolean;pause:()=>void}
type Limits={from:number;to:number}
type Plan=ReturnType<typeof planTask>
const bad=(p:Project,{from,to}:Limits)=>!(Number.isInteger(from)&&Number.isInteger(to)&&from>0&&to>=from&&to<=p.cues.length)
const select=({from,to}:Limits)=>({from:from-1,to:to-1})
const current=(p:Project)=>({from:p.selected+1,to:p.selected+1})
function Bounds({p,value,change}:{p:Project;value:Limits;change:(v:Limits)=>void}){
  return <div className="agent-bounds">第
    <input type="number" min={1} max={p.cues.length} aria-label="选区起始句" value={value.from||''} onChange={e=>change({...value,from:+e.target.value})}/>
    至 <input type="number" min={1} max={p.cues.length} aria-label="选区结束句" value={value.to||''} onChange={e=>change({...value,to:+e.target.value})}/> 句
  </div>
}
function Neighbors({value,change}:{value:boolean;change:(v:boolean)=>void}){
  return <label className="permit" title="仅限本次任务，回传前仍需确认"><input type="checkbox" checked={value} onChange={e=>change(e.target.checked)}/>允许查阅目标前后各一句中文</label>
}
function describe({scope,skip,targets,localFix}:Plan,visual:boolean){
  const n=scope.indices.length
  if(scope.kind==='clarify')return '需要补充范围或说明'
  if(scope.kind==='undo')return '本地撤销 · 最近一次可恢复的改动'
  if(!n)return visual&&scope.continuous&&scope.window?'指定时间 · 仅参考画面':'没有匹配的字幕'
  if(scope.kind==='play')return n===1?'回放第 '+(scope.indices[0]+1)+' 句':'请指定一句回放'
  if(scope.kind==='search')return '本地查找 · 匹配 '+n+' 句'
  if(!targets.length)return '已跳过 '+n+' 句 · '+[...skip.values()][0]
  if(scope.kind==='chat')return (scope.label||'全片')+' · '+n+' 句 · '+(scope.editing?'先生成修改草稿':'发送前可预览')
  const action=localFix?'本地修正':scope.kind==='review'?'AI 复核':'AI 改写'
  return action+' '+(targets.length===1?'第 '+(targets[0]+1):targets.length)+' 句'+(skip.size?' · 跳过 '+skip.size+' 句':'')+(!localFix?' · 先预览':'')
}

function Corrections({p,agent:a,disabled}:Props){
  const latest=a.previous
  if(!latest||latest.kind!=='search'||!latest.steps[0]?.includes('数字和单位')||!latest.rows.length||!latest.rows.every(r=>matches(p,r)))return null
  const first='只把第一处改对，保持原来的敬体。'
  const all='修正刚才那些数字不一致的字幕'
  const canFirst=planTask(p,first,latest).localFix
  const batch=latest.rows.length>1?planTask(p,all,latest):undefined
  return <>
    {canFirst&&<button onClick={()=>a.submit(first)} disabled={disabled} title="在本地修正数字，完成后可撤销">修正第 {latest.rows[0].number} 句</button>}
    {batch?.localFix&&batch.targets.length>Number(canFirst)&&<button disabled={disabled} onClick={()=>a.submit(all)}>修正 {batch.targets.length} 处数字</button>}
  </>
}

export function Composer(props:Props & {draft:string;write:(text:string)=>void}){
  const {p,agent:a,pause,disabled,draft:text,write}=props
  const [frames,setFrames]=useState<boolean>()
  const [options,toggle]=useState(false)
  const [neighbors,allow]=useState(false)
  const [area,setArea]=useState<Limits>()
  const [answer,reply]=useState(false)
  const input=useRef<HTMLTextAreaElement>(null)
  const responding=answer&&!!a.followup
  const invalid=!!area&&bad(p,area)
  const goal=text.trim()
  const visual=!!a.media&&!responding&&(frames??wantsFrames(text))
  const plan=useMemo(()=>goal&&!responding&&!invalid?planTask(p,goal,a.previous,area?select(area):undefined,visual):null,[p,goal,responding,invalid,area,a.previous,visual])
  const tool=!visual&&!responding&&!area?shortcut(goal):undefined
  const blocked=disabled||a.busy||!goal||invalid
  function submit(){
    if(blocked)return
    a.submit(goal,neighbors,area?select(area):undefined,responding,visual)
    write('');reply(false);toggle(false);setArea(undefined);allow(false)
    setFrames(undefined)
  }
  const scope=invalid?'请检查选区':area?'第 '+area.from+'–'+area.to+' 句':'范围'
  return <div className="agent-input" onFocus={pause}>
    <div className="agent-chips">
      {a.followup && <button type="button" onClick={()=>{reply(!answer);toggle(false);setArea(undefined);allow(false);input.current?.focus()}}>{responding?'改发新任务':'补充语境'}</button>}
      {!text&&!area&&!neighbors&&!responding&&<Corrections {...props}/>}
    </div>
    {options&&<div className="agent-options">
      <label><input type="checkbox" checked={!!area} onChange={e=>setArea(e.target.checked?current(p):undefined)}/>限制选区</label>
      {area&&<Bounds p={p} value={area} change={setArea}/>}
      <Neighbors value={neighbors} change={allow}/>
      <small>仅限本次任务。邻句只读，回传仍需确认。</small>
    </div>}
    <div className="agent-compose">
      <div className="compose-status" role="status">{responding?'补充上轮语境 · 范围不变':invalid?'选区无效，请检查句序':tool?({translate:'打开整片翻译',export:'打开导出选项',simplify:'预览简体副本',optimize:'预览原字幕优化'})[tool]:plan?describe(plan,visual):<>
        <span>{area?scope:'默认参考全片'} · {p.cues.length} 句</span>
      </>}</div>
      <textarea ref={input} rows={2} value={text} onChange={e=>write(e.target.value)} maxLength={2000} aria-label="助手指令"
        placeholder={responding?'补充上一轮缺少的语境…':disabled?'请先完成当前翻译…':'询问视频内容，或描述你想改的字幕…'}
        onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();submit()}}}/>
      <div className="compose-actions">
        {!!a.media&&!responding&&<button aria-label="附带画面" aria-pressed={visual} title="抽取最多 8 张画面，需要支持图片输入的模型" onClick={()=>setFrames(!visual)}><Image/>附带画面</button>}
        <button disabled={responding} aria-label="范围与邻句" aria-expanded={options} onClick={()=>toggle(!options)}><ListFilter/>{scope}{neighbors?' · 已允许':''}<ChevronDown/></button>
        <button className="primary icon" onClick={submit} disabled={blocked} title="发送指令 · Enter" aria-label="发送指令"><ArrowUp/></button>
      </div>
    </div>
  </div>
}
