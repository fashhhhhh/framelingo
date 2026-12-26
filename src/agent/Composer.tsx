import { shortcut } from './scope'
import { useMemo, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, ArrowUp, ChevronDown, LayoutGrid, ListFilter, Search } from 'lucide-react'
import { clock, type Project } from '../model'
import { planTask } from './engine'
import { matches, maxTargets } from './records'
import { starters, type Starter } from './Starters'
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
function describe({scope,skip,targets,large,localFix}:Plan){
  const n=scope.indices.length
  if(scope.kind==='clarify')return '需要补充范围或说明'
  if(scope.kind==='undo')return '本地撤销 · 最近一次可恢复的改动'
  if(large)return '匹配 '+n+' 句，请缩小到 '+maxTargets+' 句以内'
  if(!n)return '没有匹配的字幕'
  if(scope.kind==='play')return n===1?'回放第 '+(scope.indices[0]+1)+' 句':'请指定一句回放'
  if(scope.kind==='search')return '本地查找 · 匹配 '+n+' 句'
  if(!targets.length)return '已跳过 '+n+' 句 · '+[...skip.values()][0]
  const action=scope.kind==='chat'?'只读问答':localFix?'本地修正':scope.kind==='review'?'AI 复核':'AI 改写'
  return action+' '+(targets.length===1?'第 '+(targets[0]+1):targets.length)+' 句'+(skip.size?' · 跳过 '+skip.size+' 句':'')+(!localFix?' · 先预览':'')
}

