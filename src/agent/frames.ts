import type { Job } from './engine'
import type { Frame } from './dialogue'

// Decode in a separate element so sampling never moves the editor's playhead.
export async function sampleFrames(job:Job,url:string,signal:AbortSignal){
  const d=job.dialogue!,p=job.snapshot,ids=d.batches[d.index]
  const video=document.createElement('video')
  video.muted=true
  video.preload='auto'
  function wait(event:string){
    return new Promise<void>((resolve,reject)=>{
      signal.throwIfAborted()
      const finish=()=>{
        clearTimeout(timer)
        signal.removeEventListener('abort',fail)
        video.removeEventListener('error',fail)
        video.removeEventListener(event,ready)
      }
      const ready=()=>{finish();resolve()}
      const fail=()=>{finish();reject(new Error('无法读取视频画面，请检查原片或关闭「附带画面」。'))}
      const timer=setTimeout(fail,12000)
      signal.addEventListener('abort',fail)
      video.addEventListener('error',fail)
      video.addEventListener(event,ready)
    })
  }
  try{
    video.src=url
    await wait('loadeddata')
    const canvas=document.createElement('canvas')
    const scale=Math.min(1,640/Math.max(video.videoWidth,video.videoHeight))
    canvas.width=Math.max(1,Math.round(video.videoWidth*scale))
    canvas.height=Math.max(1,Math.round(video.videoHeight*scale))
    const ctx=canvas.getContext('2d')!
    const start=d.window?.start??0,end=Math.min(video.duration*1000,d.window?.end??Infinity)
    const ranges=d.continuous && d.batches.length===1?[{start,end}]:
      ids.map(i=>({start:Math.max(start,p.cues[i].start),end:Math.min(end,p.cues[i].end)}))
        .filter(c=>c.start<c.end)
    if(start>=end)throw new Error('指定的时间超出视频时长。')
    const duration=ranges.reduce((sum,c)=>sum+c.end-c.start,0)
    const count=Math.min(8,Math.max(1,Math.ceil(duration/4000)))
    const frames:Frame[]=[]
    for(let n=0;n<count;n++){
      signal.throwIfAborted()
      let offset=duration*(n+0.5)/count
      for(const c of ranges){
        if(offset>=c.end-c.start){offset-=c.end-c.start;continue}
        const ms=Math.floor(c.start+offset)
        if(ms>=video.duration*1000)break
        video.currentTime=ms/1000
        await wait('seeked')
        ctx.drawImage(video,0,0,canvas.width,canvas.height)
        frames.push({ms,url:canvas.toDataURL('image/jpeg',0.72)})
        break
      }
    }
    if(!frames.length)throw new Error('所选字幕超出视频时长，无法提取画面。')
    return frames
  }finally{
    video.removeAttribute('src')
    video.load()
  }
}
