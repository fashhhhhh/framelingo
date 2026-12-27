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
  mediaId?: string; mediaName: string; duration: number | null; selected: number; cues: Cue[]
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
    if(path==='translation/agent/preview' && Array.isArray(data.detail) &&
      data.detail.some((item:{type?:string;loc?:string[]})=>item.type==='extra_forbidden' && item.loc?.[1]==='frames'))
      throw new Error('本机服务仍是旧版。保存项目后，请依次运行「停止译帧」和「启动译帧」以启用画面分析。')
    throw Object.assign(new Error(typeof data.detail === 'string' ? data.detail : '数据验证失败，请检查项目内容。'),{status:response.status})
  }
  return response
}
export const send = (value: Project, method = 'POST') => ({
  method, body: JSON.stringify(value), headers: { 'Content-Type': 'application/json' },
})
export const message = (error: unknown) => error instanceof Error ? error.message : '操作失败，请重试。'
