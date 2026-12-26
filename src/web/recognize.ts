import { initialCues } from '../sourceCaptions'
import type { Segment } from './speech.worker'
type Status={phase:'extracting'|'loading'|'recognizing';percent:number;count:number}
const now=()=>Math.round(performance.now())
export async function transcribe(file:File,duration:number,signal:AbortSignal,progress:(value:Status)=>void){
  const start=now()
  signal.throwIfAborted()
  progress({phase:'extracting',percent:0,count:0})
  const context=new OfflineAudioContext(1,1,16000)
  const audio=await context.decodeAudioData(await file.arrayBuffer()).catch(()=>{
    throw new Error('未读取到可解码的音轨，请检查原片或导入中文 SRT。')
  })
  signal.throwIfAborted()
  const samples=new Float32Array(audio.length)
  for(let channel=0;channel<audio.numberOfChannels;channel++){
    const values=audio.getChannelData(channel)
    for(let i=0;i<values.length;i++)samples[i]+=values[i]/audio.numberOfChannels
  }
  if(!samples.some(value=>Math.abs(value)>.003))throw new Error('音轨几乎无声，请检查原片或导入 SRT。')
  const audioMs=Math.round(audio.duration*1000)
  const begin=now()
  progress({phase:'loading',percent:0,count:0})
  const worker=new Worker(new URL('./speech.worker.ts',import.meta.url),{type:'module'})
  let loaded=begin
  let cancel=()=>{}
  try{
    const result=await new Promise<Segment[]>((resolve,reject)=>{
      cancel=()=>reject(new DOMException('已取消','AbortError'))
      signal.addEventListener('abort',cancel,{once:true})
      worker.onerror=()=>reject(new Error('无法启动识别组件，可改用本机版或导入中文 SRT。'))
      worker.onmessage=({data})=>{
        if(data.error)reject(new Error(data.error))
        if(data.phase){loaded=now();progress({phase:'recognizing',percent:0,count:0})}
        if(data.result)resolve(data.result)
      }
      worker.postMessage(samples,[samples.buffer])
    })
    const cues=initialCues(result,Math.min(duration,audioMs))
    return {cues,asr:{engine:'sherpa-onnx 2.0.4 WASM',model:'SenseVoiceSmall · INT8',at:new Date().toISOString(),
      device:'浏览器 CPU',audioMs,extractMs:begin-start,loadMs:loaded-begin,recognitionMs:now()-loaded,totalMs:now()-start}}
  }finally{worker.terminate();signal.removeEventListener('abort',cancel)}
}
