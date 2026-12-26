import { useState } from 'react'
import { Plus, RotateCcw } from 'lucide-react'
import { Modal } from './Modal'
import { type Project, message, sample } from './model'
import { fetchProject } from './useProject'
import { ProjectList, useCatalog } from './ProjectList'

type Props = {
  close:()=>void; add:()=>void; current:string; revision:number
  open:(p:Project,media?:File)=>Promise<boolean>
  renamed:(name:string,revision:number)=>void; leave:()=>void
}

export function Projects({close,open,add,current,revision,renamed,leave}:Props) {
  const catalog=useCatalog()
  const [loading,setLoading]=useState(false)
  async function select(key:string){
    if(key===current&&catalog.projects?.find(p=>p.id===key)?.revision===revision){close();return}
    setLoading(true)
    try{await open(await fetchProject(key))}
    catch(e){catalog.setError(message(e))}
    finally{setLoading(false)}
  }
  return <Modal title="本机项目" close={close}>
    <div className="actions"><button className="primary" disabled={loading} onClick={add}><Plus/>导入视频 / 字幕</button>
      <button className="outline" disabled={loading} onClick={()=>open(sample())}><RotateCcw/>新建内置项目副本</button></div>
    <ProjectList catalog={catalog} select={select} loading={loading} editor={{id:current,revision,renamed,leave}}/>
  </Modal>
}
