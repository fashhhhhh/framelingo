import { Input, Output, BlobSource, BufferTarget, Mp4OutputFormat, MP4, Conversion } from 'mediabunny'
import { download, type Progress } from '../video'
import type { Project } from '../model'
import { canvas,paint } from './captions'

export async function encode(p:Project,bi:boolean,blob:Blob,signal:AbortSignal,update:(p:Progress)=>void){
  const start=performance.now()
  signal.throwIfAborted()
  update({phase:'checking',percent:0})
  if(!('VideoEncoder' in window))throw new Error('浏览器不支持视频编码，请改用新版桌面 Edge、Chrome 或导出 SRT。')
  const input=new Input({source:new BlobSource(blob),formats:[MP4]})
  const target=new BufferTarget()
  const output=new Output({format:new Mp4OutputFormat(),target})
  try{
    const track=await input.getPrimaryVideoTrack()
    if(!track)throw new Error('无法读取视频轨道。')
    const w=await track.getDisplayWidth(),h=await track.getDisplayHeight()
    const ctx=canvas(w,h),layer=canvas(w,h)
    let i=0,active=-1
    const conversion=await Conversion.init({input,output,video:{
      codec:'avc',allowTransformationMetadata:false,
      process(sample){
        const t=sample.timestamp*1000
        while(i<p.cues.length && p.cues[i].end<=t)i++
        sample.draw(ctx,0,0,w,h)
        if(i<p.cues.length && p.cues[i].start<=t){
          if(active!==i){
            layer.clearRect(0,0,w,h)
            try{paint(layer,p.cues[i],bi,p.captionStyle)}catch{throw new Error('第 '+(i+1)+' 句占用画面过多，请调小字号或拆分字幕。')}
            active=i
          }
          ctx.drawImage(layer.canvas,0,0)
        }
        return ctx.canvas
      }
    }})
    if(!conversion.isValid||conversion.discardedTracks.some(x=>x.track.isVideoTrack()||x.track.isAudioTrack()))
      throw new Error('浏览器无法完整保留原片音视频轨，请换用本机版或导出 SRT。')
    signal.throwIfAborted()
    const cancel=()=>void conversion.cancel().catch(()=>{})
    signal.addEventListener('abort',cancel)
    conversion.onProgress=value=>update({phase:'encoding',percent:Math.floor(100*value)})
    try{await conversion.execute()}finally{signal.removeEventListener('abort',cancel)}
    signal.throwIfAborted()
    if(!target.buffer?.byteLength)throw new Error('未能生成视频，请重试。')
    const url=URL.createObjectURL(new Blob([target.buffer],{type:'video/mp4'}))
    download(url,p.name.replace(/[\\/:*?"<>|]/g,'_')+(bi?'.ja-zh.mp4':'.ja.mp4'))
    setTimeout(()=>URL.revokeObjectURL(url),60000)
    return {ms:Math.round(performance.now()-start),size:target.buffer.byteLength}
  }finally{input.dispose()}
}
