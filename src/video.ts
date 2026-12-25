import {demoVideo,pages} from './runtime'
import {request,send,type Project} from './model'

export type Progress={phase:'reading'|'checking'|'encoding'|'ready'|'pending'|'canceling'; percent:number}

export function download(url:string,filename:string){
  const a=document.createElement('a')
  a.href=url
  a.download=filename
  document.body.append(a)
  a.click()
  a.remove()
}

export async function renderVideo(p:Project, bi:boolean, source:File|undefined, demo:boolean,
  signal:AbortSignal, update:(progress:Progress)=>void){
  const input=source || (demo && await (await fetch(demoVideo,{signal})).blob())
  if(!input)throw new Error('请先关联可播放的原片。')
  if(pages)return (await import('./web/encode')).encode(p,bi,input,signal,update)
  const prep=await request('video/jobs?bilingual='+bi,{...send(p),signal})
  const job:{id:string;name:string}=await prep.json()
  const path='video/jobs/'+job.id
  let finished=false,timeout=0
  async function check(){
    try{
      const status:Progress=await (await request(path,{signal})).json()
      if(!signal.aborted && !finished) update(status)
    }catch{ /* The main request reports job errors. */ }
    if(!signal.aborted && !finished) timeout=window.setTimeout(check,350)
  }
  try{
    timeout=window.setTimeout(check,200)
    const response=await request(path,{method:'PUT',headers:{'Content-Type':'video/mp4'},body:input,signal})
    const result:{ms:number;size:number}=await response.json()
    signal.throwIfAborted()
    download('/api/'+path+'/file',job.name)
    return result
  }catch(e){
    await request(path,{method:'DELETE',keepalive:true}).catch(()=>{})
    throw e
  }finally{
    finished=true
    window.clearTimeout(timeout)
  }
}