const styles=[
  ['自然口语','把日译改得更口语，数字和单位别动。'],
  ['精简字幕','精简日译，保留原意、数字和单位。'],
  ['日语敬体','将日译改为自然的敬体，使用です・ます。'],
  ['日语常体','将日译改为简洁的常体。'],
]
type Mode=Exclude<Starter,'digits'|'chat'|'optimize'>
export function TaskForm({p,agent:a,disabled,mode,close,pause}:Props & {mode:Mode;close:()=>void}){
  const task=starters.find(t=>t.id===mode)!
  const find=mode==='find'
  const [field,setField]=useState(find?'关键词':'当前句')
  const [bounds,setBounds]=useState(current(p))
  const [times,setTimes]=useState([clock(p.cues[p.selected].start,true),clock(p.cues[p.selected].end,true)])
  const [keyword,search]=useState('')
  const [neighbors,allow]=useState(false)
  const [text,write]=useState(mode==='review'?'检查漏译和误译，只给建议。':styles[0][1])
  const word=keyword.normalize('NFKC').trim()
  const invalidWord=/[「“『"‘'」”』’]/.test(word)
  const time=times.map(t=>t.trim().normalize('NFKC'))
  const invalidTime=time.some(t=>!/^(?:\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?$/.test(t))
  const invalid=field==='关键词'?(!word?'请输入中日文关键词':invalidWord?'关键词中请去掉引号':''):
    field==='时间段'&&invalidTime?'请填写起止时间，如 00:18 和 00:40':
    field==='连续多句'&&bad(p,bounds)?'请输入第 1 至 '+p.cues.length+' 句之间的有效范围':''
  const area=field==='当前句'?current(p):field==='连续多句'?bounds:undefined
  const goal=find?(field==='关键词'?'查找包含“'+word+'”的字幕':field==='时间段'?'查找 '+time.join(' 到 ')+' 的字幕':'显示选区的字幕'):
    (field==='时间段'?time.join(' 到 ')+'，':'')+(mode==='review'?'只读复核语义，':'润色日译，')+text.trim()
  const plan=planTask(p,goal,a.previous,area?select(area):undefined)
  const {scope,skip,targets,large}=plan
  const mismatch=scope.kind!==(find?'search':mode==='review'?'review':'rewrite')
  const warning=invalid||scope.question||(!find&&!text.trim()?'请填写任务要求':mismatch?'请保留任务类型，或返回对话输入其他指令。':'')
  const ok=!warning&&!large&&(find?scope.indices.length:targets.length)>0
  function run(){
    if(disabled||!ok)return
    a.submit(goal,neighbors,area?select(area):undefined)
    if(find||plan.localFix)close()
  }
  return <form className="task-form" hidden={a.busy} onSubmit={e=>{e.preventDefault();run()}} onFocus={pause}>
    <div className="form-fields">
      <button className="back-tasks" type="button" onClick={close}><ArrowLeft/>返回对话</button>
      <h3><span className={'task-icon '+mode}><task.Icon/></span>{task.title}</h3>
      <div className="agent-switch">
        {[find?'关键词':'当前句','连续多句','时间段'].map(v=><button key={v} type="button" aria-pressed={field===v}
          onClick={()=>{setField(v);if(v==='连续多句')setBounds(current(p))}}>{v}</button>)}
      </div>
      {field==='关键词' && <input aria-label="查找关键词" type="search" maxLength={120} placeholder="输入中文或日语，如 咖啡" value={keyword} onChange={e=>search(e.target.value)}/>}
      {field==='连续多句' && <Bounds p={p} value={bounds} change={setBounds}/>}
      {field==='时间段' && <div className="agent-times">{times.map((v,i)=><input key={i} aria-label={i?'结束时间':'开始时间'}
        value={v} maxLength={12} onChange={e=>setTimes(times.map((t,n)=>n===i?e.target.value:t))}/>)}</div>}
      {!find && <>
        <h4>{mode==='polish'?'润色要求':'复核要求'}</h4>
        {mode==='polish' && <div className="agent-chips">{styles.map(([label,value])=><button type="button" key={label} aria-pressed={text===value} onClick={()=>write(value)}>{label}</button>)}</div>}
        <textarea aria-label="任务要求" rows={3} value={text} onChange={e=>write(e.target.value)} maxLength={400}/>
        <Neighbors value={neighbors} change={allow}/>
      </>}
      <div className="scope-preview" role="status">{warning||describe(plan)}</div>
      {!warning&&!large&&scope.indices.slice(0,6).map(i=><div className="scope-row" key={p.cues[i].id}>
        <small>第 {i+1} 句 · {clock(p.cues[i].start)}{skip.has(i)&&<em>跳过 · {skip.get(i)}</em>}</small>
        {p.cues[i].zh}<div lang="ja">{p.cues[i].ja||'暂无日译'}</div>
      </div>)}
      {!warning&&!large&&scope.indices.length>6&&<small>另有 {scope.indices.length-6} 句</small>}
    </div>
    <div className="form-footer">
      <small>{find?'仅在本地搜索，不会修改字幕。':plan.localFix?'仅修改可校验的数字，可以撤销。':'下一步核对发送内容，确认后才调用模型。'}</small>
      <button className="primary" disabled={disabled||!ok}>{find?<><Search/>查看查找结果</>:plan.localFix?'本地修正':<>预览发送内容<ArrowRight/></>}</button>
    </div>
  </form>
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

export function Composer(props:Props & {menu:boolean;toggleMenu:()=>void}){
  const {p,agent:a,pause,disabled,menu,toggleMenu}=props
  const [text,write]=useState('')
  const [options,toggle]=useState(false)
  const [neighbors,allow]=useState(false)
  const [area,setArea]=useState<Limits>()
  const [answer,reply]=useState(false)
  const input=useRef<HTMLTextAreaElement>(null)
  const responding=answer&&!!a.followup
  const invalid=!!area&&bad(p,area)
  const goal=text.trim()
  const plan=useMemo(()=>goal&&!responding&&!invalid?planTask(p,goal,a.previous,area?select(area):undefined):null,[p,goal,responding,invalid,area,a.previous])
  const tool=!responding&&!area?shortcut(goal):undefined
  const blocked=disabled||a.busy||!goal||invalid
  function submit(){
    if(blocked)return
    a.submit(goal,neighbors,area?select(area):undefined,responding)
    write('');reply(false);toggle(false);setArea(undefined);allow(false)
    if(menu)toggleMenu()
  }
  const scope=invalid?'请检查选区':area?'第 '+area.from+'–'+area.to+' 句':'范围与邻句'
  return <div className="agent-input" onFocus={pause}>
    <div className="agent-chips">
      {a.followup && <button type="button" onClick={()=>{reply(!answer);toggle(false);setArea(undefined);allow(false);input.current?.focus()}}>{responding?'改发新任务':'补充语境'}</button>}
      {!text&&!area&&!neighbors&&!menu&&!responding&&<Corrections {...props}/>}
    </div>
    {options&&<div className="agent-options">
      <label><input type="checkbox" checked={!!area} onChange={e=>setArea(e.target.checked?current(p):undefined)}/>限制选区</label>
      {area&&<Bounds p={p} value={area} change={setArea}/>}
      <Neighbors value={neighbors} change={allow}/>
      <small>仅限本次任务。邻句只读，回传仍需确认。</small>
    </div>}
    <div className="agent-compose">
      <div className="compose-status" role="status">{responding?'补充上轮语境 · 范围不变':invalid?'选区无效，请检查句序':tool?({translate:'打开整片翻译',export:'打开导出选项',simplify:'预览简体副本',optimize:'预览原字幕优化'})[tool]:plan?describe(plan):<>
        <span>当前第 {p.selected+1} 句</span><code>{clock(p.cues[p.selected].start)}</code>
      </>}</div>
      <textarea ref={input} rows={2} value={text} onChange={e=>write(e.target.value)} maxLength={480} aria-label="助手指令"
        placeholder={responding?'补充上一轮缺少的语境…':disabled?'请先完成当前翻译…':'问问译法，或说“翻译全片”“再自然一点”'}
        onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();submit()}}}/>
      <div className="compose-actions">
        {!!p.agentTasks?.length&&<button aria-label="常用任务" aria-expanded={menu} onClick={toggleMenu}><LayoutGrid/>任务</button>}
        <button disabled={responding} aria-label="范围与邻句" aria-expanded={options} onClick={()=>toggle(!options)}><ListFilter/>{scope}{neighbors?' · 已允许':''}<ChevronDown/></button>
        <button className="primary icon" onClick={submit} disabled={blocked} title="发送指令 · Enter" aria-label="发送指令"><ArrowUp/></button>
      </div>
    </div>
  </div>
}
