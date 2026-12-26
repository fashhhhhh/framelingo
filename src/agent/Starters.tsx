import { ArrowRight, ChevronDown, FileVideo, ListChecks, MessageSquareText, ScanSearch, Search, Sparkles, WandSparkles } from 'lucide-react'
import { useState } from 'react'
import type { Summary } from '../model'
import { pages } from '../runtime'
import { lastKey } from '../useProject'

export const digitQuery='找出数字对不上的字幕，先别改。'
export const starters=[
  {id:'digits',title:'检查数字差异',hint:'比对中日字幕的数值和单位',tag:'本地',Icon:ScanSearch},
  {id:'find',title:'查找字幕',hint:'按关键词、时间或句序定位',tag:'本地',Icon:Search},
  {id:'polish',title:'润色日译',hint:'调整口吻，精简表达',tag:'AI',Icon:WandSparkles},
  {id:'review',title:'复核语义',hint:'检查漏译和误译，只给建议',tag:'AI',Icon:ListChecks},
] as const
export type Starter=typeof starters[number]['id']|'chat'
export function TaskButtons({start,disabled,home=false}:{start:(id:Starter)=>void;disabled:boolean;home?:boolean}){
  return <div className="task-buttons">
    {starters.filter(t=>!home||t.id!=='review').map(({id,title,hint,Icon,tag})=>
      <button key={id} className={'task-button '+id} aria-label={title} onClick={()=>start(id)} disabled={disabled}>
        <span className="task-icon"><Icon/></span>
        <span><b>{title}</b><small>{home&&pages&&tag==='AI'?'调整口吻与篇幅 · 需个人 API Key':hint}</small></span>
        <span className="task-tag">{tag}</span><ArrowRight/>
      </button>)}
  </div>
}
type LauncherProps={projects?:Summary[];practice?:Summary;loading:boolean;open:(id:string,task:Starter)=>void}
export function Launcher({projects,practice,loading,open}:LauncherProps){
  const [chosen,choose]=useState<string>()
  const available=projects?.filter(p=>!p.error)??[]
  const latest=localStorage.getItem(lastKey)
  const options=available.map(p=>({id:p.id,title:p.name+(p.sample?' · 内置':'')}))
  if(!practice)options.push({id:'',title:'手冲咖啡入门 · 内置'})
  const target=options.find(p=>p.id===chosen)??options.find(p=>p.id===latest)??options[0]
  const disabled=loading||!projects
  return <section className="assistant-launcher" aria-label="剪辑助手快捷任务">
    <div className="launcher-title"><Sparkles/><h2>剪辑助手</h2>
      <label title={target.title}><FileVideo/>
        <select aria-label="助手使用的项目" value={target.id} disabled={disabled||options.length===1} onChange={e=>choose(e.target.value)}>
          {options.map(p=><option key={p.id} value={p.id}>{p.title}</option>)}
        </select>
        {options.length>1 && <ChevronDown/>}
      </label>
      <button className="chat-link" disabled={disabled} onClick={()=>open(target.id,'chat')}><MessageSquareText/>打开对话</button>
    </div>
    <TaskButtons home start={task=>open(target.id,task)} disabled={disabled}/>
  </section>
}
