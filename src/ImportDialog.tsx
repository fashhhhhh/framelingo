import { useEffect, useRef, useState } from 'react'
import { AudioLines, Check, Download, FileText, Film, LoaderCircle, ShieldCheck, X } from 'lucide-react'
import { pages } from './runtime'
import { Modal } from './Modal'
import { type Cue, type Project, type Recognition, clock, create, id, message, request } from './model'
import './import.css'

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
    <p>统计包含繁简转换。可在「修改原文」中核对转写原文。</p>
    <p>提取音轨 {run.extractMs} 毫秒，加载模型 {run.loadMs} 毫秒，识别与分段 {run.recognitionMs} 毫秒。总耗时还包括读取文件和启动进程。</p>
    <p>改动按当前稿与识别原稿的差异逐句统计，恢复原稿后不再计入。统计文件不含文件名、字幕和音视频。</p>
    <div className="actions end"><button onClick={close}>返回校对</button>
      <button className="primary" onClick={download}><Download/>导出转写统计</button></div>
  </Modal>
}

function useVideo(file?:File) {
  const [video,setVideo]=useState<{file:File; duration:number; error?:string}>()
  useEffect(()=>{
    if(!file) {setVideo(undefined);return}
    const el=document.createElement('video')
    const url=URL.createObjectURL(file)
    const finish=(ok:boolean)=>{
      clearTimeout(timeout)
      el.onloadeddata=el.onerror=null
      if(ok && el.videoWidth && el.duration>0 && Number.isFinite(el.duration)){
        setVideo({file,duration:Math.round(el.duration*1000)})
      } else setVideo({file,duration:0,error:'浏览器无法播放该视频，请更换可播放的 MP4 或选择中文 SRT。'})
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
    request('asr/status').then(r=>r.json()).then(setStatus).catch(e=>
      setStatus({ready:false,reason:message(e),model:'',device:''}))
    return ()=>active.current?.abort()
  },[])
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
  async function showTranscript(result:Preview,signal:AbortSignal){
    const {simplified}=await import('./simplify')
    if(!signal.aborted)setPreview({...result,cues:simplified(result.cues)})
  }
  async function recognize(){
    if(!media || !video?.duration || !status?.ready || busy || srt)return
    const controller=new AbortController()
    active.current=controller
    const signal=controller.signal
    if(pages){
      setError('')
      setProgress({phase:'reading',percent:0,count:0})
      try{
        const {transcribe}=await import('./web/recognize')
        const result=await transcribe(media,video.duration,signal,setProgress)
        await showTranscript(result,signal)
      }catch(e){if(!signal.aborted)setError(message(e))}
      finally{active.current=null;setProgress(undefined)}
      return
    }
    const path='asr/jobs/'+id()
    let cleanup:Promise<unknown> | undefined
    signal.addEventListener('abort',()=>{
      cleanup=request(path,{method:'DELETE',keepalive:true}).catch(()=>{})
    },{once:true})
    setError('')
    setProgress({phase:'reading',percent:0,count:0})
    let poll=0
    const update=async()=>{
      try{
        const value=await (await request(path,{signal})).json()
        if(active.current===controller && !signal.aborted)setProgress(value)
      }catch{ /* POST owns all task errors. */ }
      if(active.current===controller && !signal.aborted)poll=window.setTimeout(update,350)
    }
    poll=window.setTimeout(update,250)
    try{
      const response=await request(path,{method:'POST',body:media,signal,headers:{'Content-Type':'video/mp4'}})
      const data:Preview=await response.json()
      await showTranscript(data,signal)
    }catch(e){
      if(!signal.aborted)setError(message(e))
    }finally{
      window.clearTimeout(poll)
      if(cleanup){
        setProgress({phase:'stopping',percent:0,count:0})
        await cleanup
      }
      active.current=null
      setProgress(undefined)
    }
  }
  async function enter(){
    if(!preview || busy || !title.trim())return
    setPending(true)
    const project=create(title.trim(),preview.cues)
    if(preview.asr)project.asr=preview.asr
    try{
      if(!await open(project,media))setError('原项目保存失败，请返回处理。')
    }finally{setPending(false)}
  }
  function dismiss(){
    active.current?.abort()
    close()
  }
  const cards=[
    {icon:Film,label:'选择 MP4',name:'MP4 视频',hint:'本地识别中文口播',file:media,accept:'.mp4,video/mp4',choose:chooseMedia},
    {icon:FileText,label:'选择中文 SRT',name:'中文 SRT',hint:'沿用已有时间码',file:srt,accept:'.srt',choose:inspect},
  ]
  return <Modal title="导入新项目" close={dismiss}>
    <p>选择或拖入任意一种文件。视频和字幕一起导入时，直接使用已有字幕，跳过语音识别。</p>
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
      <small>{pages?'音视频不会上传。首次加载约 65 MB，识别可能需要几分钟。可随时取消。':progress.phase==='recognizing'?'已分出 '+progress.count+' 句，完成后可校正中文。':'取消或关闭窗口将停止任务并清理临时文件。'}</small>
    </div></div> : preview ? <div className="local-info" role="status"><Check/><div>
      <b>{preview.asr?'已识别':'已导入'} {preview.cues.length} 句{preview.asr?' · 简体中文 · 用时 '+(preview.asr.totalMs/1000).toFixed(2)+' 秒':''}</b>
      <small>{clock(preview.cues[0].start,true)} 至 {clock(preview.cues.reduce((t,c)=>Math.max(t,c.end),0),true)}</small>
      {preview.duplicate && <div>发现重复序号，将按文件顺序重新编号。</div>}
      {preview.asr && <small>请先回听并校正中文，再使用 AI 翻译。</small>}
    </div></div> : <div className="local-info"><ShieldCheck/><div>
      <b>{speech && status?.ready ? status.model+' · '+status.device : '音视频仅在本机处理'}</b>
      <small>{speech&&pages?'首次转写需加载约 65 MB。适合短片，请在识别后回听校正。':speech?'转写后自动清理临时音视频。在线翻译需另行确认。':'转写无需密钥，原片不会发送给翻译模型。'}</small>
    </div></div>}
    {(error || (speech && (video?.error || status?.reason))) && <p role="alert">{error || video?.error || status?.reason}</p>}
    <div className="actions end">{progress ?
      <button className="outline" disabled={progress.phase==='stopping'} onClick={()=>active.current?.abort()}>取消转写</button> :
      <><button onClick={dismiss}>取消</button>
        {preview || srt ? <button className="primary" disabled={!preview || !title.trim() || busy} onClick={enter}>进入校对</button> :
        <button className="primary" disabled={!video?.duration || !status?.ready || !title.trim() || busy} onClick={recognize}>
          <AudioLines/>开始本地转写</button>}</>}
    </div>
  </Modal>
}
