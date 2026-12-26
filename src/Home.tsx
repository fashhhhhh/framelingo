import { useEffect, useRef, useState } from 'react'
import { ArrowRight, AudioLines, BookOpen, ChevronDown, CircleHelp, Clapperboard, Languages, Play, RefreshCw, ShieldCheck, SpellCheck, Upload } from 'lucide-react'
import { KeySettings } from './web/KeySettings'
import type { Service } from './translation'
import { asset, pages } from './runtime'
import { message, request, sample, type Project } from './model'
import { ProjectList, useCatalog } from './ProjectList'
import { fetchProject } from './useProject'
import { Launcher, type Starter } from './agent/Starters'
import { ImportDialog } from './ImportDialog'
import { Modal } from './Modal'

const steps = [
  {icon:AudioLines, title:'导入素材', body:'选一个有普通话人声的 MP4，点击「开始本地转写」。如果已有中文 SRT，单独导入或和视频一起拖入即可沿用时间码。', tip:'本地转写默认生成简体中文。已有项目可点「转为简体」另存副本。'},
  {icon:Languages, title:'AI 翻译', body:pages?'在「模型状态」或「AI 翻译」中选择服务商，核对模型和接口，填入个人 API Key 并点击「本次启用」。在校对台设置口吻与术语后，预览要发送的文本。':'打开「AI 翻译」，在「口吻与术语」里设置敬体或常体，约定人名和专有名词。选好翻译范围后，先预览要发送的文本。', tip:'「整片翻译」默认一次确认，自动分批翻译未锁定的空译。在线服务可能收费。也可以手填日译。'},
  {icon:SpellCheck, title:'双语校对', body:'打开顶部「剪辑助手」，点「检查数字差异」，再点时间码回听。可以选一处修正，核对原译和现译，或点「撤销本次」。想调整口吻，可选「润色日译」，也可以直接输入要求。', tip:'锁定、已手改或确认的日译会跳过。模型请求逐次预览和确认。回放核对后，点字幕区的「确认并继续」。'},
  {icon:Clapperboard, title:'导出成片', body:'选择「导出」和字幕语言。MP4 可调整字号、颜色、位置、描边和底色，切换前后句检查效果。视频保留原声，SRT 仅保存文本和时间码。', tip:'导出视频需要关联原片。项目只在本机保存字幕和编辑记录，重新打开时可再次选择原片。'},
]

export function Guide({start,close,begin}:{start:number; close:()=>void; begin?:()=>void}) {
  const [step,setStep]=useState(start)
  const item=steps[step]
  return <Modal title="使用指南" close={close}>
    <div className="guide-tabs">{steps.map((s,i)=><button key={s.title} aria-pressed={i===step} onClick={()=>setStep(i)}><s.icon/>{s.title}</button>)}</div>
    <div className="guide-copy" aria-live="polite"><h2>{step+1}. {item.title}</h2>
      <p>{item.body}</p><div><CircleHelp/>{item.tip}</div></div>
    <div className="actions end">
      {step>0 && <button onClick={()=>setStep(step-1)}>上一步</button>}
      {step<steps.length-1 ? <button className="primary" onClick={()=>setStep(step+1)}>下一步<ArrowRight/></button> :
        <button className="primary" onClick={begin||close}>{begin?'开始导入':'返回校对'}</button>}
    </div>
  </Modal>
}

