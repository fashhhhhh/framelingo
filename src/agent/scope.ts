import { checks, readTime, type Project } from '../model'
import { readability } from '../Review'
import { numeric } from './quality'
import { matches, type AgentTask } from './records'

export type Selection={from:number;to:number}
export type Scope={kind:AgentTask['kind'];indices:number[];question?:string;numericFix?:boolean;label?:string}
const ask=(question:string):Scope=>({kind:'clarify',question,indices:[]})
const count=(s:string)=>{
  if(/^\d+$/.test(s))return Number(s)
  const digits='零一二三四五六七八九'
  const parts=s.replace(/两/g,'二').split('十')
  if(parts.length===1)return digits.indexOf(parts[0])
  return parts.length===2?(parts[0]?digits.indexOf(parts[0]):1)*10+(parts[1]?digits.indexOf(parts[1]):0):NaN
}
const number='([零一二三四五六七八九十两\\d]+)'
const range=new RegExp('第?'+number+'句?(?:到|至|~|—|–|-)第?'+number+'句')
const ordinal=new RegExp('第'+number+'(?:处|条结果|个结果|项|个|条)')
const single=new RegExp('第?'+number+'句','g')
const quotes=/[「“『"‘']([^「“『"‘'」”』’]+)[」”』"’']/g

