import { missing, type Cue, type Project } from '../model'
import { equal, numeric, pairs, quantities } from './quantities'
export { numeric } from './quantities'
import { aiChecks, termMatches } from '../translation'
import { readability } from '../Review'

export function evidence(p:Project,i:number){
  const c=p.cues[i],{speed,notes}=readability(c)
  return {numberIssue:numeric(c).issue,matchedTermCount:termMatches(c.zh,p.preferences?.terms||[]).length,
    warnings:aiChecks(c,p.preferences).map(x=>x.title),
    changed:c.changed,charsPerSecond:+speed.toFixed(1),reading:notes}
}
export function checkCandidate(p:Project,i:number,ja:string,goal:string){
  const c=p.cues[i], copy:Cue={...c,ja,ai:{strategy:'agent',runId:c.id,model:'',prompt:'',stale:[]}}
  const errors:string[]=[],warning=readability(copy).notes
  const freeze=/(?:数字|数值|单位).{0,10}(?:别动|不动|别改|不改|不变|保留)|(?:保留|不改|别动|别改|不要改|不要动|保持).{0,8}(?:数字|数值|单位)/.test(goal)
  if(missing(copy) || !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(ja) ||
    /(?:https?:\/\/|\x60\x60\x60|<[^>]+>)/i.test(ja))errors.push('请返回有效日语字幕')
  if(c.ja && freeze && !equal(quantities(c.ja).map(q=>q.label),quantities(ja).map(q=>q.label)))errors.push('必须保留原日译的数字与单位')
  const issue=numeric(copy).issue
  if(issue){
    if((freeze || /半分钟/.test(c.zh)) && equal(pairs(ja),pairs(c.ja)))warning.push('原有数字差异仍需复核')
    else errors.push(issue)
  }
  for(const x of aiChecks(copy,p.preferences))errors.push(x.title)
  if(/不要|禁止|不得|不可以|切勿/.test(c.zh) && !/な[いくけ]|ずに|ません|ぬ|禁止|避け|だめ|ダメ|ようにしない/.test(ja))
    errors.push('请核对禁止或否定语义')
  if(/总量|一共|总共/.test(c.zh) && !/合計|全部で|計|合わせて|まで|全体|総量/.test(ja))errors.push('请保留总量含义')
  if(/常体/.test(goal) && /(?:ます|です|ました|でした)[。!！]?\s*$/.test(ja))errors.push('请改用常体')
  if(/敬体/.test(goal) && /(?:ます|です|ました|でした)[。!！]?\s*$/.test(c.ja) &&
    !/ます|です|ました|でした|ません|ください|ましょう/.test(ja))errors.push('请保留敬体')
  const terms=termMatches(c.zh,p.preferences?.terms||[])
  return {errors,check:errors.length?errors.join(' · '):['格式通过',issue?'':'数字与单位通过',
    terms.length?'术语通过':'',...warning].filter(Boolean).join(' · ')}
}
