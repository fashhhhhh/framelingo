import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './tests/browser', workers: 1, reporter:'list', timeout: 30000,
  use: { baseURL: 'http://127.0.0.1:18765', channel: 'msedge', viewport:{width:1440,height:900} },
  webServer: {
    command: '.venv\\Scripts\\python.exe launch.py --port 18765 --no-browser',
    url: 'http://127.0.0.1:18765/api/health',
    env:{FRAMELINGO_DATA:'tmp/browser-tests/'+Date.now(), FRAMELINGO_TEST_MODE:'offline'},
  },
})
