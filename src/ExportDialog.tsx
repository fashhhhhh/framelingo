import {useEffect,useRef,useState} from 'react'
import {ChevronLeft,ChevronRight,Download,FileText,Film,LoaderCircle,MonitorCheck,TriangleAlert} from 'lucide-react'
import {Modal} from './Modal'
import {CaptionControls} from './CaptionControls'
import {defaultStyle, type CaptionStyle, clock, message, missing, request, send, type Cue, type Project} from './model'
import {demoVideo} from './runtime'
import {download,renderVideo,type Progress} from './video'
import './export.css'

type Props={
  close:()=>void; project:Project; media:string; file?:File; attach:(f:File)=>void
  changeStyle:(s:CaptionStyle)=>void
  remember:(settings:NonNullable<Project['lastExport']>)=>void
  warnings:number; jump:(i:number)=>void; done:(msg:string)=>void
}
const phases={pending:'准备视频',reading:'读取本机原片',checking:'检查视频和字幕',encoding:'合成视频',ready:'准备下载',canceling:'正在取消并清理临时文件'}

function Frame({media,cue,bi,ready,style}:{media:string;cue:Cue;style:CaptionStyle;bi:boolean;ready:(ok:boolean)=>void}){
  const ref=useRef<HTMLVideoElement>(null)
  const [shape,setShape]=useState('')
  const [layer,setLayer]=useState('')
  const [error,setError]=useState('')
  useEffect(()=>{
    if(!shape)return
    const v=ref.current!
    v.currentTime=Math.min((cue.start+cue.end)/2000, Math.max(0,v.duration-.04))
    const task=new AbortController()
    const reader=new FileReader()
    reader.onload=async()=>{
      const image=new Image()
      image.src=String(reader.result)
      try{
        await image.decode()
        if(!task.signal.aborted){setLayer(image.src);ready(true)}
      }catch{if(!task.signal.aborted)setError('字幕预览加载失败，请重试。')}
    }
    reader.onerror=()=>setError('未能读取字幕预览，请重试。')
    setError('')
    ready(false)
    const payload={captionStyle:style,id:cue.id,start:cue.start,end:cue.end,zh:cue.zh,ja:cue.ja}
    // Coalesce slider movements before starting a new local render.
    const wait=window.setTimeout(()=>request('video/preview?'+shape+'&bilingual='+bi,{method:'POST',body:JSON.stringify(payload),
      headers:{'Content-Type':'application/json'},signal:task.signal})
      .then(r=>r.blob()).then(blob=>{
        if(task.signal.aborted)return
        reader.readAsDataURL(blob)
      }).catch(e=>{if(!task.signal.aborted)setError(message(e))}),95)
    return ()=>{window.clearTimeout(wait);task.abort();reader.abort()}
  },[shape,cue,bi,ready,style])
  return <>
    <div className="export-frame">
      <video ref={ref} src={media} muted playsInline preload="auto" onLoadedMetadata={e=>{
        const v=e.currentTarget
        setShape('width='+v.videoWidth+'&height='+v.videoHeight)
      }} onError={()=>{setError('无法读取原片，请重新关联视频。');ready(false)}}/>
      {layer&&!error?<img alt="字幕合成预览" src={layer}/>:!error && <LoaderCircle className="spin"/>}
    </div>
    {error && <p role="alert">{error}</p>}
  </>
}

function timingProblem(p:Project){
  for(let i=0;i<p.cues.length;i++){
    const c=p.cues[i]
    if(i && p.cues[i-1].end>c.start)return {i,reason:'与前句重叠，请先调整时间。'}
    if(p.duration && c.end>p.duration)return {i,reason:'超出原片时长，请核对关联视频或调整时间。'}
  }
}

