import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './tests/translation', workers: 1, reporter:'list', timeout:30000,
  use: { baseURL:'http://127.0.0.1:18766',channel:'msedge',viewport:{width:1440,height:900} },
  webServer: {
    command: '.venv\\Scripts\\python.exe -m tests.fixture_server',
    url:'http://127.0.0.1:18766/api/health',
    env:{FRAMELINGO_DATA:'tmp/translation-tests/'+Date.now()},
  },
})
