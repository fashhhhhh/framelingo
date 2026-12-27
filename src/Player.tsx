import { captionModes, useSettings } from './Settings'
import { playbackPosition, rememberPosition } from './mediaStore'
import { forwardRef, useLayoutEffect, useEffect, useImperativeHandle, useMemo, useRef, useState, type ChangeEvent } from 'react'
import { AudioLines, ChevronDown, Maximize, Minimize, Pause, Play, Repeat2, SkipBack, SkipForward, Video, Volume2, VolumeX } from 'lucide-react'
import { asset, demoVideo } from './runtime'
import { paint } from './web/captions'
import { clock, cueLookup, pad, type Project, type CaptionStyle, type Cue } from './model'

export type Controls = { seek: (ms:number)=>void; pause:()=>void; toggle:()=>void; replay:(target?:Cue)=>void; position:()=>number }
type Props = {
  p: Project; url: string; link: (file:File)=>void; move:(index:number)=>void
  onTime: (index:number, playing:boolean)=>void; metadata:(duration:number)=>void
  onFailure:()=>void; issues:boolean[]
}
function StyledLayer({cue,mode,style,aspect}:{cue:Cue;mode:string;style:CaptionStyle;aspect:number}){
  const ref=useRef<HTMLCanvasElement>(null)
  const [overflow,setOverflow]=useState(false)
  const ja=mode!=='中文字幕'?cue.ja:''
  const zh=mode!=='日语字幕'?cue.zh:''
  useEffect(()=>{
    const canvas=ref.current!
    canvas.width=Math.round(Math.min(1440,1440*aspect))
    canvas.height=Math.round(Math.min(1440,1440/aspect))
    const ctx=canvas.getContext('2d')
    if(!ctx){setOverflow(true);return}
    try{
      paint(ctx,{...cue,ja,zh},!!zh,style)
      setOverflow(false)
    }catch{setOverflow(true)}
  },[aspect,style,cue,ja,zh])
  return <>
    <canvas className="styled-layer" ref={ref} hidden={overflow} aria-label={[ja,zh].join(' ')}/>
    {overflow&&<div className="sub-overlay"><span>{[ja,zh].filter(Boolean).join('\n')}</span></div>}
  </>
}

