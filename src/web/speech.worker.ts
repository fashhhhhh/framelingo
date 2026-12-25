import { env,pipeline } from '@huggingface/transformers'

const root=new URL(import.meta.env.BASE_URL+'speech/',self.location.origin).href
env.allowRemoteModels=false
env.allowLocalModels=true
env.localModelPath=root
env.useBrowserCache=false
const wasm=env.backends.onnx.wasm!
wasm.wasmPaths=root
wasm.numThreads=1
self.onmessage=async(event:MessageEvent<Float32Array>)=>{
  try{
    const pipe=await pipeline('automatic-speech-recognition','whisper-tiny',{device:'wasm',dtype:'q8'})
    self.postMessage({phase:'recognizing'})
    const result=await pipe(event.data,{language:'chinese',task:'transcribe',return_timestamps:true,
      chunk_length_s:28,stride_length_s:4})
    self.postMessage({result})
  }catch{
    self.postMessage({error:'识别组件加载或运行失败，请检查网络与内存，或直接导入中文 SRT。'})
  }
}
