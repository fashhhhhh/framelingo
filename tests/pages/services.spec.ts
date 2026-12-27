import {openFixture} from '../sample'
import {test,expect,type Page} from '@playwright/test'

const button=(p:Page,name:string)=>p.getByRole('button',{name,exact:true})
const secret='synthetic-key-for-service-tests'
const input=(page:Page)=>page.getByLabel(/API Key$/)
const service=(page:Page)=>page.getByLabel('翻译服务',{exact:true})

test.beforeEach(async({page})=>{
  await page.goto('./')
  await expect(button(page,'导入视频 / 字幕')).toBeVisible()
})

test('home keeps projects and the assistant behind separate entries',async({page})=>{
  await expect(button(page,'打开内置项目')).toHaveCount(0)
  await expect(page.getByRole('heading',{name:'使用说明'})).toBeVisible()
  await expect(page.locator('.hub-links button')).toHaveText(['剪辑助手','项目库'])
  await expect(page.locator('body')).not.toContainText(/使用指南|模型状态|检查数字差异|回收站/)
  await button(page,'项目库').click()
  await expect(page.locator('.no-results')).toContainText('暂无项目')
  await button(page,'返回首页').click()
  await button(page,'剪辑助手').click()
  await expect(page.locator('.assistant-launcher')).toContainText('请先导入')
  await expect(button(page,'检查数字差异')).toHaveCount(0)
  await expect(page.locator('.project-manager')).toHaveCount(0)
})

for (const [id,model,endpoint] of [
  ['qwen','qwen-plus','https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions'],
  ['kimi','kimi-k3.1-pro','https://api.moonshot.cn/v1/chat/completions'],
  ['custom','custom/test-v2','https://translate.example/v1/chat/completions'],
]){
  test(id+' uses only its approved endpoint and model and never sends a preset-specific option',async({page})=>{
    const requests:string[]=[]
    await page.route('**/chat/completions',async route=>{
      const r=route.request()
      requests.push(r.url())
      expect(r.headers().authorization).toBe('Bearer '+secret)
      expect(Object.keys(r.postDataJSON()).sort()).toEqual(['messages','model'])
      expect(r.postDataJSON().model).toBe(model)
      await route.fulfill({json:{choices:[{finish_reason:'stop',message:{content:JSON.stringify({id:6,ja:'候補です。'})}}]}})
    })
    await openFixture(page)
    await button(page,'AI 翻译').click()
    await input(page).fill('draft-for-first-provider')
    await service(page).selectOption(id)
    await expect(input(page)).toHaveValue('')
    if(id==='custom'){
      await page.getByLabel('接口地址',{exact:true}).fill(endpoint+'/')
      await page.getByLabel('模型 ID').fill(model)
    }
    await expect(page.getByLabel('模型 ID')).toHaveValue(model)
    await input(page).fill(secret)
    await button(page,'保存密钥').click()
    await expect(page.locator('.current-service')).toContainText(endpoint)
    await expect(page.locator('.save.saved')).toBeVisible()
    await page.reload()
    await button(page,'单句重译').click()
    await button(page,'预览发送内容').click()
    await expect(page.locator('.current-service')).toContainText(model)
    await expect(page.locator('.current-service')).toContainText(endpoint)
    await expect(page.locator('dialog')).not.toContainText(secret)
    expect(requests).toEqual([])
    await button(page,'确认发送 1 句').click()
    await expect(page.locator('.choice.new')).toContainText('候補です。')
    await button(page,'采用并锁定').click()
    await expect(page.locator('.save.saved')).toBeVisible()
    expect(requests).toEqual([endpoint])
    await button(page,'项目工具').click()
    await button(page,'调用记录 1').click()
    await expect(page.locator('.attempts')).toContainText(new URL(endpoint).hostname)
    await expect(page.locator('.attempts')).toContainText(model)
    expect(JSON.stringify(await page.context().storageState({indexedDB:true}))).not.toContain(secret)
    await button(page,'关闭').click()
    await button(page,'AI 翻译').click()
    await button(page,'清除密钥').click()
    await expect(input(page)).toHaveValue('')
    await button(page,'预览发送内容').click()
    await expect(button(page,'确认发送 1 句')).toBeDisabled()
  })
}

