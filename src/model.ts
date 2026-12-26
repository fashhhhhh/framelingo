import { numbers, numeric } from './agent/quantities'
export { numbers } from './agent/quantities'
import { pages } from './runtime'
import type { AgentTask } from './agent/records'
import { aiChecks, markContextChanged, type Attribution, type Attempt, type Preferences } from './translation'

export type Cue = {
  id: string; start: number; end: number; zh: string; ja: string
  confirmed: boolean; locked: boolean; changed: boolean; exception: string
  source: 'manual' | 'sample' | 'empty' | 'ai' | 'rule'; version: number; ai?: Attribution
  original?: {zh:string; rawZh?:string; start:number; end:number}
  draft?: {ja:string; model:string; runId:string}
  reviewReason?: string
}
export type Recognition = {
  at:string; engine:string
  model:string; device:string; audioMs:number; extractMs:number; loadMs:number; recognitionMs:number; totalMs:number
}
export type CaptionStyle = {
  size:number; color:string; position:'top'|'middle'|'bottom'; outline:number; background:boolean
}
export const defaultStyle:CaptionStyle={size:100,color:'#ffffff',position:'bottom',outline:1,background:true}

export type Project = {
  captionStyle?: CaptionStyle
  schemaVersion: 1; id: string; revision: number; name: string; sample: boolean
  mediaName: string; duration: number | null; selected: number; cues: Cue[]
  preferences?: Preferences; attempts?: Attempt[]
  agentTasks?: AgentTask[]
  asr?: Recognition
  initialSegments?: {id:string;start:number;end:number;zh:string}[]
  lastExport?: {video:boolean;bilingual:boolean}
}
export type Summary = Pick<Project, 'id' | 'name' | 'sample' | 'revision'> &
  { count: number; confirmed: number; translated: number; duration: number; video: boolean; updated: number; error?: boolean }

export const id = () => crypto.randomUUID()
export const pad = (n: number) => String(n).padStart(2, '0')
export function clock(ms: number, precise = false) {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(seconds / 3600)
  return (h ? pad(h) + ':' : '') + pad(Math.floor(seconds / 60) % 60) + ':' + pad(seconds % 60)
    + (precise ? '.' + String(Math.floor(ms % 1000)).padStart(3, '0') : '')
}
export function readTime(input: string) {
  const match = /^(?:(\d{1,2}):)?([0-5]?\d):([0-5]?\d)(?:[,.](\d{1,3}))?$/.exec(input.trim())
  if (!match) return NaN
  return (Number(match[1] || 0) * 3600 + +match[2] * 60 + +match[3]) * 1000
    + Number((match[4] || '').padEnd(3, '0'))
}

export function create(name: string, cues: Cue[]): Project {
  return { id: id(), revision: 0, schemaVersion: 1, name, sample: false, mediaName: '',
    duration: null, selected: 0, cues }
}
export function sample(): Project {
  const script: [number, string, string][] = [
    [0, '今天和大家分享一个简单的手冲方法。', '今日は、手軽なハンドドリップの方法をご紹介します。'],
    [3, '先准备 15 克咖啡豆。', 'まず、コーヒー豆を15g用意します。'],
    [6, '把豆子磨到中细研磨的程度。', '豆は中細挽きにします。'],
    [10, '用热水打湿滤纸，再倒入咖啡粉。', 'お湯でフィルターをぬらし、粉を入れます。'],
    [14, '接下来，把咖啡粉表面轻轻铺平。', '次に、コーヒーの粉の表面を軽くならします。'],
    [18, '先倒入 30 克水，焖蒸 30 秒。', 'まずお湯を30g注ぎ、20秒蒸らします。'],
    [22, '等咖啡粉慢慢膨胀起来。', '粉がゆっくり膨らむのを待ちます。'],
    [26, '然后从中心开始，慢慢画圈注水。', '中心から円を描くように、ゆっくりお湯を注ぎます。'],
    [30, '注意不要直接冲在滤纸上。', 'ペーパーに直接お湯がかからないようにします。'],
    [34, '水流尽量保持稳定。', 'お湯の勢いを一定に保ちましょう。'],
    [38, '注水到 120 克左右，稍微停一下。', '約120gまで注いだら、少し待ちます。'],
    [42, '水位下降后，开始第二次注水。', '水位が下がったら、もう一度お湯を注ぎます。'],
    [46, '这次加到总量 225 克。', '今度は合計250gになるまで注ぎます。'],
    [50, '等水基本滴完，就可以取下滤杯。', 'お湯がほぼ落ちたら、ドリッパーを外します。'],
    [54, '轻轻摇晃分享壶，让浓度均匀。', 'サーバーを軽く揺らして、濃さを均一にします。'],
    [58, '倒进喜欢的杯子里。', 'お気に入りのカップに注ぎましょう。'],
    [62, '放凉一点，甜味会更明显。', '少し冷めると、甘みが際立ちます。'],
    [67, '试试看，找到你喜欢的味道。', 'ぜひ試して、好みの味を見つけてください。'],
  ]
  const cues = script.map(([time, zh, ja], i): Cue => ({
    id: id(), start: time * 1000, end: (script[i + 1]?.[0] ?? 72) * 1000,
    zh, ja, confirmed: i < 5, locked: i < 5, changed: false, exception: '', source: 'sample', version: 1,
  }))
  return { ...create('手冲咖啡入门', cues), sample: true, selected: 5, duration: 72000,
    preferences:{tone:'polite',terms:[{zh:'焖蒸',ja:'蒸らし',variants:['蒸らします']}]}}
}

