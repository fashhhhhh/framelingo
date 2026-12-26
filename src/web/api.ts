import { projects } from './storage'
import { parse,render } from './srt'
import { translate } from './modelService'
import { preview } from './captions'

export async function webRequest(path:string,init?:RequestInit):Promise<Response>{
  const [route,query]=path.split('?')
  const params=new URLSearchParams(query)
  const bi=params.get('bilingual')==='true'
  const value=typeof init?.body==='string'?JSON.parse(init.body):null
  if(route==='trash'||route==='projects'||route.startsWith('projects/'))
    return projects(route,init?.method||'GET',value)
  if(route==='import')return Response.json(await parse(init!.body as Blob))
  if(route==='export')return render(value,bi)
  if(route==='asr/status')return Response.json({ready:true,model:'SenseVoiceSmall · INT8',device:'浏览器本地'})
  if(route.startsWith('translation/'))return Response.json(await translate(route,value,init?.signal))
  if(route==='video/preview')return preview(value,bi,Number(params.get('width')),Number(params.get('height')))
  throw new Error('当前浏览器无法执行此操作。')
}
