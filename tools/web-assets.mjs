// The upstream archive includes SenseVoiceSmall INT8, its tokens, Silero VAD and the matching WASM runtime.
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { createReadStream,createWriteStream } from 'node:fs'
import { mkdir,readFile,writeFile,copyFile,rename,rm } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'

const version='2.0.4'
const name='sherpa-onnx-wasm-'+version+'-vad-asr-sense-voice-int8-silero-vad'
const url='https://github.com/k2-fsa/sherpa-onnx/releases/download/v'+version+'/'+name+'.tar.bz2'
const digest='839728551f3f3abbe05fba8e8e47e17756648298c9ac5fb59cf0f1e740ebd37b'
const cache='tmp/verified-assets/sensevoice/'
const archive=cache+'sherpa-'+version+'.tar.bz2'
const dest='web-dist/speech/'+version+'/'
const main='sherpa-onnx-wasm-main-vad-asr'
await mkdir(cache,{recursive:true})
await mkdir(dest,{recursive:true})
async function verified(path){
  const hash=createHash('sha256')
  try{
    for await(const chunk of createReadStream(path))hash.update(chunk)
    return hash.digest('hex')===digest
  }catch{return false}
}
if(!await verified(archive)){
  const part=archive+'.partial'
  for(let attempt=1;attempt<=3;attempt++){
    try{
      const response=await fetch(url,{signal:AbortSignal.timeout(240000)})
      if(!response.ok)throw Error('HTTP '+response.status)
      await pipeline(response.body,createWriteStream(part))
      if(!await verified(part))throw Error('Invalid sherpa-onnx archive checksum')
      await rename(part,archive)
      break
    }catch(error){
      await rm(part,{force:true})
      if(attempt===3)throw error
    }
  }
}
const work='tmp/'+name+'/'
execFileSync('tar',['-xjf',archive,'-C','tmp'])
for(const suffix of ['.data','.wasm'])await copyFile(work+main+suffix,dest+main+suffix)

// Scope each classic wrapper separately (ASR and VAD both declare freeConfig).
// Pass Emscripten its Module argument without patching the upstream runtime.
const wrappers=await Promise.all(['online-stream','asr','vad'].map(async part=>
  '(()=>{\n'+await readFile(work+'sherpa-onnx-'+part+'.js','utf8')+'\n})();\n'))
const runtime=await readFile(work+main+'.js','utf8')
await writeFile(dest+'sherpa.js',wrappers.join('')+
  'export const {OfflineRecognizer,createVad}=globalThis.SherpaOnnx\n'+
  'export function initialize(Module){\n'+runtime+'\n}\n')
