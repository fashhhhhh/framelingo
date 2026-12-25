import {defineConfig} from '@playwright/test'
const live=process.env.FRAME_PAGES_URL
const baseURL=live||'http://127.0.0.1:18767/framelingo/'
export default defineConfig({
  testDir:'tests/pages',workers:1,timeout:90000,expect:{timeout:12000},
  use:{baseURL,channel:process.env.CI?'chrome':'msedge',viewport:{width:1440,height:900}},
  webServer:live?undefined:{command:'npm run preview:pages',url:baseURL},
})