// Intent and target selection run locally. The model never supplies either.
export function resolve(p:Project,input:string,previous?:AgentTask,selection?:Selection):Scope {
  const text=input.normalize('NFKC').trim()
  const words=Array.from(text.matchAll(quotes),m=>m[1])
  const s=text.replace(quotes,'□').replace(/\s/g,'')
  const intent=s.replace(/(?:不改|别改|不要改|不要动|保留)(?:数字|数值|单位)(?:和单位)?/g,'')
  const deny=/(?:不要|不许|禁止|无需|不准|先不|先别|别|不需要|不用|暂不|不做|不进行|不直接|不自动).{0,6}(改|写|修|替换|采用|动译|动原|执行|润色|精简|撤销)|只(?:查|看|找|读|给|建议|分析|定位|标|做检查)|仅(?:查|看|找|建议|供)|先.{0,4}(看|建议|预览)|[?？]|能否|是否|怎么改|该不该|可不可以|^(?:请|帮我|请帮我)?(?:搜索|搜一下|找出|查找|定位|回放|检查|看看|列出|哪些)|(?:给|提供).{0,6}建议|不落盘|不写入/.test(intent)
  if(!deny && /^(?:请|帮我|请帮我)?(?:撤销|回退|撤回|还原|恢复)(?:助手|刚才|上次|最近|上一步|上一轮|这次|本次|刚刚|上一批|本批|最后一次|上一条|的|对|修改|操作|改写|改动|译文|更改|一下|。|!)*$/.test(s))
    return selection?ask('撤销按任务执行。请先取消限制选区，或在记录中撤销指定批次。'):{kind:'undo',indices:[]}
  if(/撤销|回退|撤回|还原/.test(s))return ask('可说“撤销刚才的修改”，或在记录中撤销指定批次。')
  if(/(?:改|剪|删除|重写|调整|移动).{0,4}(时间码|时间轴|原文|中文|视频)|导出|发布|上传|执行命令|删除|解锁|锁定所有/.test(s))
    return ask('我只能查找、回放和改写日译。原文、时间码和导出请使用工作台。')
  const write=!deny && /改对|改正|纠正|校正|修正|修复|改为|改成|改得|改[好下]|改写|修改|重写|重译|优化|精简|缩短|润色|简化|换成|调整为|口语化|压缩|改一下|改一改|改自然|改完|改口语/.test(intent)
  const semantic=/语义|漏译|否定|歧义|误译|指代|语境|是否自然|翻译质量|模型检查|改写建议/.test(s)
  const play=/播放|回放|回听|重播|定位|跳到/.test(s)
  const digits=/数字|数值|数量|单位/.test(s)
  const speed=/读速|阅读速度|太长|过长|太快|阅读提示/.test(s)
  const term=/术语/.test(s)
  const findings=/疑点|问题|质检|错误|对不上|不一致/.test(s)
  const kind=write?'rewrite':semantic?'review':play?'play':'search'
  let indices=p.cues.map((_,i)=>i)
  const filters:string[]=[]
  const filter=(label:string,accept:(i:number)=>boolean)=>{
    indices=indices.filter(accept)
    filters.push(label)
  }
  const reference=s.match(ordinal)
  if(reference || /上[轮次回]|上一轮|刚才|刚刚|这些|那些|它们|上述|这几|那几|前面找到|搜索结果|查找结果/.test(s)){
    if(!previous?.rows.length || previous.projectId!==p.id)return ask('当前项目没有可引用的结果，请重新指定句号或时间范围。')
    const rows=reference?[previous.rows[count(reference[1])-1]]:previous.rows
    if(rows.some(r=>!r || !matches(p,r)))return ask('上轮结果已失效或序号不存在，请重新查找。')
    const ids=new Set(rows.map(r=>r.cueId))
    filter('上轮结果',i=>ids.has(p.cues[i].id))
  }
  const times=s.match(/(?:\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?/g)
  if(times || /\d:/.test(s)){
    if(!times || times.length>2 || times.some(t=>!Number.isFinite(readTime(t))) ||
      (times.length===1 && /到|至|~|[-—]/.test(s.replace(/跳到|找到/g,''))))return ask('请用 00:18 到 00:40 这样的起止时间。')
    const start=readTime(times[0]),end=times[1]?readTime(times[1]):start+1
    if(start>=end)return ask('结束时间需晚于开始时间。')
    filter('时间相交',i=>p.cues[i].start<end && p.cues[i].end>start)
  }
  const bounds=s.match(range)
  const listed=Array.from(s.matchAll(single))
  if(bounds){
    const a=count(bounds[1]),b=count(bounds[2])
    if(!a||!b||a>b||b>p.cues.length || s.replace(range,'').match(single))return ask('请指定一段有效的连续句号。')
    filter('第 '+a+'–'+b+' 句',i=>i+1>=a&&i+1<=b)
  }else if(listed.length){
    const ns=listed.map(m=>count(m[1]))
    if(ns.some(n=>!n||n<1||n>p.cues.length) || /[到至~\-、]\D*第?\d+句/.test(s) && ns.length===1)return ask('句号不明确，请用“第 2 至 6 句”或“第 6 句”。')
    filter('指定句号',i=>ns.includes(i+1))
  }
  if(/当前句|本句|这句|这一句/.test(s) || (!selection && /当前|选中|选区/.test(s)))
    filter('当前句',i=>i===p.selected)
  const keyword=s.match(/(?:包含|含有|带有|提到|关键词(?:是|为|:)?)(.+?)(?:的(?:句子|字幕|台词|地方)|[。,.]|$)/)?.[1]
  const key=words[0] || keyword || s.match(/(?:搜索|查找|找出|搜一下)(.+?)(?:的(?:句子|字幕|台词|地方)|[。,.]|$)/)?.[1]
  if(words.length>1 || /(?:除.+外|除了|排除|跳过第|不要动第|以外|之外|前[一二三四五六七八九十\d]+句|后[一二三四五六七八九十\d]+句)/.test(s))
    return ask('范围可能有歧义，请只指定要处理的句号、时间段或一个关键词。')
  if(key && (words.length || keyword || !digits&&!term&&!findings&&!speed&&!semantic&&!filters.length)){
    if(words.length && !/包含|含有|提到|关键词|搜索|查找|带有|找|关于|有□|含□|出现|搜|□的句/.test(s))
      return ask('按关键词定位时，请写“包含‘咖啡’的句子”，也可以指定句号。')
    filter('关键词匹配',i=>[p.cues[i].zh,p.cues[i].ja].some(t=>t.normalize('NFKC').includes(key)))
  }
  if(selection)filter('第 '+(selection.from+1)+'–'+(selection.to+1)+' 句',i=>i>=selection.from && i<=selection.to)
  const explicitAll=/全片|全部字幕|所有字幕|全部句子|所有句子/.test(s)
  if(!filters.length && !explicitAll && (write || semantic || play))return ask('需要处理哪些字幕？请指定当前句、第几句、时间段或关键词。')
  if(write && digits && /数字(?:不一致|对不上|有误|错误)|数值(?:错误|不符)/.test(s))
    filter('数字和单位',i=>!!numeric(p.cues[i]).issue)
  if(!write && !semantic && !play){
    if(digits)filter('数字和单位',i=>!!numeric(p.cues[i]).issue)
    else if(speed)filter('阅读提示',i=>!!readability(p.cues[i]).notes.length)
    else if(findings || term){
      const issues=checks(p)
      filter(term?'术语疑点':'全部疑点',i=>issues[i].some(x=>!term||x.title.includes('术语'))||(!term&&!!numeric(p.cues[i]).issue))
    }
    if(!filters.length && !explicitAll)return ask('请说明想查找或改写的范围，例如“找出数字对不上的字幕”。')
  }
  const numericFix=write && /改对|纠正|修正|改正|校正|修复/.test(s) &&
    !/口语|常体|精简|自然|语义|否定|术语|误译|润色|改写|数字.{0,6}(不动|别动|不变)/.test(s)
  return {kind,indices,label:filters.join(' · ')||'全片',numericFix}
}