export function ExportDialog({close,project:p,media,file,attach,warnings,jump,done,remember,changeStyle}:Props){
  const style=p.captionStyle??defaultStyle
  const [video,setVideo]=useState(p.lastExport?.video??!!media)
  const [bi,setBi]=useState(p.lastExport?.bilingual??!!media)
  const [index,setIndex]=useState(p.selected)
  const [ready,setReady]=useState(false)
  const [error,setError]=useState('')
  const [progress,setProgress]=useState<Progress>()
  const [busy,setBusy]=useState(false)
  const active=useRef<AbortController|null>(null)
  useEffect(()=>()=>active.current?.abort(),[])
  const c=p.cues[index],gaps=p.cues.filter(missing).length
  const left=p.cues.filter(c=>!c.confirmed).length
  const problem=video && media ? timingProblem(p) : undefined
  const name=p.name.replace(/[\\/:*?"<>|]/g,'_')
  const time=clock(c.start,true)+' → '+clock(c.end,true)
  const srtTime=(ms:number)=>(ms<3600000?'00:':'')+clock(ms,true).replace('.',',')
  const issue=gaps?p.cues.findIndex(missing):problem?.i
  function dismiss(){active.current?.abort();close()}
  function stop(){
    setProgress({phase:'canceling',percent:0})
    active.current?.abort()
  }
  function link(f:File){
    setReady(false)
    setError('')
    attach(f)
  }
  async function run(){
    if(busy)return
    const task=new AbortController()
    active.current=task
    setBusy(true)
    setError('')
    try{
      if(video){
        setProgress({phase:'pending',percent:0})
        const result=await renderVideo(p,bi,file,media===demoVideo,task.signal,setProgress)
        done('已请求下载 MP4 · '+(result.size/1048576).toFixed(1)+' MB · 用时 '+(result.ms/1000).toFixed(1)+' 秒')
      }else{
        const response=await request('export?bilingual='+bi,{...send(p),signal:task.signal})
        const url=URL.createObjectURL(await response.blob())
        const filename=name+(bi?'.ja-zh.srt':'.ja.srt')
        download(url,filename)
        window.setTimeout(()=>URL.revokeObjectURL(url),30000)
        done('已请求下载 '+filename)
      }
      remember({video,bilingual:bi})
      close()
    }catch(e){
      if(!task.signal.aborted)setError(message(e))
    }finally{
      active.current=null
      setBusy(false)
      setProgress(undefined)
    }
  }
  return <Modal title="导出" close={dismiss}>
    <div className="export-grid">
      <div className="export-preview">
        <div className="export-caption"><b>{video?'成片预览':'字幕预览'}</b><small>{index+1} / {p.cues.length} 句</small></div>
        {video ? media ? <Frame style={style} key={media} cue={c} bi={bi} ready={setReady} media={media}/> :
          <div className="export-attach"><Film/><b>请先关联 MP4 原片</b>
            <small>{p.mediaName || '只有字幕时，也可以直接下载 SRT。'}</small>
            <label className="choose outline">选择本机视频<input type="file" accept=".mp4,video/mp4" aria-label="选择导出原片"
              onChange={e=>{const f=e.target.files?.[0];if(f)link(f)}}/></label></div> :
          <div className="export-srt"><code>{index+1}<br/>{srtTime(c.start)} --&gt; {srtTime(c.end)}</code>
            <div lang="ja">{c.ja || '（暂无日语）'}</div>{bi && <div>{c.zh}</div>}</div>}
        <div className="export-step">
          <button className="icon" aria-label="预览上一句" disabled={busy||!index} onClick={()=>{setReady(false);setIndex(index-1)}}><ChevronLeft/></button>
          <code>{time}</code>
          <button className="icon" aria-label="预览下一句" disabled={busy||index===p.cues.length-1} onClick={()=>{setReady(false);setIndex(index+1)}}><ChevronRight/></button>
        </div>
        {video && media && <small className="export-source" title={p.mediaName}>
          {media===demoVideo?'无声示例':'保留原声'} · 字幕样式随项目保存</small>}
      </div>
      <div className="export-settings">
        <b>导出格式</b>
        <div className="seg export-type">{['MP4 视频','SRT 字幕'].map((label,i)=>
          <button key={label} disabled={busy} aria-pressed={video===(i===0)} onClick={()=>{
            if(video!==(i===0)){setVideo(i===0);setError('');setReady(false)}
          }}>{i?<FileText/>:<Film/>}{label}</button>)}</div>
        <b>字幕语言</b>
        <div className="seg">{['日语单语','中日双语（日语在上）'].map((label,i)=>
          <button key={label} aria-pressed={bi===!!i} disabled={busy} onClick={()=>{if(bi!==!!i){setBi(!!i);setReady(false)}}}>{label}</button>)}</div>
        {video && media && <CaptionControls value={style} busy={busy} change={s=>{
          if(s===style)return
          setReady(false)
          setError('')
          changeStyle(s)
        }}/>}
        {!video&&<p>UTF-8 文本，保留时间码与换行。字幕样式仅适用于 MP4。</p>}
      </div>
    </div>
    <div className="export-result">
        {progress ? <div className="render-progress" role="status">
          <div><b>{phases[progress.phase]}</b>{['reading','encoding'].includes(progress.phase) && <code>{progress.percent}%</code>}</div>
          <progress max="100" value={['reading','encoding'].includes(progress.phase)?progress.percent:undefined}/>
          <small>关闭窗口将取消本次导出。</small>
        </div> : gaps ? <div className="notice error"><TriangleAlert/>有 {gaps} 句内容不完整，请先补全中日字幕。</div> :
          problem ? <div className="notice error"><TriangleAlert/>第 {problem.i+1} 句{problem.reason}</div> :
          (left || warnings) ? <div className="notice"><TriangleAlert/>{left} 句未确认，{warnings} 句有疑点。将按原样导出。</div> :
          <div className="success">全部 {p.cues.length} 句已确认。</div>}
        {error && <p role="alert">{error}</p>}
    </div>
    <div className="export-foot">
      <small><MonitorCheck/>{bi?'双语':'日语'} {video?'MP4':'SRT'} · 仅在本机处理</small>
      {progress ? <button className="outline" disabled={progress.phase==='canceling'} onClick={stop}>取消导出</button> :
        <><button onClick={dismiss}>返回校对</button>
          {issue!==undefined?<button className="primary" onClick={()=>jump(issue)}>{gaps?'定位第一个缺口':'定位第 '+(issue+1)+' 句'}</button>:
          <button className="primary" disabled={busy || (video && (!media || !ready))} onClick={run}>
            <Download/>{video?'导出 MP4':left||warnings?'确认并导出':'下载 SRT'}</button>}</>}
    </div>
  </Modal>
}
