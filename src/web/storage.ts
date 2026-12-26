import { id, type Project, type Summary } from '../model'

type Stored={project:Project;trash:boolean;updated:number}
let database:Promise<IDBDatabase>|undefined
function open(){
  return database??=new Promise<IDBDatabase>((resolve,reject)=>{
    const req=indexedDB.open('framelingo-v1',1)
    req.onupgradeneeded=()=>req.result.createObjectStore('projects')
    req.onsuccess=()=>resolve(req.result)
    req.onerror=()=>reject(new Error('浏览器存储不可用，请允许此网站保存数据。'))
  })
}
function summarize({project:p,updated}:Stored):Summary{
  return {id:p.id,revision:p.revision,name:p.name,sample:p.sample,count:p.cues.length,
    confirmed:p.cues.filter(c=>c.confirmed).length,translated:p.cues.filter(c=>c.ja.trim()).length,
    duration:p.duration||p.cues.reduce((max,c)=>Math.max(max,c.end),0),video:!!(p.mediaName||p.sample),updated}
}

// The revision check and the write must share one IDB transaction across all open tabs.
export async function projects(path:string,method:string,data:any){
  const db=await open()
  const [folder,key,action]=path.split('/')
  return new Promise<Response>((resolve,reject)=>{
    const tx=db.transaction('projects',method==='GET'?'readonly':'readwrite')
    const store=tx.objectStore('projects')
    let result:unknown
    tx.oncomplete=()=>resolve(Response.json(result))
    tx.onabort=()=>reject(new Error('保存失败，请检查浏览器的存储权限和剩余空间。'))
    const read=key?store.get(key):store.getAll()
    read.onsuccess=()=>{
      try{
        if(!key){
          const list:Stored[]=read.result
          result=list.filter(x=>x.trash===(folder==='trash')).map(summarize).sort((a,b)=>b.updated-a.updated)
          return
        }
        const old:Stored|undefined=read.result
        const p=old?.project
        const updated=Date.now()/1000
        if(method==='PUT'){
          const next:Project=data
          if(old?.trash || next.id!==key || next.revision!==(p?.revision??0))
            throw new Error('另一窗口已修改或移除项目，请另存副本。')
          next.revision++
          store.put({project:next,updated,trash:false},key)
          result={revision:next.revision}
          return
        }
        if(!p || !old)throw new Error('当前浏览器未找到这个项目。')
        if(!action){
          if(old.trash)throw new Error('项目已移入回收站，可在项目首页恢复。')
          result=p
          return
        }
        const op=data.action
        if(data.revision!==p.revision || old.trash!==['restore','purge'].includes(op))
          throw new Error('项目状态已变化，请刷新列表并重新确认。')
        if(op==='purge')store.delete(key)
        else{
          if(op==='copy'||op==='rename'){
            p.name=data.name.trim()
            if(!p.name||p.name.length>160)throw new Error('请输入项目名称。')
            if(op==='copy'){p.id=id();p.revision=0;p.attempts=[];delete p.agentTasks}
          }
          p.revision++
          store.put({project:p,updated,trash:op==='trash'},p.id)
        }
        result={id:p.id,revision:p.revision}
      }catch(e){reject(e);tx.abort()}
    }
  })
}
