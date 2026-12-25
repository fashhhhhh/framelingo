// Ship the pinned inference runtime and verified weights on the same origin as the app.
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile, copyFile } from 'node:fs/promises'
const source='https://huggingface.co/onnx-community/whisper-tiny/resolve/ff4177021cc41f7db950912b73ea4fdf7d01d8e7/'
const files={
  'config.json':'46AEEA0A406AFBEB563FC8E59CA10609203DF4299AF6A83F73752FEF369EFD2D',
  'generation_config.json':'F5C67E5A4F7102F8CB4D058BC95DA276BBC19EEEC997267C3BB0F25EF68FACD1',
  'preprocessor_config.json':'A6A76D28C93EDB273669EB9E0B0636A2BDDBB1272C3261E47B7CA6DFDBAC1B8D',
  'tokenizer.json':'27FC476BFE7F17299480BE2273FC0608E4D5A99ABA2AB5DEC5374B4482D1A566',
  'tokenizer_config.json':'2A4C4281CF9F51AC6CCC406FDC711A087AFE6530F671FA7B80953EDC498275CE',
  'onnx/encoder_model_quantized.onnx':'2AF4A414CA47AA30F61246017E5FE82B0A8D229281D1255BA666A2A7F6B84D19',
  'onnx/decoder_model_merged_quantized.onnx':'25E807A962B6349356D0EA5D0DFE530B7E5BF0E2A484AECA0359D03143FADDD3'
}
const root='web-dist/speech/'
const cache='tmp/verified-assets/whisper-tiny/'
const dest=root+'whisper-tiny/'
await mkdir(cache+'onnx',{recursive:true})
await mkdir(dest+'onnx',{recursive:true})
for(const suffix of ['wasm','mjs']){
  const name='ort-wasm-simd-threaded.jsep.'+suffix
  await copyFile('node_modules/@huggingface/transformers/dist/'+name,root+name)
}
for(const [file,hash] of Object.entries(files)){
  const valid=data=>data&&createHash('sha256').update(data).digest('hex').toUpperCase()===hash
  let bytes=await readFile(cache+file).catch(()=>null)
  for(let attempt=0;attempt<3&&!valid(bytes);attempt++){
    const result=await fetch(source+file,{signal:AbortSignal.timeout(120000)}).catch(()=>null)
    if(result?.ok)bytes=Buffer.from(await result.arrayBuffer())
    if(!valid(bytes))await new Promise(resolve=>setTimeout(resolve,1500))
  }
  if(!valid(bytes))throw Error('Whisper file unavailable or incorrect: '+file)
  await writeFile(cache+file,bytes)
  await writeFile(dest+file,bytes)
}
