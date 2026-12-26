import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { History, Scissors, Undo2, ArrowLeft, ArrowRight, BookOpen, Check, ChevronDown, CircleAlert, Download, Focus, FolderOpen, Keyboard, LoaderCircle, Plus, SlidersHorizontal, Languages, X } from 'lucide-react'
import { applyPreferences, failed } from './translation'
import { useTranslation } from './useTranslation'
import { useAgent } from './agent/useAgent'
import { digitQuery, type Starter } from './agent/Starters'
import { AgentPanel, AgentToggle } from './agent/Panel'
import { Compare, ReviewRequest, TranslationPanel, type TranslationEntry } from './TranslationPanel'
import { asset, demoVideo, pages } from './runtime'
import { checks, edit, message, missing, type Cue, type Project } from './model'
import { fetchProject, useProject } from './useProject'
import { Home, Guide } from './Home'
import { Player, type Controls } from './Player'
import { Projects } from './Files'
import { ExportDialog } from './ExportDialog'
import { ImportDialog, RecognitionLog } from './ImportDialog'
import { ChangeDialog, Inspection, Row } from './Editor'
import { Modal } from './Modal'
import './style.css'
import './home.css'
import './studio.css'
import './projects.css'
import { Segments } from './Segments'
import { Review, readability } from './Review'
import './review.css'
import './agent/agent.css'

const filters = ['全部','有疑点','未翻译','已确认'] as const
type Panel = 'simplify'|'library'|'import'|'export'|'source'|'time'|'exception'|'rename'|'help'|'translation'|'recognition'|'guide'|'segments'|'review'|null