test('a connection error is explained directly instead of resending the whole batch',async({page})=>{
  let calls=0
  await page.route('**/chat/completions',async route=>{calls++;await route.abort('failed')})
  await button(page,'导入视频 / 字幕').click()
  await page.getByLabel('选择中文 SRT').setInputFiles('examples/中文练习.srt')
  await button(page,'进入校对').click()
  await button(page,'AI 翻译').click()
  await service(page).selectOption('qwen')
  await input(page).fill(secret)
  await button(page,'保存密钥').click()
  await expect(button(page,'清除密钥')).toBeVisible()
  await button(page,'预览发送内容').click()
  await expect(page.locator('dialog')).toContainText('整片翻译 · 6 句 · 1 批')
  await button(page,'确认翻译 6 句').click()
  await expect(page.locator('.job-bar')).toContainText('跨域设置')
  expect(calls).toBe(1)
  await expect(page.locator('.translation textarea')).toHaveValue('')
})

test('custom endpoint rejects insecure or ambiguous addresses, always clears secrets after an address change',async({page})=>{
  await page.setViewportSize({width:360,height:800})
  await openFixture(page)
  await button(page,'AI 翻译').click()
  await service(page).selectOption('custom')
  await page.getByLabel('模型 ID').fill('sample-v1')
  for(const invalid of ['http://example.com/v1','https://user@example.com/v1','https://example.com/?api_key=test','https://example.com/v1#x']){
    await page.getByLabel('接口地址',{exact:true}).fill(invalid)
    await expect(input(page)).toHaveValue('')
    await input(page).fill(secret)
    await button(page,'保存密钥').click()
    await expect(page.getByRole('alert')).toContainText('HTTPS')
  }
  await page.getByLabel('接口地址',{exact:true}).fill('https://my-service.example/v1/')
  await input(page).fill(secret)
  await button(page,'保存密钥').click()
  await expect(page.locator('.current-service')).toContainText('https://my-service.example/v1/chat/completions')
  expect(await page.locator('dialog').evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true)
  await page.reload()
  await button(page,'剪辑助手').click()
  await button(page,'助手模型设置').click()
  await expect(page.locator('.current-service')).toContainText('https://my-service.example/v1/chat/completions')
  await button(page,'清除密钥').click()
  await expect(input(page)).toHaveValue('')
})

test('replacing a saved key in another tab invalidates a pending approval',async({page,context})=>{
  let calls=0
  await page.route('**/chat/completions',async route=>{calls++;await route.abort()})
  await openFixture(page)
  await expect(page.locator('.save.saved')).toBeVisible()
  await button(page,'单句重译').click()
  await input(page).fill(secret)
  await button(page,'保存密钥').click()
  await expect(button(page,'清除密钥')).toBeVisible()
  await button(page,'预览发送内容').click()
  const other=await context.newPage()
  await other.goto(page.url())
  await button(other,'AI 翻译').click()
  await button(other,'清除密钥').click()
  await input(other).fill('synthetic-replacement-key')
  await button(other,'保存密钥').click()
  await expect(button(other,'清除密钥')).toBeVisible()
  await other.close()
  await button(page,'确认发送 1 句').click()
  await expect(page.locator('.job-bar')).toContainText('模型配置发生变化')
  expect(calls).toBe(0)
})

test('storage failure is visible and does not activate an unsaved key',async({page})=>{
  await openFixture(page)
  await expect(page.locator('.save.saved')).toBeVisible()
  await page.evaluate(()=>{
    const open=indexedDB.open.bind(indexedDB)
    indexedDB.open=(name,version)=>{
      if(name==='framelingo-settings')throw new Error('Storage disabled')
      return open(name,version)
    }
  })
  await button(page,'单句重译').click()
  await input(page).fill(secret)
  await button(page,'保存密钥').click()
  await expect(page.locator('.connection-form')).toContainText('无法保存密钥')
  await expect(button(page,'清除密钥')).toHaveCount(0)
  await button(page,'预览发送内容').click()
  await expect(button(page,'确认发送 1 句')).toBeDisabled()
})
