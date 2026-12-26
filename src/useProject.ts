import { useCallback, useEffect, useRef, useState } from 'react'
import { id, message, request, send, type Project } from './model'
import { resume } from './translation'

export const practiceKey='framelingo.practice'
export const lastKey = 'framelingo.current'
export async function fetchProject(key:string):Promise<Project> {
  const project:Project=await (await request('projects/'+encodeURIComponent(key))).json()
  if(project.asr){
    // Older recordings may still have a traditional Chinese baseline.
    const converter=await import('./simplify').catch(()=>null)
    if(converter)project.cues=converter.transcript(project.cues)
  }
  return resume(project)
}

// Only one disk write in flight. Edits made meanwhile are coalesced into the next snapshot.
export function useProject(initial: Project) {
  const [project, show] = useState(initial)
  const current = useRef(initial)
  const dirty = useRef(initial.revision === 0)
  const version = useRef(initial.revision)
  const inflight = useRef<Promise<boolean> | null>(null)
  const [status, setStatus] = useState<'dirty'|'saving'|'saved'|'error'>(dirty.current ? 'dirty' : 'saved')
  const [error, setError] = useState('')
  const timer = useRef(0)
  const save=useCallback(():Promise<boolean>=>{
    window.clearTimeout(timer.current)
    if (inflight.current) return inflight.current
    if (!dirty.current) return Promise.resolve(true)
    setStatus('saving')
    inflight.current = (async () => {
      try {
        while (dirty.current) {
          const snapshot = current.current
          const result = await request('projects/' + snapshot.id, send({...snapshot, revision: version.current}, 'PUT'))
          version.current = (await result.json()).revision
          localStorage.setItem(lastKey, snapshot.id)
          dirty.current = snapshot !== current.current
        }
        setError('')
        setStatus('saved')
        return true
      } catch (e) {
        setError(message(e))
        setStatus('error')
        return false
      } finally {
        inflight.current = null
      }
    })()
    return inflight.current
  },[])
  const update=useCallback((next:Project)=>{
    current.current = next
    show(next)
    dirty.current = true
    if (!inflight.current) setStatus('dirty')
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(save, 360)
  },[save])
  async function open(next: Project, copy = false) {
    if (!copy && !await save()) return false
    if (copy) {
      if (inflight.current) await inflight.current
      const key=id()
      next = { ...current.current, id:key, name: (current.current.name.slice(0,150) + ' 副本'), revision: 0,
        agentTasks:current.current.agentTasks?.map(t=>({...t,projectId:key})) }
    }
    version.current = next.revision
    current.current = next
    show(next)
    dirty.current = next.revision === 0
    if (!dirty.current) localStorage.setItem(lastKey, next.id)
    setStatus(dirty.current ? 'dirty' : 'saved')
    setError('')
    void save()
    return true
  }
  useEffect(() => {
    if(initial.revision) localStorage.setItem(lastKey,initial.id)
    void save()
    const hide = () => { if (document.hidden) void save() }
    const warn = (e: BeforeUnloadEvent) => {
      if (dirty.current) { void save(); e.preventDefault(); e.returnValue = true }
    }
    document.addEventListener('visibilitychange', hide)
    window.addEventListener('beforeunload', warn)
    return () => {
      window.clearTimeout(timer.current)
      document.removeEventListener('visibilitychange', hide)
      window.removeEventListener('beforeunload', warn)
    }
  }, [])
  function renamed(name:string,revision:number){
    version.current=revision
    current.current={...current.current,name,revision}
    show(current.current)
  }
  return { project, current, status, error, update, save, open, version, renamed }
}
