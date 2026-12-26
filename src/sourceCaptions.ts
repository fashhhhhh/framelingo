import {id,type Cue,type Project} from './model'

export type Speech={start:number;end:number;text:string;tokens?:string[];timestamps?:number[];offset?:number}
type Line={start:number;end:number;zh:string;rawZh:string}
const words=new Intl.Segmenter('zh',{granularity:'word'})
const decimal=/\p{N}/u
const latin=/[a-zA-Z0-9]/

// Keep symbols that change a value or name, e.g. 3.5%, 09:30, 1,200, A-12, C++.
export function cleanSource(raw:string){
  const chars=Array.from(raw)
  return chars.map((c,i)=>{
    if(!/\p{P}/u.test(c))return c
    const a=chars[i-1]||'',b=chars[i+1]||''
    if(/[.．,:：，/／]/.test(c)&&decimal.test(a)&&decimal.test(b))return c
    if(/[％%]/.test(c)&&decimal.test(a))return c
    if(/[-－]/.test(c)&&decimal.test(b))return c
    if(/['’._@/#-]/.test(c)&&latin.test(a)&&latin.test(b))return c
    if(/[·・]/.test(c)&&a&&b)return c
    return latin.test(a)&&latin.test(b)?' ':''
  }).join('').replace(/\s+/g,' ').trim()
}

// Use observed token times when available. Existing SRT and older projects only
// have line times, so interpolate inside each original line, never across gaps.
function offsets(s:Speech){
  const parts=s.tokens?.map(t=>t.replaceAll('▁',' ').replaceAll('@@',''))
  const times=s.timestamps
  const points=new Map<number,number>()
  if(!parts?.length||!times||times.length!==parts.length||parts.join('').trim()!==s.text||
    times.some((v,i)=>!Number.isFinite(v)||v<0||v<times[i-1]))return points
  let index=parts.join('').trimStart().length-parts.join('').length
  parts.forEach((part,i)=>{
    points.set(index,(s.offset??s.start)+Math.round(times[i]*1000))
    index+=part.length
  })
  return points
}

type Break={index:number;at:number;cost:number}
function candidates(s:Speech){
  const points=offsets(s),text=s.text
  const cuts:Break[]=[{index:0,at:s.start,cost:0}]
  let last=s.start
  for(const {index:i,segment} of words.segment(text)){
    if(!i||!/[\p{L}\p{N}]/u.test(segment))continue
    const left=text.slice(Math.max(0,i-14),i).trimEnd(),right=text.slice(i,i+12)
    if(!left||(/[a-z0-9]$/i.test(text[i-1])&&/^[a-z0-9]/i.test(right)))continue
    if(/[\d０-９][.,，．:：/-]$/.test(left)&&/^[\d０-９]/.test(right))continue
    if(/[\d０-９]$/.test(left)&&/^(年|月|日|点|分|秒|时|倍|次|人|元|万|亿|千|毫|公|米|克|吨|岁|度|个|台|章|条|名|件|号)/.test(right))continue
    const token=points.get(i)
    if(points.size&&token===undefined)continue
    const at=token===undefined?Math.round(s.start+(s.end-s.start)*i/text.length):token-90
    if(at<=last||at>=s.end)continue
    let gap=0
    if(token!==undefined){
      for(let j=i-1;j>=0;j--)if(points.has(j)){gap=token-points.get(j)!;break}
    }
    let cost=0
    if(/[。！？!?；;]$/.test(left))cost=-24
    else if(/[，,、：:]$/.test(left))cost=-10
    else{
      if(gap>=480)cost-=6
      else if(gap>=350)cost-=3
      if(/(?:可达|抵达|完成|结束|运营|发布|开通|出发|达到|即可|为止)$/.test(left))cost-=6
      if(/^(?:开往|前往|通往|途经|经过|从|经|沿着|但是|同时|随后|接下来|然后|因此|如果|因为|所以|为了|以及|并且|与|而且|不过|接着|最后)/.test(right))cost-=5
      if(/(?:的|得|了|和|与|及|把|被|再|从|到|至|在|向|为|将|第|很|最|更|正|才|就|也|让|不|又|或者|以及|通过|开往|国家)$/.test(left))cost+=12
      if(/^[的得了着过吗吧呢啊嘛们]/.test(right))cost+=12
      if(/^(?:国家|全国|世界|国际|中国|全市|全球)/.test(right))cost-=6
      if(/^(?:成为|形成|组成|串成|构成|带来|进入|实现|展现|注入)/.test(right))cost-=5
      if(/(?:诞生地|发源地|起源地|所在地|目的地|出发地)$/.test(left))cost-=3
      if(/(?:第[一二三四五六七八九十]|生态|社会|经济|历史|文化|旅游|交通|自然)$/.test(left))cost+=4
    }
    cuts.push({index:i,at,cost})
    last=at
  }
  cuts.push({index:text.length,at:s.end,cost:0})
  return cuts
}

// Choose breaks for the entire phrase together. A locally convenient cut must
// also leave a readable following line. Strong sentence endings take priority.
export function splitSpeech(s:Speech):Line[]{
  const cuts=candidates(s),last=cuts.length-1
  const score=cuts.map(()=>Infinity),prev=cuts.map(()=>-1)
  score[0]=0
  for(let j=1;j<=last;j++){
    const end=cuts[j]
    for(let i=j-1;i>=0;i--){
      const start=cuts[i],duration=end.at-start.at
      const n=end.index-start.index
      if(n>32&&i<j-1)break
      if(duration<600&&!(i===0&&j===last))continue
      const length=Math.max(0,n-16)**2*.85+Math.max(0,6-n)**2*1.5
      const time=Math.max(0,duration/1000-4.5)**2*3+Math.max(0,1-duration/1000)*12
      const total=score[i]+9+length+time+end.cost
      if(total<score[j]){score[j]=total;prev[j]=i}
      if(start.cost===-24&&Number.isFinite(score[i]))break
    }
  }
  const lines:Line[]=[]
  for(let j=last;j>0;){
    const i=Math.max(0,prev[j]),start=cuts[i],end=cuts[j]
    const rawZh=s.text.slice(start.index,end.index).trim()
    const zh=cleanSource(rawZh)
    if(zh)lines.push({start:start.at,end:end.at,zh,rawZh})
    j=i
  }
  return lines.reverse()
}

export function initialCues(phrases:Speech[],limit:number){
  const result:Cue[]=[]
  for(const phrase of phrases){
    const start=Math.max(result.at(-1)?.end??0,phrase.start)
    const end=Math.min(limit,phrase.end)
    if(!Number.isFinite(start+end)||start>=end)throw Error('识别时间码异常，请重试或导入中文 SRT。')
    for(const {zh,rawZh,start:a,end:b} of splitSpeech({...phrase,start,end,offset:phrase.offset??phrase.start})){
      const original={zh,start:a,end:b,...(rawZh!==zh?{rawZh}:{})}
      result.push({id:id(),zh,start:a,end:b,ja:'',locked:false,confirmed:false,changed:false,
        exception:'',source:'empty',version:1,original})
    }
  }
  if(!result.length)throw Error('没有识别到有效字幕，请换用清晰口播或导入 SRT。')
  return result
}

type Group={index:number;before:Cue[];after:Line[]}
function eligible(c:Cue){
  return !c.locked&&!c.confirmed&&!c.ja.trim()&&!c.draft&&!c.ai&&!c.exception&&
    (!c.original||c.original.zh===c.zh)&&!!cleanSource(c.zh)
}
function joins(a:Cue,b:Cue){
  if(a.end>b.start||b.start-a.end>300||/[。！？!?；;]$/.test(a.zh.trim()))return false
  return a.zh.length>=20||a.zh.length<=4||b.zh.length<=5||/[再和与从至向把在的第将]$/.test(a.zh.trim())
}

function regroup(rows:Cue[]){
  const start=rows[0].start,end=rows.at(-1)!.end
  let text=''
  const tokens:string[]=[],timestamps:number[]=[]
  for(const row of rows){
    const gap=/[a-z]$/i.test(text)&&/^[a-z]/i.test(row.zh)?' ':''
    const chars=Array.from(gap+row.zh.trim())
    text+=chars.join('')
    chars.forEach((token,i)=>{
      tokens.push(token)
      timestamps.push((row.start-start+90+(row.end-row.start)*i/chars.length)/1000)
    })
  }
  return splitSpeech({text,start,end,tokens,timestamps})
}

export function sourcePlan(p:Project){
  const groups:Group[]=[]
  let skipped=0
  for(let i=0;i<p.cues.length;){
    const index=i,cue=p.cues[i++]
    if(!eligible(cue)){skipped++;continue}
    while(i<p.cues.length&&i-index<5&&eligible(p.cues[i])&&joins(p.cues[i-1],p.cues[i]))i++
    const before=p.cues.slice(index,i)
    const after=regroup(before)
    if(after.length)groups.push({index,before,after})
    else skipped+=before.length
  }
  return {groups,skipped}
}

export function different({before,after}:Group){
  return before.length!==after.length||after.some((a,i)=>
    a.start!==before[i].start||a.end!==before[i].end||a.zh!==before[i].zh)
}

export function applySource(p:Project,groups:Group[]):Project{
  const cues:Cue[]=[]
  let from=0
  for(const group of groups){
    if(!different(group))continue
    const {index,before,after}=group
    cues.push(...p.cues.slice(from,index))
    from=index+before.length
    for(const [i,{start,end,zh}] of after.entries()){
      const old=before[i]
      if(old&&start===old.start&&end===old.end){
        cues.push(old.zh===zh?old:{...old,zh,version:old.version+1})
      }else{
        cues.push({id:id(),start,end,zh,ja:'',source:'empty',version:1,changed:false,
          locked:false,confirmed:false,exception:''})
      }
    }
  }
  cues.push(...p.cues.slice(from))
  const current=p.cues[p.selected]
  let selected=cues.findIndex(c=>c.id===current.id)
  if(selected<0){
    selected=0
    while(selected+1<cues.length&&cues[selected+1].start<=current.start)selected++
  }
  const initialSegments=p.initialSegments??(p.asr?p.cues.map(c=>({id:c.id,...(c.original??{start:c.start,end:c.end,zh:c.zh})})):undefined)
  return {...p,cues,selected,initialSegments}
}
