import { useEffect, useRef, useState } from 'react'
import { ArrowUpDown, Check, Clapperboard, Copy, Ellipsis, FileText, FolderOpen, ListFilter, Pencil, RotateCcw, Search, Trash2, X } from 'lucide-react'
import { asset } from './runtime'
import { clock, message, request, type Summary } from './model'
import { copyVideo, forgetVideo } from './mediaStore'
import { lastProject, rememberProject } from './useProject'
import { Modal } from './Modal'

export function useCatalog(includeTrash=true){
  const [projects,setProjects]=useState<Summary[]>()
  const [trash,setTrash]=useState<Summary[]>([])
  const [error,setError]=useState('')
  const generation=useRef(0)
  async function refresh(){
    const token=++generation.current
    setError('')
    try{
      const list=async(path:string):Promise<Summary[]> => (await request(path)).json()
      const [active,deleted]=await Promise.all([list('projects'),includeTrash?list('trash'):[]])
      if(token===generation.current){
        // Preserve edited legacy projects, hide untouched starter records.
        setProjects(active.filter(p=>!p.sample||p.revision>1||p.name!=='手冲咖啡入门'))
        setTrash(deleted)
      }
    }catch(e){if(token===generation.current)setError(message(e))}
  }
  useEffect(()=>{
    void refresh()
    window.addEventListener('focus',refresh)
    return ()=>{generation.current++;window.removeEventListener('focus',refresh)}
  },[includeTrash])
  return {projects,trash,error,setError,refresh}
}

type Editor={id:string; revision:number; renamed:(name:string,revision:number)=>void; leave:()=>void}
type Props={
  catalog:ReturnType<typeof useCatalog>; select:(id:string)=>void; loading?:boolean
  editor?:Editor
}
const labels={rename:'重命名',copy:'创建副本',trash:'删除项目',restore:'恢复项目',purge:'永久删除'}
type Action=keyof typeof labels
type Choice={item:Summary; action:Action}
const tools={rename:Pencil,copy:Copy,trash:Trash2,restore:RotateCcw,purge:Trash2}
const stage=(p:Summary)=>p.confirmed===p.count?'已确认':p.translated<p.count?'待翻译':'待校对'

function copyName(title:string,projects:Summary[]){
  const names=new Set(projects.map(p=>p.name))
  const base=title.slice(0,145)+' 副本'
  let name=base
  for(let n=2;names.has(name);n++)name=base+' '+n
  return name
}

function ConfirmAction({choice,projects,close,submit}:{choice:Choice;projects:Summary[];close:()=>void;submit:(name:string)=>Promise<void>}){
  const {item,action}=choice
  const [pending,setPending]=useState(false)
  const [error,setError]=useState('')
  const [name,setName]=useState(action==='copy'?copyName(item.name,projects):item.name)
  const editing=action==='rename'||action==='copy'
  const destructive=action==='trash'||action==='purge'
  const invalid=editing&&(!name.trim()||(action==='rename'&&name.trim()===item.name))
  const dismiss=()=>{if(!pending)close()}
  const hint={
    rename:'只更改项目名称，原片和字幕文件名保持不变。',
    copy:'复制字幕、术语、校对进度和转写记录。副本独立保存，不重复计算模型调用记录。',
    trash:'移入回收站后可以恢复。原视频、导入的字幕和已导出的文件都会保留。',
    restore:'恢复到本机项目列表，保留删除前的字幕、术语和校对进度。',
    purge:'项目内的字幕、术语、调用记录和浏览器中的视频副本将被永久删除，无法恢复。原素材和已导出的文件不受影响。'
  }
  async function run(){
    if(pending||invalid)return
    setPending(true)
    try{await submit(name.trim())}catch(e){setError(message(e));setPending(false)}
  }
  return <Modal title={labels[action]} close={dismiss}>
    <form className="manage-form" onSubmit={e=>{e.preventDefault();void run()}}>
      <div className="file-summary"><b>{item.name}</b><small>{item.count} 句 · 已确认 {item.confirmed} 句 · {clock(item.duration)}</small>
        <small>{action==='restore'||action==='purge'?'删除时间':'最近修改'}　{new Date(item.updated*1000).toLocaleString('zh-CN',{hour12:false})}</small></div>
      {editing&&<label className="field">{action==='copy'?'副本名称':'项目名称'}
        <input autoFocus maxLength={160} value={name} disabled={pending} onChange={e=>setName(e.target.value)} onFocus={e=>e.target.select()}/></label>}
      <p>{hint[action]}</p>
      {error&&<div role="alert">{error}</div>}
      <div className="actions end"><button type="button" onClick={dismiss} disabled={pending}>取消</button>
        <button type="submit" className={'primary'+(destructive?' remove':'')} disabled={pending||invalid}>
          {pending?'处理中…':action==='trash'?'移入回收站':action==='rename'?'保存名称':action==='purge'?'确认永久删除':labels[action]}
        </button>
      </div>
    </form>
  </Modal>
}