// Start times are sorted, end times can overlap. Skip every prefix that has ended.
export function cueLookup(cues:Cue[]) {
  let end=0
  const ends=cues.map(c=>end=Math.max(end,c.end))
  return (time:number)=>{
    let lo=0,hi=ends.length
    while(lo<hi){
      const mid=Math.floor((lo+hi)/2)
      if(ends[mid]<=time)lo=mid+1
      else hi=mid
    }
    let active=-1
    for(let i=lo;i<cues.length && cues[i].start<=time;i++){
      if(time<cues[i].end && (active<0 || cues[i].start>cues[active].start))active=i
    }
    return active
  }
}
export const missing = (c: Cue) => [c.zh, c.ja].some(t => t.split('\n').some(l => !l.trim()) || t.includes('-->'))
export type Issue = { title: string; text: string }
export function checks(p: Project) {
  let furthest = 0
  return p.cues.map((c, i) => {
    const issues: Issue[] = []
    const a = numbers(c.zh), b = numbers(c.ja)
    if (c.ja.trim() && c.zh.trim() && [...a].sort().join('|') !== [...b].sort().join('|')) {
      issues.push({title: '数字不一致', text: '中文为 ' + (a.join('、') || '无数字') + '，日语为 ' + (b.join('、') || '无数字') + '。请核对数量和单位。'})
    } else if (a.length && b.length && c.zh.trim()) {
      const { issue } = numeric(c)
      if(issue)issues.push({title:'数值与单位不一致',text:issue+'。请复核单位对应关系或换算。'})
    }
    if (c.changed) issues.push({title: '原文已修改', text: '已保留现有译文，请核对是否仍符合原意。'})
    const overlap = i > 0 && p.cues[furthest].end > c.start
    if (c.end > p.cues[furthest].end) furthest = i
    if (overlap || c.end > p.cues[i + 1]?.start) issues.push({title:'时间重叠', text:'显示时间与其他字幕重叠，请查看回放或修改时间。'})
    if (p.duration && c.end > p.duration) issues.push({title:'超出视频时长', text:'这句的结束时间晚于原片结尾。'})
    return issues.concat(aiChecks(c,p.preferences))
  })
}

export function edit(p: Project, n: number, patch: Partial<Cue>) {
  const cues = [...p.cues]
  const old = cues[n], c = { ...old, ...patch }
  if (old.locked !== c.locked || old.confirmed !== c.confirmed) c.version++
  if (['zh', 'ja', 'start', 'end'].some(k => k in patch)) {
    c.confirmed = false
    c.exception = ''
    c.version++
    if (patch.zh !== undefined && c.ja.trim()) c.changed = true
    if (patch.ja !== undefined) {
      c.locked = Boolean(c.ja.trim())
      c.source = c.locked ? 'manual' : 'empty'
      if(!old.draft && old.ai && old.ja)c.draft={ja:old.ja,model:old.ai.model,runId:old.ai.runId}
      if(c.draft?.ja===c.ja)c.reviewReason=undefined
      c.ai = undefined
      c.changed = false
    }
  }
  cues[n] = c
  const next = { ...p, cues }
  if (patch.zh !== undefined && patch.zh !== old.zh) markContextChanged(cues,n)
  if (patch.start !== undefined || patch.end !== undefined || patch.zh !== undefined) {
    const before = checks(p), after = checks(next)
    for (let i = 0; i < cues.length; i++) {
      if (i !== n && JSON.stringify(before[i]) !== JSON.stringify(after[i]))
        cues[i] = {...cues[i], confirmed: false, exception: ''}
    }
  }
  return next
}

export async function request(path: string, init?: RequestInit) {
  if(pages)return (await import('./web/api')).webRequest(path,init)
  const response = await fetch('/api/' + path, init).catch(() => {throw new Error('本机服务连接失败，请重新启动工作台。')})
  if (!response.ok) {
    const data = await response.json().catch(() => ({}))
    throw Object.assign(new Error(typeof data.detail === 'string' ? data.detail : '数据验证失败，请检查项目内容。'),{status:response.status})
  }
  return response
}
export const send = (value: Project, method = 'POST') => ({
  method, body: JSON.stringify(value), headers: { 'Content-Type': 'application/json' },
})
export const message = (error: unknown) => error instanceof Error ? error.message : '操作失败，请重试。'
