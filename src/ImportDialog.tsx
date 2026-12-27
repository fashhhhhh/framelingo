import { useEffect, useRef, useState } from 'react'
import { AudioLines, Check, Download, FileText, Film, LoaderCircle, ShieldCheck, X } from 'lucide-react'
import { pages } from './runtime'
import { Modal } from './Modal'
import { type Cue, type Project, type Recognition, clock, create, id, message, request } from './model'
import './import.css'
import { initialCues, type Speech } from './sourceCaptions'

type Props = { close:()=>void; open:(p:Project, media?:File)=>Promise<boolean>; current?:File; initialFiles?:File[] }
type Preview = { cues:Cue[]; duplicate?:boolean; asr?:Recognition }
type Status = { ready:boolean; reason:string; model:string; device:string }
const phases = {reading:'正在读取本机视频', extracting:'正在提取音轨', loading:'正在加载本地模型', recognizing:'正在识别中文', stopping:'正在清理临时文件'}
type Progress = {phase:keyof typeof phases; percent:number; count:number}
const baseName = (name:string)=>name.replace(/\.(srt|mp4)$/i,'').slice(0,160)

export function RecognitionLog({cues,run,close,initial}:{initial?:Project['initialSegments'];cues:Cue[];run:Recognition;close:()=>void}) {
  const original=cues.filter(c=>c.original)
  const segments=initial?.length??original.length
  const resegmented=segments-original.length
  const texts=original.filter(c=>c.zh!==c.original!.zh).length
  const timings=original.filter(c=>c.start!==c.original!.start || c.end!==c.original!.end).length
  const seconds=(value:number)=>(value/1000).toFixed(2)+' 秒'
  function download(){
    const data={...run,segments,...(initial?{resegmented}:{}),textChanges:texts,timingChanges:timings}
    const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}))
    const link=document.createElement('a')
    link.href=url
    link.download='FrameLingo-asr.json'
    link.click()
    window.setTimeout(()=>URL.revokeObjectURL(url),10000)
  }
  return <Modal title="转写记录" close={close}>
    <div className="local-info"><AudioLines/><div><b>{run.model} · {run.device}</b>
      <small>{run.engine}　{new Date(run.at).toLocaleString('zh-CN',{hour12:false})}</small></div></div>
    <dl className="asr-stats">{[['音轨时长',seconds(run.audioMs)],['处理总耗时',seconds(run.totalMs)],
      ['识别分段',segments+' 句'],['与原文不同',texts+' 句'],['时间已调整',timings+' 句']].map(([k,v])=>
      <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
    {initial && <p>原稿有 {resegmented} 句已重新断句，不计入逐句文字和时间改动。</p>}
    <div className="actions end"><button onClick={close}>返回校对</button>
      <button className="primary" onClick={download}><Download/>导出转写统计</button></div>
  </Modal>
}

type Probe={file:File;duration:number;error?:string}
export function probeVideo(file:File,done:(info:Probe)=>void){
  const el=document.createElement('video')
  const url=URL.createObjectURL(file)
  const finish=(ok:boolean)=>{
    clearTimeout(timeout)
    el.onloadeddata=el.onerror=null
    if(ok && el.videoWidth && el.duration>0 && Number.isFinite(el.duration)){
      done({file,duration:Math.round(el.duration*1000)})
    } else done({file,duration:0,error:'浏览器无法播放该视频，请更换可播放的 MP4 或选择中文 SRT。'})
  }
  const timeout=window.setTimeout(()=>finish(false),15000)
  el.onloadeddata=()=>finish(true)
  el.onerror=()=>finish(false)
  el.muted=true
  el.src=url
  return ()=>{
    clearTimeout(timeout)
    el.onloadeddata=el.onerror=null
    el.removeAttribute('src')
    el.load()
    URL.revokeObjectURL(url)
  }
}

function useVideo(file?:File) {
  const [video,setVideo]=useState<Probe>()
  useEffect(()=>{
    if(!file){setVideo(undefined);return}
    return probeVideo(file,setVideo)
  },[file])
  return file===video?.file ? video : undefined
}

export function ImportDialog({close,open,current,initialFiles}:Props) {
  const [title,setTitle]=useState('')
  const [srt,setSrt]=useState<File>()
  const [media,setMedia]=useState<File>()
  const [error,setError]=useState('')
  const [pending,setPending]=useState(false)
  const [preview,setPreview]=useState<Preview>()
  const [status,setStatus]=useState<Status>()
  const [progress,setProgress]=useState<Progress>()
  const active=useRef<AbortController | null>(null)
  const video=useVideo(media)
  const busy=pending || !!progress
  const speech=!!media && !srt
  useEffect(()=>{
    if(initialFiles?.length)drop(initialFiles)
    return ()=>active.current?.abort()
  },[])
  useEffect(()=>{
    if(!speech)return
    let live=true
    request('asr/status').then(r=>r.json()).then(result=>{
      if(live)setStatus(result)
    }).catch(e=>{
      if(live)setStatus({ready:false,reason:message(e),model:'',device:''})
    })
    return ()=>{live=false}
  },[speech])
  function chooseMedia(f?:File) {
    if(busy)return
    setMedia(f)
    if(!srt){
      setTitle(baseName(f?.name||''))
      setPreview(undefined)
      setError('')
    }
  }
  async function inspect(f?:File) {
    if(busy)return
    setSrt(f)
    setError('')
    setPreview(undefined)
    setTitle(baseName(f?.name||media?.name||''))
    if(!f)return
    setPending(true)
    try {
      setPreview(await (await request('import',{method:'POST',body:f})).json())
    } catch(e){setError(message(e))}
    finally{setPending(false)}
  }
  function drop(files:File[]) {
    if(busy)return
    const movie=files.find(f=>/\.mp4$/i.test(f.name))
    const sub=files.find(f=>/\.srt$/i.test(f.name))
    if(!movie && !sub)return setError('请选择 MP4 视频或中文 SRT 字幕。')
    if(movie)chooseMedia(movie)
    if(sub)void inspect(sub)
  }
  async function recognize(){
    if(!media || !video?.duration || !status?.ready || busy || srt)return
    const controller=new AbortController()
    active.current=controller
    const {signal}=controller
    setError('')
    setProgress({phase:'reading',percent:0,count:0})
    try{
      const result=pages
        ? await (await import('./web/recognize')).transcribe(media,video.duration,signal,setProgress)
        : await recognizeLocal(media,signal)
      const {transcript}=await import('./simplify')
      if(!signal.aborted)setPreview({...result,cues:transcript(result.cues)})
    }catch(e){
      if(!signal.aborted)setError(message(e))
    }finally{
      active.current=null
      setProgress(undefined)
    }
  }
  async function recognizeLocal(file:File,signal:AbortSignal):Promise<Preview>{
    const path='asr/jobs/'+id()
    let cleanup:Promise<unknown> | undefined
    signal.addEventListener('abort',()=>{
      cleanup=request(path,{method:'DELETE',keepalive:true}).catch(()=>{})
    },{once:true})
    let poll=0
    const update=async()=>{
      try{
        const value=await (await request(path,{signal})).json()
        if(active.current?.signal===signal && !signal.aborted)setProgress(value)
      }catch{ /* POST owns all task errors. */ }
      if(active.current?.signal===signal && !signal.aborted)poll=window.setTimeout(update,350)
    }
    poll=window.setTimeout(update,250)
    try{
      const response=await request(path,{method:'POST',body:file,signal,headers:{'Content-Type':'video/mp4'}})
      const result:Preview & {phrases?:Speech[]}=await response.json()
      const phrases=result.phrases?.length?result.phrases:result.cues.map(c=>({start:c.start,end:c.end,text:c.zh}))
      return {asr:result.asr,cues:initialCues(phrases,video!.duration)}
    }finally{
      window.clearTimeout(poll)
      if(cleanup){
        setProgress({phase:'stopping',percent:0,count:0})
        await cleanup
      }
    }
  }
  async function enter(){
    if(!preview || busy || !title.trim())return
    setPending(true)
    const project=create(title.trim(),preview.cues)
    if(preview.asr)project.asr=preview.asr
    try{
      if(!await open(project,video?.error?undefined:media))setError('原项目保存失败，请返回处理。')
    }finally{setPending(false)}
  }
  function dismiss(){
    active.current?.abort()
    close()
  }
  const cards=[
    {icon:Film,label:'选择 MP4',name:'MP4 视频',hint:'提取简体中文字幕',file:media,accept:'.mp4,video/mp4',choose:chooseMedia},
    {icon:FileText,label:'选择中文 SRT',name:'中文 SRT',hint:'沿用已有时间码',file:srt,accept:'.srt',choose:inspect},
  ]
  return <Modal title="导入新项目" close={dismiss}>
    <p>同时导入视频和 SRT 时，优先使用 SRT。视频副本会保存在当前浏览器，供下次继续编辑。</p>
    <div className="sources" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();drop(Array.from(e.dataTransfer.files))}}>
      {cards.map(({icon:Icon,label,name,hint,file,accept,choose})=><div key={label}>
        <label className={'drop'+(file?' picked':'')}>
          <Icon/><b title={file?.name}>{file?.name || name}</b>
          <small>{file===media && media ? (video ? (video.error?'无法预览':clock(video.duration)+' · MP4'):'检查视频中…') :
            file && pending?'解析中…':file?'UTF-8 · SRT':hint}</small>
          <input type="file" aria-label={label} accept={accept} disabled={busy} onChange={e=>{
            const f=e.target.files?.[0]
            if(f)void choose(f)
            e.target.value=''
          }}/>
        </label>
        {file && <button className="icon remove-file" aria-label={'移除'+name} disabled={busy} onClick={()=>void choose()}><X/></button>}
      </div>)}
    </div>
    {current && !media && <button className="use-current" disabled={busy} onClick={()=>chooseMedia(current)}>
      <Film/>使用当前原片另建项目</button>}
    {(media || preview) && <label className="field">项目名称<input maxLength={160} value={title}
      disabled={busy} onChange={e=>setTitle(e.target.value)}/></label>}
    {progress ? <div className="local-info" role="status"><LoaderCircle className="spin"/><div>
      <b>{phases[progress.phase]}{!pages && ['reading','recognizing'].includes(progress.phase) && ' · '+progress.percent+'%'}</b>
      <small>{pages?'音视频不会上传。首次加载约 255 MB，识别可能需要几分钟。可随时取消。':progress.phase==='recognizing'?'已分出 '+progress.count+' 句，完成后可校正中文。':'取消或关闭窗口将停止任务并清理临时文件。'}</small>
    </div></div> : preview ? <div className="local-info" role="status"><Check/><div>
      <b>{preview.asr?'已识别':'已导入'} {preview.cues.length} 句{preview.asr?' · 简体中文 · 用时 '+(preview.asr.totalMs/1000).toFixed(2)+' 秒':''}</b>
      <small>{clock(preview.cues[0].start,true)} 至 {clock(preview.cues.reduce((t,c)=>Math.max(t,c.end),0),true)}</small>
      {preview.duplicate && <div>发现重复序号，将按文件顺序重新编号。</div>}
    </div></div> : <div className="local-info"><ShieldCheck/><div>
      <b>{speech && status?.ready ? status.model+' · '+status.device : '音视频仅在本机处理'}</b>
      {speech&&pages&&<small>首次转写需加载约 255 MB。</small>}
    </div></div>}
    {video?.error && srt && <p role="alert">视频无法预览，进入校对时只导入字幕。</p>}
    {(error || (speech && (video?.error || status?.reason))) && <p role="alert">{error || video?.error || status?.reason}</p>}
    <div className="actions end">{progress ?
      <button className="outline" disabled={progress.phase==='stopping'} onClick={()=>active.current?.abort()}>取消转写</button> :
      <><button onClick={dismiss}>取消</button>
        {preview || srt ? <button className="primary" disabled={!preview || !title.trim() || busy || (!!media && !video)} onClick={enter}>进入校对</button> :
        <button className="primary" disabled={!video?.duration || !status?.ready || !title.trim() || busy} onClick={recognize}>
          <AudioLines/>开始本地转写</button>}</>}
    </div>
  </Modal>
}
