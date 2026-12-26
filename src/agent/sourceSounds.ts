import {pinyin} from 'pinyin-pro'
import type {Project} from '../model'

// Only surface spellings that actually occur in this project. Matching tones
// are evidence for review, never permission to replace the source.
export function soundChecks(project:Project){
  const index=new Map<string,Map<string,string>>()
  const segmenter=new Intl.Segmenter('zh',{granularity:'word'})
  function add(text:string,where:string){
    for(const [span] of text.matchAll(/[\u3400-\u9fff]{2,}/gu)){
      const syllables=pinyin(span,{type:'array',toneType:'num'})
      const boundaries=Array.from(segmenter.segment(span),s=>s.index)
      boundaries.push(span.length)
      for(let i=0;i<boundaries.length-1;i++){
        const left=boundaries[i]
        for(let j=i+1;j<boundaries.length&&boundaries[j]-left<=4;j++){
          const right=boundaries[j]
          if(right-left<2)continue
          const word=span.slice(left,right)
          if(/^[的了是在和有我你他]|[的了是在和有]$/.test(word))continue
          const sound=syllables.slice(left,right).join(' ')
          const spellings=index.get(sound)??new Map<string,string>()
          if(!spellings.has(word))spellings.set(word,where)
          index.set(sound,spellings)
        }
      }
    }
  }
  for(const term of project.preferences?.terms??[])add(term.zh,'术语表')
  project.cues.forEach((c,i)=>add(c.zh,'第 '+(i+1)+' 句'))
  const checks=new Map<string,{other:string;where:string}>()
  for(const spellings of index.values()){
    if(spellings.size!==2)continue
    const [[a,first],[b,second]]=[...spellings]
    if(first===second||Array.from(a).filter((c,i)=>c!==b[i]).length!==1)continue
    if(first!=='术语表')checks.set(a,{other:b,where:second})
    if(second!=='术语表')checks.set(b,{other:a,where:first})
  }
  return checks
}
