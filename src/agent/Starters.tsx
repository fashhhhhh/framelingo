import { ArrowUp, ChevronDown, FileVideo, MessageSquareText, Sparkles } from 'lucide-react'
import { useState } from 'react'
import type { Summary } from '../model'
import { lastProject } from '../useProject'

export type Starter={text:string;visual:boolean}
export const wantsFrames=(text:string)=>/画面|镜头|分镜|场景|出镜|穿着|穿的|长什么样|什么颜色|看图|视觉|构图|屏幕|看一下视频/.test(text)
const examples=[
  ['总结视频','这段视频讲了什么？按时间顺序总结要点，标出关键时间。'],
  ['精简全片字幕','精简全片字幕，删去重复的口头语，保留原意、数字和术语。有日译的句子只精简日译，否则精简中文。'],
]
export function Suggestions({choose}:{choose:(text:string)=>void}){
  return <div className="prompt-examples">{examples.map(([label,prompt])=>
    <button type="button" key={label} title={prompt} onClick={()=>choose(prompt)}>{label}</button>)}</div>
}
type LauncherProps={projects?:Summary[];loading:boolean;open:(id:string,task:Starter)=>void}
export function Launcher({projects,loading,open}:LauncherProps){
  const [chosen,choose]=useState<string>()
  const [text,write]=useState('')
  const options=projects?.filter(p=>!p.error)??[]
  const latest=lastProject()
  const target=options.find(p=>p.id===chosen)??options.find(p=>p.id===latest)??options[0]
  if(!target)return <section className="assistant-launcher" aria-label="剪辑助手">
    <div className="launcher-title"><Sparkles/><h2>剪辑助手</h2></div>
    <p className="no-results card">{projects?'请先导入视频或中文字幕，再使用剪辑助手。':'读取项目中…'}</p>
  </section>
  const start=()=>{if(!loading)open(target.id,{text:text.trim(),visual:wantsFrames(text)})}
  return <section className="assistant-launcher" aria-label="剪辑助手">
    <div className="launcher-title"><Sparkles/><h2>剪辑助手</h2>
      <label title={target.name}><FileVideo/>
        <select aria-label="助手使用的项目" value={target.id} disabled={loading||options.length===1} onChange={e=>choose(e.target.value)}>
          {options.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        {options.length>1 && <ChevronDown/>}
      </label>
    </div>
    <div className="launch-compose card">
      <textarea aria-label="视频问题或修改要求" placeholder="想了解这段视频的什么内容？也可以直接说要怎么改字幕。" maxLength={2000}
        value={text} onChange={e=>write(e.target.value)} onKeyDown={e=>{
          if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();start()}
        }}/>
      <div><Suggestions choose={write}/>
        <button className="primary" disabled={loading} onClick={start}>{text.trim()?<><ArrowUp/>预览请求</>:<><MessageSquareText/>打开对话</>}</button>
      </div>
    </div>
    <p>默认参考全片字幕，也可以指定句号或时间段。涉及画面时，可在发送前查看抽帧。</p>
  </section>
}
