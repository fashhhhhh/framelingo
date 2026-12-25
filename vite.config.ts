import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig(({mode})=>({
  plugins: [react(),{
    name:'frame-pages-policy',
    transformIndexHtml(){
      if(mode!=='pages')return []
      return [{tag:'meta',attrs:{'http-equiv':'Content-Security-Policy',
        content:"default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; connect-src 'self' blob: https://api.deepseek.com; img-src 'self' data: blob:; media-src 'self' blob:; base-uri 'none'; object-src 'none'; form-action 'none'"},injectTo:'head-prepend'}]
    },
  }],
  base:mode==='pages'?'/framelingo/':'/',
  build:{outDir:mode==='pages'?'web-dist':'dist', target:'es2022'},
  worker:{format:'es'},
  server: { port: 5173, strictPort: true, proxy: { '/api': 'http://127.0.0.1:8765' } },
}))
