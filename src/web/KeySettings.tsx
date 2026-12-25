import { useState } from 'react'
import type { Service } from '../translation'
import { setKey } from './deepseek'
import { KeyRound } from 'lucide-react'

export function KeySettings({service,refresh}:{service:Service;refresh?:()=>void}){
  const [key,input]=useState('')
  const [error,warn]=useState('')
  function apply(value:string){
    if(value && !/^[!-~]{12,256}$/.test(value))return warn('请检查密钥是否完整，且没有空格。')
    setKey(value)
    input('');warn('');refresh?.()
  }
  return <div className="provider">
    <div><KeyRound/><div><b>DeepSeek · {service.configured?'本页已启用':'使用自己的 API Key'}</b>
      <small>{service.endpoint} · {service.model}</small></div>
      {service.configured&&refresh&&<button onClick={()=>apply('')}>清除密钥</button>}
    </div>
    {!service.configured&&refresh&&<form className="session-key" autoComplete="off" onSubmit={e=>{e.preventDefault();apply(key.trim())}}>
      <input type="password" aria-label="DeepSeek API Key" placeholder="输入个人 API Key" autoComplete="off"
        value={key} onChange={e=>input(e.target.value)}/>
      <button disabled={!key.trim()} type="submit">本次启用</button>
    </form>}
    {error&&<p role="alert">{error}</p>}
    {refresh&&<small>仅保留在本页内存，刷新或关闭后清除。确认发送后浏览器直连 DeepSeek，费用由你的账户承担。
      <a href="https://platform.deepseek.com/api_keys" target="_blank" rel="noreferrer">获取密钥</a></small>}
    {!refresh&&!service.configured&&<small>返回设置后填入个人密钥即可发送。</small>}
  </div>
}