function ModelStatus(){
  const [open,setOpen]=useState(false)
  const [refresh,check]=useState(0)
  const [state,setState]=useState<{speech:boolean; translation:Service}>()
  const [error,setError]=useState('')
  useEffect(()=>{
    let active=true
    setState(undefined)
    setError('')
    Promise.all(['asr/status','translation/status'].map(path=>request(path).then(r=>r.json())))
      .then(([a,b])=>{if(active)setState({speech:a.ready,translation:b})})
      .catch(e=>{if(active)setError(message(e))})
    return ()=>{active=false}
  },[refresh])
  return <>
    <button className="models" onClick={()=>{check(v=>v+1);setOpen(true)}}>
      <i className={error?'bad':!state?'':state.speech&&state.translation.configured?'good':'partial'}/>模型状态<ChevronDown/>
    </button>
    {open && <Modal title="模型状态" close={()=>setOpen(false)}>
      {error?<p role="alert">{error}</p>:!state?<p>正在读取模型配置…</p>:<>
        <div className="model-line"><AudioLines/>中文转写<strong>{pages?'浏览器内处理':state.speech?'本机就绪':'尚未就绪'}</strong></div>
        <p>{pages?'首次使用会加载约 65 MB 识别组件和模型，音视频在当前浏览器内处理。也可直接导入 SRT。':state.speech?'可在本机识别普通话视频，无需密钥。':'双击项目目录中的「安装本地转写.cmd」准备依赖和模型。已有中文 SRT 可直接导入。'}</p>
        <div className="model-line"><Languages/>AI 翻译<strong>{state.translation.configured?'已配置':pages?'需个人 API Key':'尚未配置'}</strong></div>
        {pages?<KeySettings service={state.translation} refresh={()=>check(v=>v+1)}/>:
          <p>{state.translation.configured?'已读取翻译配置。此处不测试连通性，也不会产生模型费用。':'双击项目目录中的「配置翻译.cmd」填写模型信息。也可以直接手动填写译文。'}</p>}
      </>}
      <div className="actions end">{!pages&&<button className="outline" onClick={()=>check(v=>v+1)}><RefreshCw/>重新检查</button>}
        {(!pages||state?.translation.configured)&&<button className="primary" onClick={()=>setOpen(false)}>完成</button>}</div>
    </Modal>}
  </>
}

type Props={open:(p:Project,media?:File,task?:Starter)=>Promise<boolean>; warning?:string}
export function Home({open,warning}:Props){
  const catalog=useCatalog()
  const {projects,setError}=catalog
  const [guide,setGuide]=useState<number>()
  const [files,setFiles]=useState<File[]>()
  const [dual,setDual]=useState(true)
  const [loading,setLoading]=useState(false)
  const [drag,setDrag]=useState(false)
  const depth=useRef(0)
  const practiceId=localStorage.getItem('framelingo.practice')
  const practice=projects?.find(p=>p.id===practiceId&&p.sample&&!p.error)
  useEffect(()=>{document.title='译帧 FrameLingo · 项目首页'},[])
  async function select(id:string,task?:Starter){
    setLoading(true)
    try{await open(await fetchProject(id),undefined,task)}
    catch(e){setError(message(e))}
    finally{setLoading(false)}
  }
  function begin(){setGuide(undefined);setFiles([])}
  function demo(task?:Starter){
    const project=sample()
    localStorage.setItem('framelingo.practice',project.id)
    return open(project,undefined,task)
  }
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
      <div className="brand"><img alt="" src={asset('logo.svg')} /><b>译帧</b><strong>FrameLingo</strong></div>
      <button onClick={()=>setGuide(0)}><BookOpen/>使用指南</button><ModelStatus/>
    </div></header>
    <div className="hub-main" role="main">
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
          <p>保留原声，导出字幕视频或独立 SRT 文件。</p>
          <div className="start-actions">
            <button className="primary" onClick={begin} disabled={loading}><Upload/>导入视频 / 字幕</button>
            {!practice && <button className="outline" onClick={()=>demo()} disabled={loading||!projects} title="手冲咖啡入门 · 18 句双语字幕"><Play/>打开内置项目</button>}
          </div>
          <small>支持拖入 MP4 视频或中文 SRT 字幕</small>
        </div>
      </section>
      <Launcher projects={projects} practice={practice} loading={loading} open={(id,task)=>id?select(id,task):demo(task)}/>
      <ProjectList catalog={catalog} select={select} warning={warning} loading={loading}/>
      <div className="local-hint"><ShieldCheck/>{pages?'项目仅保存在此浏览器，清除站点数据会删除项目。原片不上传。':'音视频留在本机，AI 翻译仅在你确认后发送文本。'}</div>
    </div>
    {drag && <div className="drag-target"><Upload/>松开以导入 MP4 或中文 SRT</div>}
    {guide!==undefined && <Guide start={guide} close={()=>setGuide(undefined)} begin={begin}/>}
    {files && <ImportDialog close={()=>setFiles(undefined)} open={open} initialFiles={files}/>}
  </div>
}
