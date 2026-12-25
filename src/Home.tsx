import { useEffect, useRef, useState } from 'react'
import { ArrowRight, AudioLines, BookOpen, ChevronDown, ChevronRight, CircleHelp, Clapperboard, Languages, Play, RefreshCw, ShieldCheck, SpellCheck, Upload } from 'lucide-react'
import { asset, pages } from './runtime'
import { message, request, sample, type Project } from './model'
import { ProjectList, useCatalog } from './ProjectList'
import { fetchProject } from './useProject'
import { ImportDialog } from './ImportDialog'
import { Modal } from './Modal'

const steps = [
  {icon:AudioLines, title:'导入素材', hint:'本机转写或读取字幕', body:'选一个有普通话人声的 MP4，点击「开始本地转写」。如果已有中文 SRT，单独导入或和视频一起拖入即可沿用时间码。', tip:'进入校对后，先回听原声，点「修改原文」纠正识别错误。'},
  {icon:Languages, title:'AI 翻译', hint:'按语境和术语翻译', body:pages?'点击「AI 翻译」，可填入自己的 DeepSeek API Key，仅本页有效。设置口吻与术语后预览要发送的文本。也可直接手填日语。':'打开「AI 翻译」，在「口吻与术语」里设置敬体或常体，约定人名和专有名词。选好翻译范围后，先预览要发送的文本。', tip:'确认发送后才会调用模型，在线服务可能收费。也可以直接在日语框里手填。'},
  {icon:SpellCheck, title:'双语校对', hint:'核对数字、术语和时间', body:'点时间码定位原片，筛选「有疑点」逐句查看原因。点击日语直接修改，译文会自动锁定，批量翻译会跳过锁定的句子。', tip:'点击「调整断句」可拆分或合并，选择「联合重译」可同时查看相邻两句。按 Ctrl + Enter 确认并继续。'},
  {icon:Clapperboard, title:'导出成片', hint:'字幕视频或独立字幕', body:'补全译文后点「导出」，选择日语单语或中日双语。MP4 将字幕压入画面并保留原声，SRT 可导入其他剪辑工具。', tip:'导出视频需要关联原片。项目只在本机保存字幕和编辑记录，重新打开时可再次选择原片。'},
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
  const [state,setState]=useState<{speech:boolean; translation:boolean}>()
  const [error,setError]=useState('')
  useEffect(()=>{
    let active=true
    setState(undefined)
    setError('')
    Promise.all(['asr/status','translation/status'].map(path=>request(path).then(r=>r.json())))
      .then(([a,b])=>{if(active)setState({speech:a.ready,translation:b.configured})})
      .catch(e=>{if(active)setError(message(e))})
    return ()=>{active=false}
  },[refresh])
  return <>
    <button className="models" onClick={()=>{check(v=>v+1);setOpen(true)}}>
      <i className={error?'bad':!state?'':state.speech&&state.translation?'good':'partial'}/>模型状态<ChevronDown/>
    </button>
    {open && <Modal title="模型状态" close={()=>setOpen(false)}>
      {error?<p role="alert">{error}</p>:!state?<p>正在检查本机配置…</p>:<>
        <div className="model-line"><AudioLines/>中文转写<strong>{state.speech?'本机就绪':'尚未就绪'}</strong></div>
        <p>{pages?'首次使用会加载约 65 MB 识别组件和模型，音视频在当前浏览器内处理。也可直接导入 SRT。':state.speech?'可在本机识别普通话视频，无需密钥。':'双击项目目录中的「安装本地转写.cmd」准备依赖和模型。已有中文 SRT 可直接导入。'}</p>
        <div className="model-line"><Languages/>AI 翻译<strong>{state.translation?'已配置':'尚未配置'}</strong></div>
        <p>{pages?'在工作台的「AI 翻译」中使用自己的 DeepSeek 密钥，可随时清除。刷新后需重新填写。':state.translation?'已读取翻译配置。此处不测试连通性，也不会产生模型费用。':'双击项目目录中的「配置翻译.cmd」填写模型信息。也可手动翻译和体验示例。'}</p>
      </>}
      <div className="actions end"><button className="outline" onClick={()=>check(v=>v+1)}><RefreshCw/>重新检查</button>
        <button className="primary" onClick={()=>setOpen(false)}>完成</button></div>
    </Modal>}
  </>
}

type Props={open:(p:Project,media?:File)=>Promise<boolean>; warning?:string}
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
  async function select(id:string){
    setLoading(true)
    try{await open(await fetchProject(id))}
    catch(e){setError(message(e))}
    finally{setLoading(false)}
  }
  function begin(){setGuide(undefined);setFiles([])}
  function demo(){
    if(practice)return select(practice.id)
    const project=sample()
    localStorage.setItem('framelingo.practice',project.id)
    return open(project)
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
          <img src={asset('coast.png')}  alt="海边列车插画，演示字幕样式" draggable="false"/>
          <div role="group" aria-label="字幕样式示例" className="switch-caps">
            <span>样式预览</span>
            <button aria-pressed={!dual} onClick={()=>setDual(false)}>日语单语</button>
            <button aria-pressed={dual} onClick={()=>setDual(true)}>中日双语</button>
          </div>
          <div className="hero-captions" aria-live="polite">
            <span lang="ja">次は、鎌倉です。</span>{dual && <span>下一站，镰仓。</span>}
          </div>
        </div>
        <div className="hero-copy">
          <h1>给中文视频配上<em>日语字幕</em></h1>
          <p>保留原声，导出带字幕的 MP4 或独立 SRT 文件。</p>
          <div className="start-actions">
            <button className="primary" onClick={begin} disabled={loading}><Upload/>导入视频 / 字幕</button>
            <button className="outline" onClick={demo} disabled={loading}><Play/>{practice?'继续示例':'体验示例'}</button>
          </div>
          <small>也可直接拖入 MP4 视频或中文 SRT 字幕</small>
        </div>
      </section>
      <section className="workflow" aria-label="了解制作流程">
        {steps.map(({icon:Icon,title,hint},i)=><button key={title} onClick={()=>setGuide(i)}>
          <span><Icon/></span><span><b>{title}</b><small>{hint}</small></span>
          {i<steps.length-1&&<ChevronRight/>}</button>)}
      </section>
      <ProjectList catalog={catalog} select={select} warning={warning} loading={loading} practice={
          <div className="first-try">
            <img alt="" src={asset('demo.png')} />
            <div><b>手冲咖啡入门 <em>无声示例</em></b><small>试着找出两处数字错误，体验字幕校对与导出。</small></div>
            <button className="outline" onClick={demo}>开始练习<ArrowRight/></button>
          </div>
      }/>
      <div className="local-hint"><ShieldCheck/>{pages?'项目仅保存在此浏览器，清除站点数据会删除项目。原片不上传，AI 翻译需确认发送。':'音视频留在本机，AI 翻译仅在你确认后发送文本。'}</div>
    </div>
    {drag && <div className="drag-target"><Upload/>松开以导入 MP4 或中文 SRT</div>}
    {guide!==undefined && <Guide start={guide} close={()=>setGuide(undefined)} begin={begin}/>}
    {files && <ImportDialog close={()=>setFiles(undefined)} open={open} initialFiles={files}/>}
  </div>
}
