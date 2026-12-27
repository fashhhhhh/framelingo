import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, FolderOpen, History, Settings, Sparkles, Upload } from 'lucide-react'
import { asset } from './runtime'
import { message, type Project, type Summary } from './model'
import { ProjectList, useCatalog } from './ProjectList'
import { fetchProject, lastProject } from './useProject'
import { Launcher, type Starter } from './agent/Starters'
import { SettingsDialog } from './Settings'
import { ImportDialog } from './ImportDialog'

const entries=[
  {path:'#assistant',name:'剪辑助手',Icon:Sparkles},
  {path:'#library',name:'项目库',Icon:FolderOpen},
]

type Props={route:string;open:(p:Project,media?:File,task?:Starter)=>Promise<boolean>; warning?:string}
function Overview({begin,recent,resume,loading}:{begin:()=>void;recent?:Summary;resume:()=>void;loading:boolean}){
  const [dual,setDual]=useState(true)
  return <>
    <section className="hero">
      <div className="scenery">
        <img src={asset('coast.png')}  alt="海边列车与双语字幕" draggable="false"/>
        <div role="group" aria-label="字幕样式预览" className="switch-caps">
          <button aria-pressed={!dual} onClick={()=>setDual(false)}>日语单语</button>
          <button aria-pressed={dual} onClick={()=>setDual(true)}>中日双语</button>
        </div>
        <div className="hero-captions" aria-live="polite">
          <span lang="ja">次は、鎌倉です。</span>{dual && <span>下一站，镰仓。</span>}
        </div>
      </div>
      <div className="hero-copy">
        <h1>给中文视频配上<em>日语字幕</em></h1>
        <p>拖入 MP4 视频或中文 SRT 字幕</p>
        <div className="start-actions">
          <button className="primary" onClick={begin}><Upload/>导入视频 / 字幕</button>
          {recent && <button className="outline" disabled={loading} onClick={resume} title={recent.name}><History/>继续编辑</button>}
        </div>
        {recent && <div className="last-project"><span>{recent.name}</span>已确认 {recent.confirmed} / {recent.count} 句</div>}
      </div>
    </section>
    <div className="hub-links">
      {entries.map(({path,name,Icon})=><button key={path} onClick={()=>location.hash=path}>
        <span><Icon/></span>{name}<ArrowRight/>
      </button>)}
    </div>
    <section className="quick-guide" aria-label="使用说明">
      <h2>使用说明</h2>
      <ol>
        <li><b>导入素材</b><span>用 MP4 转写中文，或导入已有的 SRT 字幕。</span></li>
        <li><b>翻译与校对</b><span>手填日语或使用 AI 翻译，点击时间码回放核对。</span></li>
        <li><b>导出成品</b><span>选择日语或中日双语，导出字幕视频或 SRT。</span></li>
      </ol>
    </section>
  </>
}

function Tools({route,open,begin}:{route:string;open:Props['open'];begin:()=>void}){
  const catalog=useCatalog(route==='#library')
  const [loading,setLoading]=useState(false)
  async function select(id:string,task?:Starter){
    setLoading(true)
    try{await open(await fetchProject(id),undefined,task)}
    catch(e){catalog.setError(message(e))}
    finally{setLoading(false)}
  }
  if(route==='#library')return <ProjectList catalog={catalog} select={select} loading={loading}/>
  const last=lastProject()
  const recent=catalog.projects?.find(p=>p.id===last&&!p.error&&!p.sample)
  return <>
    {catalog.error && <div className="recent-error" role="alert">{catalog.error}
      <button onClick={catalog.refresh}>重试</button></div>}
    {route==='#assistant'?<Launcher projects={catalog.projects} loading={loading} open={select}/>:
      <Overview begin={begin} recent={recent} loading={loading} resume={()=>{if(recent)void select(recent.id)}}/>}
  </>
}

export function Home({route,open,warning}:Props){
  const section=entries.find(item=>item.path===route)
  const [files,setFiles]=useState<File[]>()
  const [settings,setSettings]=useState(false)
  const [drag,setDrag]=useState(false)
  const depth=useRef(0)
  useEffect(()=>{
    document.title='译帧 FrameLingo · '+(section?.name??'首页')
    window.scrollTo(0,0)
  },[section])
  function begin(){setFiles([])}
  return <div className="hub" onDragOver={e=>{e.preventDefault()}}
    onDragEnter={e=>{if(e.dataTransfer.types.includes('Files')&&!document.querySelector('dialog[open]')){depth.current++;setDrag(true)}}}
    onDragLeave={()=>{depth.current=Math.max(0,depth.current-1);if(!depth.current)setDrag(false)}}
    onDrop={e=>{
      e.preventDefault()
      depth.current=0
      setDrag(false)
      if(e.dataTransfer.files.length&&!document.querySelector('dialog[open]'))setFiles(Array.from(e.dataTransfer.files))
    }}>
    <header><div className="hub-bar">
      {section && <button className="icon" aria-label="返回首页" onClick={()=>location.hash=""}><ArrowLeft/></button>}
      <div className="brand"><img alt="" src={asset('logo.svg')} /><b>译帧</b><strong>FrameLingo</strong></div>
      <button aria-label="设置" title="设置" onClick={()=>setSettings(true)}><Settings/><span>设置</span></button>
      {section && <button className="primary" onClick={begin}><Upload/>导入视频 / 字幕</button>}
    </div></header>
    <div className="hub-main" role="main">
      {warning && <p role="alert">{warning}</p>}
      <Tools key={route} route={route} open={open} begin={begin}/>
    </div>
    {drag && <div className="drag-target"><Upload/>松开以导入 MP4 或中文 SRT</div>}
    {settings && <SettingsDialog close={()=>setSettings(false)}/>}
    {files && <ImportDialog close={()=>setFiles(undefined)} open={open} initialFiles={files}/>}
  </div>
}