function Item({item:p,deleted,editor,last,disabled,select,choose}:{
  item:Summary;deleted:boolean;editor?:Editor;last:boolean;disabled?:boolean;select:(id:string)=>void;choose:(c:Choice)=>void
}){
  const [expanded,setExpanded]=useState(false)
  const actions:Action[]=deleted?['restore','purge']:['rename','copy','trash']
  const current=p.id===editor?.id
  const status=stage(p)
  const Body=deleted?'div':'button'
  return <div className={'project-line'+(expanded?' expanded':'')}>
    <Body className={'recent-row'+(editor?' library-row':'')} disabled={p.error||disabled} onClick={deleted?undefined:()=>select(p.id)}>
      <span className="recent-name">
        <span className={'thumb '+(p.video?'film':'')}>{p.sample?<img alt="" src={asset('demo.png')}/>:p.video?<Clapperboard/>:<FileText/>}</span>
        <span><b title={p.name}>{p.name}</b>
          {!p.error&&<small>{p.sample?'无声视频':p.video?'MP4':'SRT'}　·　{clock(p.duration)}　·　{p.count} 句</small>}</span>
        {(last||current)&&!deleted&&<em>{current?'当前':'上次打开'}</em>}
      </span>
      {!p.error&&<>
        <span className={'stage '+(status==='已确认'?'reviewed':status==='待翻译'?'pending':'')}><i/>{status}</span>
        <span className="recent-progress"><span className="progress"><i style={{width:100*p.confirmed/p.count+'%'}}/></span>{p.confirmed} / {p.count}</span>
        <time>{new Date(p.updated*1000).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',hour12:false})}</time>
      </>}
    </Body>
    {!p.error&&<>
      <button className="more-project" aria-label={'管理 '+p.name} aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}><Ellipsis/></button>
      <div className="project-tools">{actions.map(action=>{
        const Icon=tools[action]
        return <button key={action} disabled={disabled} title={labels[action]} aria-label={labels[action]+' '+p.name}
          className={'tool-'+action} onClick={()=>{setExpanded(false);choose({action,item:p})}}>
          <Icon/><span>{labels[action]}</span>
        </button>
      })}</div>
    </>}
  </div>
}

