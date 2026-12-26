import { Converter } from 'opencc-js/t2cn'
import { id, type Project, type Cue } from './model'
import { markContextChanged } from './translation'

const simplify=Converter({from:'t',to:'cn'})

// Normalize the recognition baseline once. Preserve the raw text and any edits.
export function transcript(cues:Cue[]){
  return cues.map(c=>{
    const original=c.original
    if(!original)return c
    const zh=simplify(original.zh)
    if(zh===original.zh)return c
    return {...c,zh:c.zh===original.zh?zh:c.zh,original:{...original,rawZh:original.rawZh??original.zh,zh}}
  })
}

export function simplifiedCopy(p:Project){
  const cues=p.cues.slice()
  const changed:number[]=[]
  cues.forEach((c,i)=>{
    const zh=simplify(c.zh)
    if(zh===c.zh)return
    changed.push(i)
    cues[i]={...c,zh,version:c.version+1,confirmed:false,exception:'',changed:!!c.ja.trim()}
  })
  for(const i of changed)markContextChanged(cues,i)
  const key=id()
  return {changed,project:{...p,cues,id:key,name:p.name.slice(0,150)+' · 简体',revision:0,
    lastExport:undefined,agentTasks:p.agentTasks?.map(t=>({...t,projectId:key}))}}
}
