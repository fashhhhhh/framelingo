import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from 'react'
import { Monitor, Moon, Sun } from 'lucide-react'
import { Modal } from './Modal'

const themes=[
  {value:'system',label:'跟随系统',Icon:Monitor},
  {value:'light',label:'日间模式',Icon:Sun},
  {value:'dark',label:'夜间模式',Icon:Moon},
]
export const captionModes=['日语字幕','中文字幕','中日双语','隐藏字幕']
const speeds=[0.5,0.75,1,1.25,1.5,2]
const defaults={theme:'system',resume:true,captions:'自动',speed:1}
const key='framelingo.preferences'
function readSettings(){
  try{
    const value=JSON.parse(localStorage.getItem(key)||'{}')
    return {
      theme:themes.some(t=>t.value===value.theme)?String(value.theme):defaults.theme,
      resume:value.resume!==false,
      captions:captionModes.includes(value.captions)?String(value.captions):defaults.captions,
      speed:speeds.includes(value.speed)?Number(value.speed):defaults.speed,
    }
  }catch{return defaults}
}
const SettingsContext=createContext({settings:defaults,change:(_v:Partial<typeof defaults>)=>{},error:false})
export const useSettings=()=>useContext(SettingsContext)
export function SettingsProvider({children}:{children:ReactNode}){
  const [settings,set]=useState(readSettings)
  const [error,setError]=useState(false)
  function change(patch:Partial<typeof defaults>){
    const next={...settings,...patch}
    set(next)
    try{localStorage.setItem(key,JSON.stringify(next));setError(false)}catch{setError(true)}
  }
  useLayoutEffect(()=>{
    const system=matchMedia('(prefers-color-scheme: dark)')
    const apply=()=>{document.documentElement.dataset.theme=settings.theme==='system'?(system.matches?'dark':'light'):settings.theme}
    apply()
    system.addEventListener('change',apply)
    return ()=>system.removeEventListener('change',apply)
  },[settings.theme])
  return <SettingsContext.Provider value={{settings,change,error}}>{children}</SettingsContext.Provider>
}

export function SettingsDialog({close}:{close:()=>void}){
  const {settings:s,change,error}=useSettings()
  return <Modal title="设置" close={close}>
    <div className="preferences">
      <b>外观</b>
      <div className="seg" role="group" aria-label="外观">
        {themes.map(({value,label,Icon})=><button key={value} aria-pressed={s.theme===value}
          onClick={()=>change({theme:value})}><Icon/>{label}</button>)}
      </div>
      <div className="pref-row">
        <span>启动时继续上次编辑<small>关闭此项后，启动时显示首页。</small></span>
        <button role="switch" aria-label="启动时继续上次编辑" aria-checked={s.resume} onClick={()=>change({resume:!s.resume})}/>
      </div>
      <label className="pref-row">预览播放速度
        <select value={s.speed} onChange={e=>change({speed:Number(e.target.value)})}>
          {speeds.map(n=><option key={n} value={n}>{n}×</option>)}
        </select>
      </label>
      <label className="pref-row">默认预览字幕
        <select value={s.captions} onChange={e=>change({captions:e.target.value})}>
          {['自动',...captionModes].map(mode=><option key={mode}>{mode}</option>)}
        </select>
      </label>
      <small>预览设置不影响导出。视频副本和播放位置保存在当前浏览器，清除站点数据后需重新关联视频。</small>
      {error&&<p role="alert">浏览器无法保存设置，本次更改仅在当前页面生效。</p>}
      <div className="actions"><button onClick={()=>change(defaults)}>恢复默认</button><button className="primary" onClick={close}>完成</button></div>
    </div>
  </Modal>
}
