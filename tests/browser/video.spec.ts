import {test,expect,type Page} from '@playwright/test'
import {readFile} from 'node:fs/promises'

const btn=(p:Page,name:string)=>p.getByRole('button',{name,exact:true})
const videoButton='导出 MP4'

test.beforeEach(async ({page})=>{
  await page.goto('/')
  await page.getByRole('button',{name:'打开内置项目',exact:true}).click()
  await expect(page.locator('.save.saved')).toBeVisible()
  await expect(page.locator('video')).toHaveJSProperty('readyState',4)
})

test('sample export preview changes language, moves to adjacent cues, downloads a real silent MP4',async({page})=>{
  const external:string[]=[]
  page.on('request',r=>{if((/^https?:/.test(r.url()) && !r.url().startsWith('http://127.0.0.1:18765/'))||r.url().endsWith('/run'))external.push(r.url())})
  await btn(page,'导出').click()
  const preview=page.getByAltText('字幕合成预览')
  await expect(btn(page,videoButton)).toBeEnabled()
  expect(await preview.evaluate((el:HTMLImageElement)=>el.naturalWidth)).toBeGreaterThan(0)
  const initial=await preview.getAttribute('src')
  await btn(page,'暖黄').click()
  await btn(page,'顶部').click()
  await page.getByRole('switch').click()
  await expect(btn(page,videoButton)).toBeEnabled()
  expect(await preview.getAttribute('src')).not.toBe(initial)
  await btn(page,'日语单语').click()
  await expect(btn(page,videoButton)).toBeEnabled()
  expect(await preview.getAttribute('src')).not.toBe(initial)
  await btn(page,'预览下一句').click()
  await expect(page.locator('.export-caption')).toContainText('7 / 18')
  await btn(page,'预览上一句').click()
  await expect(btn(page,videoButton)).toBeEnabled()
  const event=page.waitForEvent('download')
  await btn(page,videoButton).click()
  const file=await event
  expect(file.suggestedFilename()).toBe('手冲咖啡入门.ja.mp4')
  const bytes=await readFile(await file.path())
  expect(bytes.subarray(4,8).toString()).toBe('ftyp')
  expect(external).toEqual([])
})

test('cancel during encode, retry and close without a late download',async({page})=>{
  let downloads=0
  page.on('download',()=>downloads++)
  await btn(page,'导出').click()
  await btn(page,videoButton).click()
  await expect(page.locator('.render-progress b')).toHaveText('合成视频')
  const deletion=page.waitForResponse(r=>r.request().method()==='DELETE' && r.url().includes('/api/video/jobs/'))
  await btn(page,'取消导出').click()
  expect((await deletion).status()).toBe(200)
  await expect(btn(page,videoButton)).toBeEnabled()
  await btn(page,videoButton).click()
  await expect(page.locator('.render-progress b')).toHaveText('合成视频')
  const ended=page.waitForResponse(r=>r.request().method()==='DELETE' && r.url().includes('/api/video/jobs/'))
  await page.keyboard.press('Escape')
  expect((await ended).status()).toBe(200)
  await expect(page.locator('dialog')).toHaveCount(0)
  expect(downloads).toBe(0)
})

test('SRT only, relink inside export on a narrow screen, then locate a timing conflict',async({page})=>{
  await btn(page,'导入视频 / 字幕').click()
  await page.getByLabel('选择中文 SRT').setInputFiles({name:'example.srt',mimeType:'text/plain',
    buffer:Buffer.from('1\n00:00:00,200 --> 00:01:25,220\n超出视频。')})
  await btn(page,'进入校对').click()
  await page.locator('.translation textarea').fill('テスト。')
  await page.setViewportSize({width:390,height:844})
  await btn(page,'导出').click()
  await expect(btn(page,'SRT 字幕')).toHaveAttribute('aria-pressed','true')
  await btn(page,'MP4 视频').click()
  await expect(btn(page,videoButton)).toBeDisabled()
  await page.getByLabel('选择导出原片').setInputFiles('public/demo.mp4')
  await expect(page.locator('.export-result')).toContainText('超出原片时长')
  expect(await page.locator('dialog').evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true)
  await btn(page,'定位第 1 句').click()
  await expect(page.locator('article.selected')).toContainText('超出视频')
})