export function ProjectList({catalog,select,loading,editor}:Props){
  const {projects,trash,error,refresh}=catalog
  const [deleted,setDeleted]=useState(false)
  const [query,setQuery]=useState('')
  const [filter,setFilter]=useState('')
  const [sort,setSort]=useState('')
  const [choice,choose]=useState<Choice>()
  const [success,setSuccess]=useState('')
  const source=deleted?trash:projects
  const last=lastProject()
  const search=query.toLowerCase().trim()
  const matching=source?.filter(p=>(!filter||(!p.error&&stage(p)===filter))&&p.name.toLowerCase().includes(search))
  if(sort==='name')matching?.sort((a,b)=>a.name.localeCompare(b.name,'zh-CN',{numeric:true}))
  if(!sort&&!deleted&&!editor)matching?.sort((a,b)=>Number(b.id===last)-Number(a.id===last))
  function reset(){setQuery('');setFilter('')}
  function switchList(){reset();setDeleted(!deleted);setSuccess('');setSort('');void refresh()}
  useEffect(()=>{
    if(!success)return
    const timer=window.setTimeout(()=>setSuccess(''),4500)
    return ()=>window.clearTimeout(timer)
  },[success])
  async function submit(name:string){
    if(!choice)return
    const {item,action}=choice
    const active=editor?.id===item.id
    if(active&&!deleted&&editor.revision!==item.revision)throw new Error('当前项目已在其他窗口修改，请重新打开后操作。')
    const payload={action,revision:item.revision,...(action==='rename'||action==='copy'?{name}:{})}
    const result=await (await request('projects/'+item.id+'/manage',{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)
    })).json()
    if((action==='trash'||action==='purge')&&last===item.id)rememberProject(null)
    let warning=''
    if(item.video){
      try{
        if(action==='purge')await forgetVideo(item.id)
        if(action==='copy')await copyVideo(item.id,result.id)
      }catch{warning=action==='copy'?'，副本需重新关联视频':'，浏览器内的视频副本清理失败'}
    }
    if(active && action==='rename')editor.renamed(name,result.revision)
    if(active && (action==='trash'||deleted)){editor.leave();return}
    choose(undefined)
    if(action==='rename'||action==='copy'){reset();setSort('recent')}
    setSuccess({copy:'已创建副本',rename:'项目已重命名',trash:'已移入回收站',restore:'已恢复到项目列表',purge:'已永久删除'}[action]+warning)
    await refresh()
  }
  return <section className="project-manager" aria-label="项目管理">
    <div className="manager-head">
      <h2>{deleted?'回收站':editor?'全部项目':'项目库'}{source&&<small>{source.length}</small>}</h2>
      <button className="trash-link" onClick={switchList}>{deleted?<><FolderOpen/>返回项目</>:<><Trash2/>回收站{trash.length>0?' ('+trash.length+')':''}</>}</button>
      {!!source?.length&&<div className="library-filters">
        <label><ListFilter/><select aria-label="筛选状态" value={filter} onChange={e=>setFilter(e.target.value)}>
          <option value="">全部状态</option>{['待翻译','待校对','已确认'].map(s=><option key={s}>{s}</option>)}
        </select></label>
        <label><ArrowUpDown/><select aria-label="项目排序" value={sort} onChange={e=>setSort(e.target.value)}>
          <option value="">{deleted?'最近删除':editor?'最近修改':'默认排序'}</option>
          {!deleted&&!editor&&<option value="recent">最近修改</option>}<option value="name">项目名称</option>
        </select></label>
        <label className="library-search"><Search/><input type="search" placeholder="搜索项目" aria-label="搜索项目" value={query} onChange={e=>setQuery(e.target.value)}/></label>
      </div>}
    </div>
    {deleted&&<p className="trash-note">回收站不会自动清空。永久删除会清除本项目的视频副本，原素材与导出文件都会保留。</p>}
    {error&&<div className="recent-error" role="alert">{error}<button onClick={refresh}>刷新列表</button></div>}
    {success&&<div className="manage-result" role="status"><Check/>{success}<button aria-label="隐藏提示" onClick={()=>setSuccess('')}><X/></button></div>}
    {!projects ? !error&&<p>读取项目中…</p>:
      <div className="recent-list">
        {!!source?.length&&<div className="recent-labels"><span>项目名称</span><span>状态</span><span>确认进度</span><span>{deleted?'删除时间':'最近修改'}</span><span>操作</span></div>}
        {matching?.map(p=><Item key={p.id} item={p} last={!editor && last===p.id} deleted={deleted} editor={editor} disabled={loading} select={select} choose={choose}/>)}
        {!matching?.length&&<div className="no-results"><FolderOpen/>{!source?.length?(deleted?'回收站为空':'暂无项目'):
          <>没有匹配的项目<button onClick={reset}><X/>{filter?'清空筛选':'清空搜索'}</button></>}</div>}
      </div>}
    {choice&&<ConfirmAction projects={projects||[]} choice={choice} close={()=>{choose(undefined);void refresh()}} submit={submit}/>}
  </section>
}
