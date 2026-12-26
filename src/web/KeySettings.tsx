import { useState } from 'react'
import { ChevronDown, KeyRound } from 'lucide-react'
import type { Service } from '../translation'
import { clearConnection, configure, providers, type Provider } from './modelService'

export function KeySettings({service,refresh}:{service:Service;refresh?:()=>void}){
  const [provider,setProvider]=useState<Provider>('deepseek')
  const [model,setModel]=useState(providers.deepseek.model)
  const [base,setBase]=useState('')
  const [key,setKey]=useState('')
  const [error,warn]=useState('')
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
  function activate(){
    try{
      configure(provider,model,base,key)
      reset()
      refresh?.()
    }catch(e){warn(e instanceof Error?e.message:'请检查配置。')}
  }
  if(service.configured)return <div className="provider current-service">
    <div><KeyRound/><div>
      <b>{service.providerName} · {service.model}</b>
      <small>{service.endpoint}</small>
    </div>
    {refresh&&<button onClick={()=>{clearConnection();reset();refresh()}}>清除密钥</button>}</div>
    {refresh&&<small>仅本页启用，刷新后清除。切换服务或模型前，请先清除密钥。</small>}
  </div>
  if(!refresh)return <div className="provider"><div><KeyRound/><div>
    <b>仅预览，尚未启用翻译服务</b>
    <small>返回设置，选择服务并填写个人 API Key 后即可发送。</small>
  </div></div></div>
  return <form className="provider connection-form" autoComplete="off"
    onSubmit={e=>{e.preventDefault();activate()}}>
    <div className="connection-fields">
      <label>翻译服务<span className="provider-select">
        <select aria-label="翻译服务" value={provider} onChange={e=>choose(e.target.value as Provider)}>
          {Object.entries(providers).map(([id,p])=><option key={id} value={id}>{p.name}</option>)}
        </select><ChevronDown/></span></label>
      <label>模型 ID<input aria-label="模型 ID" spellCheck={false} placeholder="服务商提供的模型名"
        value={model} onChange={e=>{setModel(e.target.value);warn('')}}/></label>
    </div>
    {provider==='custom'?<label>接口地址
      <input aria-label="接口地址" placeholder="https://api.example.com/v1" spellCheck={false} value={base}
        onChange={e=>{reset();setBase(e.target.value)}}/>
      <small>仅使用可信的 HTTPS 地址，需兼容 Chat Completions 且允许浏览器跨域访问。变更地址会清空密钥。</small>
    </label>:<small className="provider-address">{preset.base} · <a href={preset.help} target="_blank" rel="noreferrer">获取 API Key</a></small>}
    <div className="session-key">
      <input type="password" aria-label={preset.name+' API Key'} placeholder="输入个人 API Key" autoComplete="off"
        spellCheck={false} value={key} onChange={e=>{setKey(e.target.value);warn('')}}/>
      <button className={key.trim()?'primary':'outline'} disabled={!key.trim()||!model.trim()||(!preset.base&&!base.trim())} type="submit">本次启用</button>
    </div>
    {error&&<p role="alert">{error}</p>}
    <small>密钥仅在当前页面生效，刷新后清除。确认发送后，浏览器直连所选服务，费用由你的账户承担。</small>
  </form>
}
