import { useState } from 'react'
import { ChevronDown, KeyRound } from 'lucide-react'
import type { Service } from '../translation'
import { clearConnection, configure, providers, type Provider } from './connection'

export function KeySettings({service,refresh}:{service:Service;refresh?:()=>void}){
  const [provider,setProvider]=useState<Provider>('deepseek')
  const [model,setModel]=useState(providers.deepseek.model)
  const [base,setBase]=useState('')
  const [key,setKey]=useState('')
  const [error,warn]=useState('')
  const [pending,setPending]=useState(false)
  const preset=providers[provider]
  function reset(){
    setKey('')
    warn('')
  }
  function choose(value:Provider){
    reset()
    setProvider(value)
    setBase('')
    setModel(providers[value].model)
  }
  async function activate(){
    if(pending)return
    setPending(true)
    try{
      if(service.configured)await clearConnection()
      else await configure(provider,model,base,key)
      reset()
      refresh?.()
    }catch(e){warn(e instanceof Error?e.message:'请检查配置。')}
    finally{setPending(false)}
  }
  if(service.configured)return <div className="provider current-service">
    <div><KeyRound/><div>
      <b>{service.providerName} · {service.model}</b>
      <small>{service.endpoint}</small>
    </div>
    {refresh&&<button disabled={pending} onClick={activate}>清除密钥</button>}</div>
    {error&&<p role="alert">{error}</p>}
  </div>
  if(!refresh)return <div className="provider"><div><KeyRound/><div>
    <b>预览模式 · 请先配置 API Key</b>
  </div></div></div>
  return <form className="provider connection-form" autoComplete="off"
    onSubmit={e=>{e.preventDefault();activate()}}>
    <div className="connection-fields">
      <label>翻译服务<span className="provider-select">
        <select aria-label="翻译服务" disabled={pending} value={provider} onChange={e=>choose(e.target.value as Provider)}>
          {Object.entries(providers).map(([id,p])=><option key={id} value={id}>{p.name}</option>)}
        </select><ChevronDown/></span></label>
      <label>模型 ID<input aria-label="模型 ID" disabled={pending} spellCheck={false} placeholder="服务商提供的模型名"
        value={model} onChange={e=>{setModel(e.target.value);warn('')}}/></label>
    </div>
    {provider==='custom'?<label>接口地址
      <input aria-label="接口地址" placeholder="https://api.example.com/v1" disabled={pending} spellCheck={false} value={base}
        onChange={e=>{reset();setBase(e.target.value)}}/>
      <small>仅使用可信的 HTTPS 兼容接口。</small>
    </label>:<small className="provider-address">{preset.base} · <a href={preset.help} target="_blank" rel="noreferrer">获取 API Key</a></small>}
    <div className="session-key">
      <input type="password" aria-label={preset.name+' API Key'} placeholder="输入个人 API Key" autoComplete="off"
        disabled={pending} spellCheck={false} value={key} onChange={e=>{setKey(e.target.value);warn('')}}/>
      <button className={key.trim()?'primary':'outline'} disabled={pending||!key.trim()||!model.trim()||(!preset.base&&!base.trim())} type="submit">保存密钥</button>
    </div>
    {service.storageError && <p role="alert">无法读取本地配置，请检查存储权限或重新保存。</p>}
    {error&&<p role="alert">{error}</p>}
    <small>密钥将保存在此浏览器，请仅在个人设备上使用。</small>
  </form>
}
