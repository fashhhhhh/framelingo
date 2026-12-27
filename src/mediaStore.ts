import type { Project } from './model'

// Keep binary data out of subtitle saves and project list queries.
type Video = { mediaId:string; blob:Blob; modified:number }
function transaction<T>(mode:IDBTransactionMode,run:(store:IDBObjectStore,done:(value:T)=>void)=>void){
  return new Promise<T>((resolve,reject)=>{
    const db=indexedDB.open('framelingo-media',1)
    db.onupgradeneeded=()=>db.result.createObjectStore('videos')
    db.onerror=()=>reject(db.error)
    db.onsuccess=()=>{
      const connection=db.result
      try{
        const tx=connection.transaction('videos',mode)
        let result:T
        tx.oncomplete=()=>resolve(result)
        tx.onabort=()=>reject(tx.error)
        run(tx.objectStore('videos'),value=>{result=value})
      }catch(e){reject(e)}
      finally{connection.close()}
    }
  })
}

export async function restoreVideo(p:Project){
  if(!p.mediaId||!p.mediaName)return
  try{
    const entry=await transaction<Video|undefined>('readonly',(store,done)=>{
      const read=store.get(p.id)
      read.onsuccess=()=>done(read.result)
    })
    // A different tab or device can replace a video with one of the same name.
    if(entry?.mediaId===p.mediaId)
      return new File([entry.blob],p.mediaName,{type:entry.blob.type,lastModified:entry.modified})
  }catch{ /* Keep the subtitle editor and manual attachment available. */ }
}

export async function storeVideo(p:Project,file:File){
  // A File slice may still depend on its source path. Stream into an independent Blob.
  const blob=await new Response(file.stream(),{headers:{'Content-Type':file.type||'video/mp4'}}).blob()
  if(blob.size!==file.size)throw new Error('视频读取不完整')
  return transaction<void>('readwrite',store=>{
    store.put({mediaId:p.mediaId,blob,modified:file.lastModified},p.id)
  })
}

const positionKey=(id:string)=>'framelingo.position.'+id
export function playbackPosition(p:Project){
  try{
    const saved=JSON.parse(localStorage.getItem(positionKey(p.id))||'null')
    if(saved?.mediaId===p.mediaId && saved?.cue===p.cues[p.selected].id && Number.isFinite(saved.ms) && saved.ms>=0)
      return saved.ms as number
  }catch{ /* Fall back to the selected cue. */ }
  return p.cues[p.selected].start
}
export function rememberPosition(p:Project,ms:number){
  if(!p.mediaId)return
  try{
    localStorage.setItem(positionKey(p.id),JSON.stringify({mediaId:p.mediaId,cue:p.cues[p.selected].id,ms}))
  }catch{ /* The project still stores the selected cue. */ }
}

export async function copyVideo(id:string,copyId:string){
  await transaction<void>('readwrite',store=>{
    const read=store.get(id)
    read.onsuccess=()=>{if(read.result)store.put(read.result,copyId)}
  })
  try{
    const value=localStorage.getItem(positionKey(id))
    if(value)localStorage.setItem(positionKey(copyId),value)
  }catch{ /* The copy can still open at the selected cue. */ }
}
export function forgetVideo(id:string){
  try{localStorage.removeItem(positionKey(id))}catch{ /* Still remove the video. */ }
  return transaction<void>('readwrite',store=>store.delete(id))
}