type Session={initial:Project; file?:File; starter?:Starter}
function Workspace({initial,file,home,starter}:Session & {home:(id:string,file?:File)=>void}) {
  const {project:p,current,status,error,update,save,open,version,renamed} = useProject(initial)
  const [records,setRecords]=useState(false)
  const [panel, setPanel] = useState<Panel>(null)
  const [entry,setEntry]=useState<TranslationEntry>({tab:'translate'})
  const [filter,setFilter]=useState(0)
  const [media,setMedia]=useState(()=>file?URL.createObjectURL(file):initial.sample && !initial.mediaName ? demoVideo : '')
  const [playing,setPlaying]=useState(-1)
  const [focus,setFocus]=useState(false)
  const [follow,setFollow]=useState(true)
  const [notification,notify]=useState('')
  const noticeTimer=useRef(0)
  const typing=useRef(false)
  const player=useRef<Controls>(null)
  const clip=useRef(file)
  const list=useRef<HTMLDivElement>(null)
  const align=useRef(true)
  const n=p.selected
  const metrics=readability(p.cues[n])
  const historyStack=useRef<{before:Project;after:Cue[]}[]>([])
  const last=historyStack.current.at(-1)
  const canUndo=last && last.before.id===p.id && last.after===p.cues
  function applySegments(next:Project,undo=false){
    if(busy || current.current.id!==p.id)return
    if(!undo){
      if(!canUndo)historyStack.current=[]
      historyStack.current.push({before:p,after:next.cues})
      if(historyStack.current.length>20)historyStack.current.shift()
    }else historyStack.current.pop()
    setFilter(0)
    align.current=true
    update(next)
    close()
    player.current?.seek(next.cues[next.selected].start)
    toast(undo?'已恢复上次断句前的字幕。':'已更新断句，请回放核对。')
  }
  useEffect(()=>{
    history.replaceState(null,'','#edit/'+p.id)
    document.title=p.name+' · 译帧 FrameLingo'
  },[p.id,p.name])
  const issues=useMemo(()=>checks(p),[p.cues,p.duration,p.preferences])
  const flagged=useMemo(()=>issues.map((a,i)=>a.length>0 && !p.cues[i].exception),[issues,p.cues])
  const groups=[p.cues.map((_,i)=>i)]
  groups.push(groups[0].filter(i=>flagged[i]),groups[0].filter(i=>!p.cues[i].ja.trim()),groups[0].filter(i=>p.cues[i].confirmed))
  const indices=groups[filter]
  const visible=indices.includes(n)?indices:[...indices,n].sort((a,b)=>a-b)
  function toast(text:string) {
    window.clearTimeout(noticeTimer.current)
    notify(text)
    noticeTimer.current=window.setTimeout(()=>notify(''),4400)
  }
  const [copy,setCopy]=useState<ReturnType<typeof import('./simplify').simplifiedCopy>>()
  async function convert(){
    try{
      const {simplifiedCopy}=await import('./simplify')
      if(current.current!==p)return toast('内容已更新，请再试一次。')
      const next=simplifiedCopy(p)
      if(!next.changed.length)return toast('中文原文已是简体，无需转换。')
      setCopy(next)
      show('simplify')
    }catch{toast('简体词典加载失败，请检查连接后重试。')}
  }
  function close(){setCopy(undefined);setPanel(null)}
  const ai=useTranslation({current,update,save},toast)
  function replay(i:number){
    setFilter(0)
    select(i,false,false)
    if(media)player.current?.replay(current.current.cues[i])
    else toast('已定位到字幕，关联视频后可回放。')
    if(window.innerWidth<=900)document.querySelector(media?'.player':'.editor')?.scrollIntoView({block:'start'})
  }
  const agent=useAgent({current,update,save},replay,which=>{
    if(which==='translate')translate()
    else if(which==='simplify')void convert()
    else show('export')
  })
  useEffect(()=>{
    if(starter)agent.setVisible(true)
    if(starter==='digits')agent.submit(digitQuery)
  },[])
  useEffect(()=>{if(agent.visible)player.current?.pause()},[agent.visible])
  const translating=!!ai.progress || !!ai.choice
  const busy=translating || agent.busy
  const failures=failed(p)
  const todo=[...failures.keys()]
  function translate(start:TranslationEntry={tab:'translate'}){
    if(busy)return
    setEntry(start)
    show('translation')
  }
  useEffect(()=>{
    if(ai.choice)player.current?.pause()
  },[ai.choice])
  function show(type:Panel) {
    setFocus(false)
    player.current?.pause()
    setPanel(type)
  }
  async function showLibrary(){
    if(busy)return
    if(await save()) show('library')
  }
  async function goHome(){
    if(busy)return
    player.current?.pause()
    if(await save())home(p.id,media?clip.current:undefined)
  }
  useEffect(()=>()=>{ if(media.startsWith('blob:')) URL.revokeObjectURL(media) },[media])
  useLayoutEffect(()=>{
    const root=list.current, row=root?.querySelector<HTMLElement>('.selected')
    if (!root || !row) return
    const position=(reset=false)=>{
      const top=row.offsetTop
      const narrow=window.matchMedia('(max-width:900px)').matches
      if(reset || narrow) {
        const above=(row.previousElementSibling as HTMLElement)?.offsetHeight || 0
        root.scrollTop=narrow || above+row.offsetHeight>root.clientHeight ? top : Math.max(0,top-above)
      } else if(top<root.scrollTop || top+row.offsetHeight>root.scrollTop+root.clientHeight) {
        root.scrollTop=top-Math.max(0,(root.clientHeight-row.offsetHeight)*0.38)
      }
    }
    position(align.current)
    align.current=false
    let width=root.clientWidth
    const observer=new ResizeObserver(()=>{
      if(root.clientWidth===width)return
      width=root.clientWidth
      position(true)
    })
    observer.observe(root)
    return ()=>observer.disconnect()
  },[p.id,n,filter,p.cues.length])

  function select(i:number, text=false, seek=true) {
    const value=current.current
    if(!value.cues[i]) return
    setFocus(text)
    if(seek) player.current?.seek(value.cues[i].start)
    if(!text) setFollow(true)
    if(i!==value.selected) {
      typing.current=false
      update({...value,selected:i})
    }
  }
  function onTime(i:number, running:boolean) {
    setPlaying(i)
    if(running && follow && !typing.current && !panel && !ai.choice && !filter && i>=0 && current.current.selected!==i) select(i,false,false)
  }
  function attach(f:File){
    clip.current=f
    const value=current.current
    const next={...value,mediaName:f.name}
    update(next)
    setMedia(URL.createObjectURL(f))
  }
  async function load(project:Project, file?:File) {
    const next=file?{...project,mediaName:file.name,duration:null}:project
    if(!await open(next)) return false
    historyStack.current=[]
    clip.current=file
    setMedia(file?URL.createObjectURL(file):next.sample && !next.mediaName?demoVideo:'')
    setPlaying(-1);setFilter(0);setFollow(true);setFocus(false)
    align.current=true
    close()
    return true
  }
  function change(d:Partial<Cue>) {
    const value=current.current
    update(edit(value,value.selected,d))
  }
  function confirm() {
    const value=current.current
    const index=value.selected
    if(missing(value.cues[index])) return toast('请先补全中日字幕，删除空白行或时间分隔符。')
    if(flagged[index]) { show('exception'); return }
    const next=edit(value,index,{confirmed:true,locked:true})
    update(next)
    const order=[...indices.filter(i=>i>index),...indices.filter(i=>i<index)]
    const dest=order.find(i=>!next.cues[i].confirmed)
    if(dest!==undefined) select(dest)
    else {
      if(filter!==0) setFilter(0)
      toast(filter?'当前筛选已处理，已显示全部字幕。':'已完成全部确认，可以导出字幕。')
    }
  }
  function toggleFilter(i:number) {
    setFilter(i)
    setFocus(false)
    player.current?.pause()
    if(!groups[i].includes(n) && groups[i].length) select(groups[i][0])
  }
  useEffect(()=>{
    function keydown(e:KeyboardEvent){
      const target=e.target as HTMLElement
      if(panel || ai.choice || ai.approval || e.isComposing) return
      if(e.ctrlKey && e.key.toLowerCase()==='s'){e.preventDefault();void save().then(ok=>{if(ok)toast((pages?'已保存至浏览器':'已保存至本机'))});return}
      if(target.closest('textarea,input,select,[contenteditable],dialog,#agent-panel'))return
      if(e.key===' ' && !target.closest('button')){e.preventDefault();player.current?.toggle()}
      if(e.key==='ArrowUp' || e.key==='ArrowDown'){e.preventDefault();select(n+(e.key==='ArrowUp'?-1:1))}
      if(e.key==='Enter' && e.ctrlKey){e.preventDefault();confirm()}
    }
    window.addEventListener('keydown',keydown)
    return ()=>window.removeEventListener('keydown',keydown)
  })
  function onDuration(duration:number) {
    const value=current.current
    if(value.duration===duration) return
    const valid=value.duration===null || Math.abs(value.duration-duration)<10
    update({...value,duration,cues:valid?value.cues:value.cues.map(c=>({...c,exception:'',confirmed:false}))})
  }
  const saving = status==='dirty'||status==='saving'
  const done=groups[3].length
  const nextIssue=groups[1].find(i=>i>n)??groups[1].find(i=>i!==n)
  const firstBlank=groups[2][0]
  const nextReview=groups[0].find(i=>i>n&&!p.cues[i].confirmed)??p.cues.findIndex(c=>!c.confirmed)
  const jump=(i:number)=>{setFilter(0);select(i)}
  function nextTask(){
    const remaining=groups[2].filter(i=>!p.cues[i].locked).length
    if(remaining)
      return {hint:'剩余 '+remaining+' 句，一次确认后自动翻译。',action:'整片翻译',click:()=>translate()}
    if(groups[1].length){
      const tip=flagged[n]&&issues[n].some(item=>item.title==='数字不一致')
        ?'请核对数值和单位，可用剪辑助手检查全片。':'还有 '+groups[1].length+' 句需要核对。'
      if(nextIssue!==undefined)return {hint:tip,action:'下一处疑点',click:()=>jump(nextIssue)}
      return {hint:tip,action:filter===1?'返回全部':'单独查看',click:()=>toggleFilter(filter===1?0:1)}
    }
    if(nextReview<0)return {hint:'全部字幕已确认，可以导出了。',action:'查看导出选项',click:()=>show('export')}
    if(nextReview===n)return {hint:'只剩这句待确认，请核对后继续。',action:'编辑日语',click:()=>select(n,true)}
    return {hint:'核对译文后，点击「确认并继续」。',action:'下一句待确认',click:()=>jump(nextReview)}
  }
  const task=nextTask()

  return <div className="app">
    <header><div className="bar">
      <button className="brand" aria-label="返回项目首页" title="返回项目首页" disabled={busy} onClick={goHome}>
        <ArrowLeft/><img src={asset('logo.svg')} alt=""/><b>译帧</b>
      </button>
      <div className="divider"/>
      <button className="project-title" title="重命名项目" onClick={()=>show('rename')}><b>{p.name}</b><ChevronDown/></button>
      {p.asr && <span className="pill asr-pill" title={p.asr.model+' · '+p.asr.device}>本地转写</span>}
      <div className="grow"/>
      <button className={'save '+status} title="保存项目  Ctrl + S" aria-label="保存项目" onClick={()=>void save().then(ok=>{if(ok)toast((pages?'已保存至浏览器':'已保存至本机'))})}>
        {saving?<LoaderCircle className="spin"/>:error?<CircleAlert/>:<Check/>}
        <span>{saving?'保存中':error?'保存失败':(pages?'已保存至浏览器':'已保存至本机')}</span>
      </button>
      <button className="library-btn" disabled={busy} aria-label="本机项目" title="打开本机项目" onClick={showLibrary}><FolderOpen/><span>项目</span></button>
      <button className="outline import-tool" aria-label="导入视频 / 字幕" title="导入视频或字幕" disabled={busy} onClick={()=>show('import')}><Plus/>导入</button>
      <button className="outline ai-button" aria-label="AI 翻译" title="翻译未翻译的字幕，或重译当前句" disabled={busy} onClick={()=>translate()}><Languages/>AI 翻译</button>
      <AgentToggle agent={agent}/>
      <button className="primary" title="导出 MP4 视频或 SRT 字幕" disabled={busy} onClick={()=>show('export')}><Download/>导出</button>
    </div></header>
    {error && <div className="save-error" role="alert">{error}
      <button onClick={()=>void save()}>重试保存</button>
      <button disabled={busy} onClick={()=>void open(p,true)}>另存副本</button>
    </div>}
    {ai.progress?<div className="job-bar" role="status"><LoaderCircle className="spin"/>
      正在处理第 {ai.progress.number} 句 · 完成 {ai.progress.complete} / {ai.progress.total}
      <button onClick={ai.stop}>取消翻译</button></div>:
      ai.summary && <div role="status" className={'job-bar '+(ai.summary.failed?'failed':'')}>
        {ai.summary.label}
        {!!todo.length && <button onClick={()=>translate({tab:'translate',retry:true})}>只重试失败的 {todo.length} 句</button>}
        <button onClick={()=>translate({tab:'history'})}>调用记录</button>
        <button className="icon" aria-label="关闭任务提示" onClick={ai.hide}><X/></button></div>}
    <main className={agent.visible?'with-agent':''}>
      <aside>
        <Player key={p.id+media} p={p} url={media} issues={flagged} ref={player} move={select} onTime={onTime}
          metadata={onDuration} link={attach}
          onFailure={()=>{setMedia('');setPlaying(-1);toast('无法解码此视频，请更换浏览器支持的 MP4。字幕仍可编辑。')}}/>
        <Inspection p={p} issues={issues[n]} edit={()=>show('source')} accept={()=>{
          if(p.cues[n].exception) change({exception:'',confirmed:false})
          else show('exception')
        }}>
          <div className="review-bar">
            <button onClick={()=>show('segments')} disabled={busy}><Scissors/>调整断句</button>
            {canUndo && <button disabled={busy} onClick={()=>applySegments({...p,cues:last.before.cues,selected:last.before.selected,initialSegments:last.before.initialSegments},true)}><Undo2/>撤销断句</button>}
            <button disabled={busy||!p.cues[n+1]} onClick={()=>translate({tab:'translate',pair:true})}>联合重译</button>
            <button className={metrics.notes.length?'fast':''} title={metrics.notes.join(' · ')||'查看校对记录'} onClick={()=>show('review')}>
              {metrics.notes.length?'阅读提示 · ':''}{metrics.speed.toFixed(1)} 字/秒</button>
          </div>
          <div className="next-action"><span>{task.hint}</span>
            <button disabled={busy} onClick={task.click}>{task.action}<ArrowRight/></button>
          </div>
        </Inspection>
      </aside>
      <section className="card editor">
        <div className="section-title"><h1>字幕校对</h1>
          <button className="convert-script" disabled={busy} onClick={convert} title="另存简体中文副本">转为简体</button>
          <div className="progress" aria-label="确认进度"><i style={{width:100*done/p.cues.length+'%'}}/></div>
          <code>已确认 {done} / {p.cues.length}</code>
        </div>
        <nav>{filters.map((f,i)=><button key={f} aria-pressed={filter===i} onClick={()=>toggleFilter(i)} disabled={!groups[i].length && filter!==i}>
          {f} <span>{groups[i].length}</span></button>)}
          {(!follow || (filter && playing!==n)) && playing>=0 ?
            <button className="follow" onClick={()=>{setFilter(0);setFollow(true);select(playing,false,false)}}><Focus/>跟随播放</button>:null}
        </nav>
        <div className="rows" ref={list} onWheel={()=>setFollow(false)} onTouchMove={()=>setFollow(false)}>
          {visible.map(i=><Row key={p.cues[i].id} c={p.cues[i]} i={i} active={i===n} playing={playing===i && !!media}
            flagged={flagged[i]} focus={focus && i===n} choose={text=>select(i,text,!text)}
            patch={change} confirm={confirm} time={()=>show('time')} busy={busy} failure={failures.get(p.cues[i].id)}
            translate={()=>translate({tab:'translate',single:true})}
            onTyping={state=>{typing.current=state;if(!state)setFocus(false)}}/>)}
        </div>
      </section>
      <AgentPanel key={p.id} starter={p.id===initial.id?starter:undefined} pause={()=>player.current?.pause()} agent={agent} p={p} replay={replay} disabled={translating} saved={status==='saved'}/>
    </main>
    <footer>
      <button disabled={busy} className="prefs" onClick={()=>translate({tab:'settings'})}><SlidersHorizontal/>口吻与术语<span> · {p.preferences?.tone==='plain'?'常体':'敬体'} · {p.preferences?.terms.length||0} 个术语</span></button>
      <div className="record-menu" onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))setRecords(false)}}
        onKeyDown={e=>{if(e.key==='Escape')setRecords(false)}}>
        <button aria-expanded={records} onClick={()=>setRecords(!records)}><History/>项目记录<ChevronDown/></button>
        {records&&<div className="record-list" onClick={()=>setRecords(false)}>
      {p.asr && <button onClick={()=>show('recognition')}>转写记录</button>}
      <button disabled={busy} onClick={()=>translate({tab:'history'})}>调用记录 {p.attempts?.length||0}</button>
      <button onClick={()=>show('review')}>校对记录</button>
        </div>}
      </div>
      <button onClick={()=>show('help')} aria-label="键盘快捷键" title="键盘快捷键"><Keyboard/><span>快捷键</span></button>
      <button onClick={()=>show('guide')}><BookOpen/>使用指南</button>
    </footer>
    {notification && <div className="toast" role="status">{notification}<button aria-label="隐藏提示" onClick={()=>notify('')}><X/></button></div>}
    {panel==='translation' && <TranslationPanel p={p} entry={entry} close={close}
      save={prefs=>{update(applyPreferences(current.current,prefs));toast('翻译设置已更新')}}
      run={plan=>{close();void ai.start(plan)}} jump={i=>{close();setFilter(0);select(i)}}/>}
    {ai.choice && !panel && <Compare p={ai.choice.plan.snapshot} text={ai.choice.text} partnerJa={ai.choice.partnerJa} choose={ai.decide}/>}
    {ai.approval && <Modal title="确认下一次请求" close={ai.stop}>
      <ReviewRequest queued plan={ai.approval.plan} back={ai.stop} send={ai.approval.allow}/>
    </Modal>}
    {panel==='segments' && <Segments p={p} position={player.current?.position()??0} close={close} apply={applySegments}/>}
    {panel==='simplify' && copy && <Modal title="转为简体" close={close}>
      <p>将 {copy.changed.length} 句中文转为简体，另存为「{copy.project.name}」。原项目保持不变。</p>
      <div className="request-preview">{copy.changed.slice(0,4).map(i=><div key={i}>
        <small>第 {i+1} 句</small><span>{p.cues[i].zh}<br/>{copy.project.cues[i].zh}</span></div>)}</div>
      <p>副本保留时间轴、日译和锁定状态。受影响的译文需重新核对。</p>
      <div className="actions end"><button onClick={close}>取消</button>
        <button className="primary" onClick={async()=>{if(await open(copy.project)){close();setFilter(0);toast('已打开简体副本。')}}}>创建简体副本</button></div>
    </Modal>}
    {panel==='review' && <Review p={p} close={close} change={change} move={i=>{close();jump(i)}}/>}
    {panel==='library' && <Projects close={close} open={load} current={p.id}
      revision={version.current} renamed={renamed} leave={()=>home(p.id)} add={()=>show('import')}/>}
    {panel==='import' && <ImportDialog close={close} open={load} current={media ? clip.current : undefined}/>}
    {panel==='recognition' && p.asr && <RecognitionLog initial={p.initialSegments} cues={p.cues} run={p.asr} close={close}/>}
    {panel==='export' && <ExportDialog close={close} project={p} media={media} file={clip.current} attach={attach}
      changeStyle={captionStyle=>update({...current.current,captionStyle})}
      warnings={groups[1].length} jump={i=>{close();setFilter(0);select(i)}} done={toast} remember={lastExport=>update({...current.current,lastExport})}/>}
    {panel && ['time','source','exception','rename'].includes(panel) &&
      <ChangeDialog p={p} close={close} type={panel as 'time'|'source'|'exception'|'rename'}
        apply={(d,name)=>{
          if(name) update({...p,name})
          else change(d)
          if(d.start!==undefined) player.current?.seek(d.start)
          close()
        }}/>}
    {panel==='guide' && <Guide start={firstBlank!==undefined?1:done===p.cues.length?3:2} close={close}/>}
    {panel==='help' && <Modal title="键盘快捷键" close={close}>
      {[['播放或暂停','Space'],['上一句 / 下一句','↑  /  ↓'],['确认并继续','Ctrl + Enter'],['保存项目','Ctrl + S'],['关闭弹窗','Esc']].map(([label,key])=>
        <div className="hotkey" key={key}>{label}<kbd>{key}</kbd></div>)}
      <p>输入文字时保留空格和方向键。手动修改译文会自动锁定，锁定后仍可手改。</p>
    </Modal>}
  </div>
}
function App(){
  const [session,setSession]=useState<Session>()
  const [opening,setOpening]=useState(location.hash.startsWith('#edit/'))
  const linked=useRef<{id:string;file?:File}>(undefined)
  const [error,setError]=useState('')
  useEffect(()=>{
    if(session)return
    let generation=0
    function locate(){
      const token=++generation
      if(!location.hash.startsWith('#edit/')){setOpening(false);return}
      setOpening(true)
      fetchProject(location.hash.slice(6)).then(initial=>{
        if(token===generation){setError('');setSession({initial})}
      }).catch(e=>{
        if(token!==generation)return
        history.replaceState(null,'',location.pathname)
        setError(message(e))
      }).finally(()=>{if(token===generation)setOpening(false)})
    }
    locate()
    window.addEventListener('hashchange',locate)
    return ()=>{generation++;window.removeEventListener('hashchange',locate)}
  },[session])
  function home(id:string,file?:File){
    linked.current={id,file}
    history.replaceState(null,'',location.pathname)
    setSession(undefined)
    window.scrollTo(0,0)
  }
  if(opening)return <div className="loading">正在打开项目…</div>
  if(session)return <Workspace {...session} home={home}/>
  return <Home warning={error} open={async(p,file,starter)=>{
    const attached=linked.current
    const same=attached?.id===p.id && attached.file?.name===p.mediaName
    setSession({starter,initial:file?{...p,mediaName:file.name}:p,file:file||(same?attached.file:undefined)})
    linked.current=undefined
    setError('')
    window.scrollTo(0,0)
    return true
  }}/>
}
createRoot(document.getElementById('root')!).render(<App/>)
