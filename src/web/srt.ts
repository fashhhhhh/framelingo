import { clock,id,missing,type Project,type Cue } from '../model'

export async function parse(file:Blob){
  let text:string
  try{text=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer()).replace(/\r\n?/g,'\n').trim()}
  catch{throw new Error('无法识别编码，请将字幕另存为 UTF-8。')}
  if(!text)throw new Error('字幕文件为空，请重新选择。')
  if(text.includes('\0'))throw new Error('请导入 UTF-8 纯文本字幕。')
  const cues:Cue[]=[],seen=new Set<string>()
  let duplicate=false
  for(const block of text.split(/\n(?:[ \t]*\n)+/)){
    const [num,timing,...lines]=block.split('\n')
    const label='第 '+(cues.length+1)+' 段'
    if(!/^\d+$/.test(num.trim()))throw new Error(label+'缺少数字序号。')
    const seq=num.trim().replace(/^0+(?=\d)/,'')
    if(seen.has(seq))duplicate=true
    seen.add(seq)
    const match=/^(\d{2}):([0-5]\d):([0-5]\d)[,.](\d{3})\s*-->\s*(\d{2}):([0-5]\d):([0-5]\d)[,.](\d{3})$/.exec(timing?.trim())
    if(!match)throw new Error(label+'时间码格式错误。')
    const time=(i:number)=>((+match[i]*60 + +match[i+1])*60 + +match[i+2])*1000 + +match[i+3]
    const start=time(1),end=time(5),zh=lines.join('\n')
    if(start>=end||start<cues[cues.length-1]?.start)throw new Error(label+'时间码倒序或时长无效。')
    if(!zh.trim()||zh.includes('-->'))throw new Error(label+'内容为空或含多余时间码，请检查空行。')
    cues.push({id:id(),zh,ja:'',start,end,confirmed:false,locked:false,changed:false,exception:'',source:'empty',version:1})
  }
  return {cues,duplicate}
}
export function render(p:Project,bi:boolean){
  const stamp=(ms:number)=>(ms<3600000?'00:':'')+clock(ms,true).replace('.',',')
  const content=p.cues.map((c,i)=>{
    if(missing(c)||/[\r\0]/.test(c.zh+c.ja))throw new Error('请修正第 '+(i+1)+' 句。')
    return [i+1,stamp(c.start)+' --> '+stamp(c.end),c.ja,...(bi?[c.zh]:[])].join('\n')+'\n\n'
  }).join('')
  return new Response(content,{headers:{'Content-Type':'application/x-subrip;charset=utf-8'}})
}