export const Player = forwardRef<Controls,Props>(function Player({p,url,link,move,onTime,metadata,onFailure,issues},ref){
  const media = useRef<HTMLVideoElement>(null)
  const shell = useRef<HTMLElement>(null)
  const stopAt = useRef<number|null>(null)
  const pendingReplay=useRef<Cue|null>(null)
  const [waiting,setWaiting]=useState(false)
  const [playing, setPlaying] = useState(false)
  const [position, setPosition] = useState(0)
  const [aspect,setAspect]=useState(16/9)
  const [duration, setDuration] = useState(0)
  const [muted, setMuted] = useState(false)
  const {settings}=useSettings()
  const [automatic]=useState(p.asr||!p.cues[p.selected].ja?'中日双语':'日语字幕')
  const [mode,setMode]=useState(settings.captions==='自动'?automatic:settings.captions)
  useEffect(()=>setMode(settings.captions==='自动'?automatic:settings.captions),[settings.captions,automatic])
  useEffect(()=>{if(media.current)media.current.playbackRate=settings.speed},[settings.speed])
  const project=useRef(p)
  project.current=p
  useLayoutEffect(()=>{
    const video=media.current
    if(!video || !p.mediaId)return
    const record=()=>{
      if(video.readyState)rememberPosition(project.current,Math.round(video.currentTime*1000))
    }
    window.addEventListener('pagehide',record)
    video.addEventListener('timeupdate',record)
    video.addEventListener('pause',record)
    video.addEventListener('seeked',record)
    return ()=>{
      record()
      window.removeEventListener('pagehide',record)
      video.removeEventListener('timeupdate',record)
      video.removeEventListener('pause',record)
      video.removeEventListener('seeked',record)
    }
  },[p.id,p.mediaId])
  const [expanded, setExpanded] = useState(false)
  const [error,setError] = useState('')
  const n = p.selected, cue = p.cues[n]
  const currentAt=useMemo(()=>cueLookup(p.cues),[p.cues])
  const now=p.cues[currentAt(position)]
  const segments=useMemo(()=>duration>0 && p.cues.map((c,i)=>
    <i key={c.id} className={issues[i]?'risk':c.confirmed?'checked':''}
       style={{left:c.start/duration*100+'%',width:(c.end-c.start)/duration*100+'%'}}/>),[duration,p.cues,issues])

  function tick() {
    const v=media.current
    if(!v) return
    let t = Math.round(v.currentTime*1000)
    if(stopAt.current !== null && t >= stopAt.current) {
      t = stopAt.current - 1
      stopAt.current = null
      v.pause()
      v.currentTime = t/1000
    }
    setPosition(t)
    onTime(currentAt(t),!v.paused)
  }
  const latest = useRef(tick)
  latest.current = tick
  useEffect(()=>{
    if(!playing) return
    let frame = 0
    function draw(){latest.current();frame=requestAnimationFrame(draw)}
    draw()
    return ()=>cancelAnimationFrame(frame)
  },[playing])
  useEffect(()=>{
    const update=()=>setExpanded(document.fullscreenElement===shell.current)
    document.addEventListener('fullscreenchange',update)
    return ()=>document.removeEventListener('fullscreenchange',update)
  },[])
  function pause(){
    pendingReplay.current=null
    setWaiting(false)
    media.current?.pause()
  }
  function seek(ms:number){
    stopAt.current = null
    pause()
    if(!media.current || !media.current.readyState) return
    media.current.currentTime = Math.min(ms,duration||Infinity)/1000
    tick()
  }
  function play() {
    const v=media.current
    if(!v) return
    setError('')
    void v.play().catch(e=>{if(e.name!=='AbortError') setError('无法播放，请尝试重新关联或更换视频。')})
  }
  function toggle() {
    if(!media.current) return
    stopAt.current=null
    if(pendingReplay.current){pause();return}
    if(media.current.paused) play()
    else media.current.pause()
  }
  function replay(target=cue) {
    const video=media.current
    if(!video)return
    // A search may finish before the network video has metadata.
    if(!video.readyState){
      pendingReplay.current=target
      setWaiting(true)
      return
    }
    if(target.start >= video.duration*1000)return
    seek(target.start)
    stopAt.current=target.end
    play()
  }
  useImperativeHandle(ref,()=>({seek,toggle,replay,position:()=>position,pause}))
  function choose(e: ChangeEvent<HTMLInputElement>) {
    const f=e.target.files?.[0]
    if(f) link(f)
    e.target.value=''
  }
  const attachment = <label className={'choose ' + (url ? 'as-link' : 'outline')} title="关联本地视频">
    <Video/>{url ? '更换视频' : '关联视频'}<input aria-label="关联本地视频" type="file" accept="video/mp4,.mp4" onChange={choose}/>
  </label>

  if (!url) return <section className="card context">
    <div className="section-title"><h2>字幕预览</h2>{attachment}</div>
    <div className="caption-preview">
      {cue.ja && <span lang="ja">{cue.ja}</span>}
      <span>{cue.zh}</span>
    </div>
    <div className="caption-nav">
      <button className="icon" aria-label="上一句" disabled={!n} onClick={()=>move(n-1)}><SkipBack/></button>
      <code>{clock(cue.start,true)} – {clock(cue.end,true)}</code>
      <button className="icon" aria-label="下一句" disabled={!p.cues[n+1]} onClick={()=>move(n+1)}><SkipForward/></button>
    </div>
    {p.mediaName && <small className="media-note" title={p.mediaName}>待关联 · {p.mediaName}</small>}
  </section>

  return <section className="card player" ref={shell}>
    <div className="section-title"><h2>原片预览</h2>
      {p.sample && !p.mediaName ? <small>无声视频</small> : attachment}
      <label className="mode"><select aria-label="显示字幕" value={mode} onChange={e=>setMode(e.target.value)}>
        {captionModes.map(t=><option key={t}>{t}</option>)}
      </select><ChevronDown/></label>
    </div>
    <div className="screen" onClick={toggle}>
      <video ref={media} src={url} playsInline preload="auto" poster={url===demoVideo?asset('demo.png'):undefined}
        onLoadedMetadata={e=>{
          const v=e.currentTarget
          if(!v.videoWidth || !Number.isFinite(v.duration) || v.duration<=0){onFailure();return}
          const d=Math.round(v.duration*1000)
          setAspect(v.videoWidth/v.videoHeight)
          setDuration(d); metadata(d)
          const request=pendingReplay.current
          pendingReplay.current=null
          setWaiting(false)
          if(request?.id===cue.id && cue.start<d){replay(cue);return}
          v.currentTime = Math.min(playbackPosition(p),d)/1000
          tick()
        }} onError={onFailure} onPlay={()=>setPlaying(true)} onPause={()=>setPlaying(false)}
        onTimeUpdate={tick} onSeeked={tick} />
      {now && mode!=='隐藏字幕' && (p.captionStyle
        ? <StyledLayer cue={now} mode={mode} style={p.captionStyle} aspect={aspect}/>
        : <div className="sub-overlay">
        {mode!=='中文字幕' && now.ja && <span lang="ja">{now.ja}</span>}
        {mode!=='日语字幕' && now.zh && <span>{now.zh}</span>}
      </div>)}
    </div>
    <div className="timeline" title="拖动定位 · 橙色为疑点，深绿为已确认">
      <div className="track" aria-hidden="true">{segments}</div>
      <div className="playhead" style={{left:position/(duration||1)*100+'%'}}/>
      <input aria-label="播放位置" type="range" min={0} max={duration} step="1" value={position}
        onChange={e=>{const t=+e.target.value;stopAt.current=null;media.current!.currentTime=t/1000;tick()
          const idx=currentAt(t);if(idx>=0) onTime(idx,true)}}/>
    </div>
    <div className="controls">
      <button className="icon" title="上一句" aria-label="上一句" disabled={!n} onClick={()=>move(n-1)}><SkipBack/></button>
      <button className="icon play" title={waiting?'取消等待回放':'空格 播放或暂停'} aria-label={waiting?'取消等待回放':playing?'暂停':'播放'} onClick={toggle}>{playing||waiting?<Pause/>:<Play/>}</button>
      <button className="icon" title="下一句" aria-label="下一句" disabled={n===p.cues.length-1} onClick={()=>move(n+1)}><SkipForward/></button>
      <div className="clock">{waiting?<span role="status">等待回放…</span>:<><b>{clock(position)}</b> / {clock(duration)}</>}</div>
      {(!p.sample || !!p.mediaName) && <button className="icon sound" aria-label={muted?'取消静音':'静音'} onClick={()=>{media.current!.muted=!muted;setMuted(!muted)}}>{muted?<VolumeX/>:<Volume2/>}</button>}
      <button className="replay" title={'回放第 '+pad(n+1)+' 句'} disabled={!duration||cue.start>=duration} onClick={()=>replay()}>
        {p.sample?<Repeat2/>:<AudioLines/>}<span>{p.sample?'重播本句':'回听本句'}</span></button>
      <button className="icon expand" aria-label={expanded?'退出全屏':'全屏'} onClick={()=>expanded?document.exitFullscreen():shell.current?.requestFullscreen()}>
        {expanded?<Minimize/>:<Maximize/>}</button>
    </div>
    {error && <p role="alert">{error}</p>}
  </section>
})
