import {defineConfig} from 'vite'
import {readFileSync} from 'node:fs'
export default defineConfig({
  plugins:[{name:'dataset-notices',generateBundle(){
    this.emitFile({type:'asset',fileName:'dataset-notices.txt',source:readFileSync(new URL('./DATASETS.md',import.meta.url),'utf8')})
  }}],
  esbuild:{jsx:'automatic'},
  build:{rollupOptions:{output:{manualChunks:{canvas:['react-force-graph-2d']}}}}
})
