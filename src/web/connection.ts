export const providers={
  deepseek:{name:'DeepSeek',base:'https://api.deepseek.com',model:'deepseek-flash',help:'https://platform.deepseek.com/api_keys'},
  qwen:{name:'通义千问 · 阿里云百炼',base:'https://dashscope.aliyuncs.com/compatible-mode/v1',model:'qwen-plus',help:'https://help.aliyun.com/zh/model-studio/compatibility-of-openai-with-dashscope'},
  kimi:{name:'Kimi · 月之暗面',base:'https://api.moonshot.cn/v1',model:'kimi-k3.1-pro',help:'https://platform.kimi.com/docs/get-api-key'},
  custom:{name:'自定义兼容接口',base:'',model:'',help:''},
}
export type Provider=keyof typeof providers
export type Connection={provider:Provider;endpoint:string;model:string;key:string}
function endpointFor(base:string){
  const invalid=new Error('请输入可信的 HTTPS 接口地址，不含账号、查询参数或片段。')
  if(!/^https:\/\/[^/]/i.test(base)||/[\s\\?#@%]/.test(base)||base.length>512)throw invalid
  let url:URL
  try{url=new URL(base)}catch{throw invalid}
  if(url.username||url.password||!url.hostname||url.port==='0')throw invalid
  const path=url.pathname.replace(/\/+$/,'').replace(/\/chat\/completions$/,'')
  return url.origin+path+'/chat/completions'
}

function validate(provider:Provider,model:string,base:string,key:string){
  if(!Object.hasOwn(providers,provider))throw new Error('请选择翻译服务。')
  const endpoint=endpointFor(provider==='custom'?base.trim():providers[provider].base)
  model=model.trim()
  key=key.trim()
  if(!/^[!-~]{5,512}$/.test(key))throw new Error('请检查 API Key 是否完整，且不含空格。')
  if(!model || model.length>160 || /[\s?#\\@]/.test(model))throw new Error('请填写服务商提供的模型 ID。')
  if(model.includes(key)||endpoint.includes(key) || /(?:^|\/)sk-[\w-]{10,}/i.test(model+'/' +endpoint))
    throw new Error('请仅在 API Key 一栏填写密钥。')
  return {provider,endpoint,model,key}
}

// Store the entire connection together, outside the project database. This protects
// against plaintext exports, not scripts running under the same browser origin.
type Stored={secret:CryptoKey;iv:Uint8Array<ArrayBuffer>;data:ArrayBuffer}
const slot=import.meta.env.BASE_URL
async function access<T>(mode:IDBTransactionMode,operation:(store:IDBObjectStore)=>IDBRequest<T>){
  const db=await new Promise<IDBDatabase>((resolve,reject)=>{
    const req=indexedDB.open('framelingo-settings',1)
    req.onupgradeneeded=()=>req.result.createObjectStore('connections')
    req.onsuccess=()=>resolve(req.result)
    req.onerror=()=>reject(req.error)
  })
  try{
    return await new Promise<T>((resolve,reject)=>{
      const tx=db.transaction('connections',mode)
      const req=operation(tx.objectStore('connections'))
      tx.oncomplete=()=>resolve(req.result)
      tx.onabort=()=>reject(tx.error)
    })
  }finally{db.close()}
}

export async function configure(provider:Provider,model:string,base:string,key:string){
  const connection=validate(provider,model,base,key)
  try{
    const secret=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
    const iv=crypto.getRandomValues(new Uint8Array(12))
    const payload=JSON.stringify({...connection,revision:crypto.randomUUID()})
    const data=await crypto.subtle.encrypt({name:'AES-GCM',iv},secret,new TextEncoder().encode(payload))
    await access('readwrite',store=>store.put({secret,iv,data},slot))
  }catch{throw new Error('无法保存密钥，请检查浏览器的站点存储权限。')}
}

export async function clearConnection(){
  try{await access('readwrite',store=>store.delete(slot))}
  catch{throw new Error('未能清除密钥，请重试或检查站点存储权限。')}
}

export async function readConnection(){
  const saved:Stored|undefined=await access('readonly',store=>store.get(slot))
  if(!saved)return
  const bytes=await crypto.subtle.decrypt({name:'AES-GCM',iv:saved.iv},saved.secret,saved.data)
  const {provider,model,endpoint,key,revision}=JSON.parse(new TextDecoder().decode(bytes))
  const connection=validate(provider,model,endpoint,key)
  if(typeof revision!=='string'||connection.endpoint!==endpoint)throw new Error('翻译配置无效。')
  return {...connection,revision}
}
