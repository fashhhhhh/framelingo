import { Converter } from 'opencc-js/t2cn'
import { id, type Project, type Cue } from './model'
import { markContextChanged } from './translation'

const simplify=Converter({from:'t',to:'cn'})

// Keep the raw ASR transcript in original for comparison and audit.
export const simplified=(cues:Cue[])=>cues.map(c=>{
  const zh=simplify(c.zh)
  return zh===c.zh?c:{...c,zh}
})

export function simplifiedCopy(p:Project){
  const cues=simplified(p.cues)
  const changed:number[]=[]
  cues.forEach((c,i)=>{
    if(c===p.cues[i])return
    changed.push(i)
    cues[i]={...c,version:c.version+1,confirmed:false,exception:'',changed:!!c.ja.trim()}
  })
  for(const i of changed)markContextChanged(cues,i)
  const key=id()
  return {changed,project:{...p,cues,id:key,name:p.name.slice(0,150)+' · 简体',revision:0,
    lastExport:undefined,agentTasks:p.agentTasks?.map(t=>({...t,projectId:key}))}}
}
