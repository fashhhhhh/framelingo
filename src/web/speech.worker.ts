// The model runs entirely in this disposable worker. No video or audio leaves the browser.
const root=new URL(import.meta.env.BASE_URL+'speech/2.0.4/',self.location.origin).href
const rate=16000
type Stream={acceptWaveform(rate:number,audio:Float32Array):void;free():void}
type Recognition={text:string;event?:string;tokens:string[];timestamps:number[]}
type Decoder={
  createStream():Stream;decode(stream:Stream):void;getResult(stream:Stream):Recognition;free():void
}
type Detector={
  createStream():Stream & {inputFinished():void}
  isReady(stream:Stream):boolean;process(stream:Stream):void;flush(stream:Stream):void
  isEmpty(stream:Stream):boolean;front(stream:Stream):{start:number;samples:Float32Array}
  pop(stream:Stream):void;free():void
}
export type Segment=Recognition & {start:number;end:number}

async function load(){
  const runtime=await import(/* @vite-ignore */ root+'sherpa.js')
  const response=await fetch(root+'sherpa-onnx-wasm-main-vad-asr.data')
  if(!response.ok)throw Error('Missing speech model')
  const data=await response.arrayBuffer()
  if(data.byteLength!==240193589)throw Error('Incomplete speech model')
  const module=await new Promise<object>((resolve,reject)=>{
    const config={
      locateFile:(file:string)=>root+file,
      getPreloadedPackage:()=>data,
      onRuntimeInitialized:()=>resolve(config),
      onAbort:reject,
    }
    runtime.initialize(config)
  })
  const vad:Detector=runtime.createVad(module,{
    sileroVad:{model:'silero_vad.onnx',threshold:.5,minSilenceDuration:.55,
      minSpeechDuration:.2,maxSpeechDuration:16,windowSize:512},
    sampleRate:rate,numThreads:1,bufferSizeInSeconds:60,provider:'cpu',
  })
  const model:Decoder=new runtime.OfflineRecognizer({modelConfig:{
    tokens:'tokens.txt',provider:'cpu',numThreads:1,debug:0,
    senseVoice:{model:'sense-voice.onnx',language:'zh',useInverseTextNormalization:1},
  }},module)
  return {model,vad}
}

function recognize(audio:Float32Array,vad:Detector,model:Decoder){
  const segments:Segment[]=[]
  const speech=vad.createStream()
  try{
    // Keep a little context for soft syllables at either edge of a detected phrase.
    for(let pos=0;pos<audio.length;pos+=rate){
      speech.acceptWaveform(rate,audio.subarray(pos,pos+rate))
      const last=pos+rate>=audio.length
      if(last)speech.inputFinished()
      while(vad.isReady(speech))vad.process(speech)
      if(last)vad.flush(speech)
      while(!vad.isEmpty(speech)){
        const {start,samples}=vad.front(speech)
        vad.pop(speech)
        const left=Math.max(0,start-3040)
        const right=Math.min(audio.length,start+samples.length+3520)
        if(start<0||right<=left)continue
        const stream=model.createStream()
        try{
          stream.acceptWaveform(rate,audio.subarray(left,right))
          model.decode(stream)
          const {text,event,tokens,timestamps}=model.getResult(stream)
          if((!event||event==='<|Speech|>')&&/[\p{L}\p{N}]/u.test(text)){
            segments.push({start:Math.round(left*1000/rate),end:Math.round(right*1000/rate),
              text:text.trim(),tokens,timestamps})
          }
        }finally{stream.free()}
      }
    }
  }finally{speech.free();vad.free();model.free()}
  return segments
}

self.onmessage=async({data}:MessageEvent<Float32Array>)=>{
  try{
    const {model,vad}=await load()
    self.postMessage({phase:'recognizing'})
    self.postMessage({result:recognize(data,vad,model)})
  }catch{
    self.postMessage({error:'识别组件加载或运行失败，请检查网络与内存，或直接导入中文 SRT。'})
  }
}
