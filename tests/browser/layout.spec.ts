import { expect, test } from '@playwright/test'

for (const [width,height,scale] of [[1440,900,1],[1280,720,1],[1024,576,1.25],[390,844,1]]) {
  test('layout ' + width, async ({browser,baseURL})=>{
    const page=await browser.newPage({viewport:{width,height},deviceScaleFactor:scale,baseURL})
    const errors:string[]=[]
    page.on('pageerror',e=>errors.push(e.message))
    await page.goto('/')
    await page.getByRole('button',{name:'打开内置项目',exact:true}).click()
    await expect(page.locator('.save.saved')).toBeVisible()
    await expect(page.locator('video')).toHaveJSProperty('readyState',4)
    await expect(page.locator('.sub-overlay')).toContainText('20秒')
    await page.screenshot({path:'tmp/layout-'+width+'.png',fullPage:true})
    expect(await page.evaluate(()=>document.body.scrollWidth<=innerWidth)).toBe(true)
    expect(errors).toEqual([])
    await page.close()
  })
}
