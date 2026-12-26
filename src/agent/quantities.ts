import type { Cue } from '../model'

export const numbers = (s: string) => (s.normalize('NFKC').match(/\d+(?:\.\d+)?/g) ?? [])
  .map(n => n.replace(/^0+(?=\d)/, '').replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, ''))

const units:Record<string,string>={
  克:'g',グラム:'g',g:'g',公斤:'kg',千克:'kg',キログラム:'kg',kg:'kg',毫克:'mg',mg:'mg',
  秒:'秒',秒钟:'秒',分钟:'分',分間:'分',分:'分',小时:'时',時間:'时',毫升:'ml',ml:'ml',升:'l',l:'l',
  厘米:'cm',cm:'cm',米:'m',m:'m',毫米:'mm',mm:'mm','%':'%',度:'度','°C':'度',
}
const quantity=/([0-9０-９]+(?:[.．][0-9０-９]+)?)\s*(公斤|千克|毫克|克|キログラム|グラム|秒钟|秒|分钟|分間|分|小时|時間|毫升|升|厘米|毫米|米|度|°C|kg|mg|ml|mm|cm|g|l|m|[%％])?/gi
export function quantities(text:string){
  return Array.from(text.matchAll(quantity),match=>{
    const suffix=(match[2]||'').normalize('NFKC')
    const unit=units[suffix]||units[suffix.toLowerCase()]||suffix
    return {value:numbers(match[1])[0],unit,index:match.index!,length:match[1].length,label:match[0].trim()}
  })
}
export const equal=(x:string[],y:string[])=>JSON.stringify(x)===JSON.stringify(y)
const unitPairs=(items:ReturnType<typeof quantities>)=>items.map(q=>q.value+'|'+q.unit)
export const pairs=(text:string)=>unitPairs(quantities(text))
export function numeric(c:Pick<Cue,'zh'|'ja'>){
  if(!c.ja.trim())return {issue:''}
  const left=quantities(c.zh),right=quantities(c.ja)
  if(equal(unitPairs(left).sort(),unitPairs(right).sort()))return {issue:''}
  const show=(list:typeof left)=>list.map(q=>q.label).join('、')||'无阿拉伯数字'
  const issue='中文 '+show(left)+' · 日译 '+show(right)
  // Never infer a conversion, sign, precision or correspondence between repeated units.
  if(!left.length || left.length!==right.length || new Set(left.map(q=>q.unit)).size!==left.length ||
    left.some((q,i)=>!q.unit || q.unit!==right[i].unit) ||
    /[+\-−~,，～约半多余至万億千百十]|[.．]/.test((c.zh+c.ja).replace(/[，,](?!\d)/g,'')))return {issue}
  let ja=c.ja
  for(let i=right.length-1;i>=0;i--){
    const q=right[i]
    if(q.value!==left[i].value)ja=ja.slice(0,q.index)+left[i].value+ja.slice(q.index+q.length)
  }
  return {issue,ja}
}
