import {defineConfig} from 'vite'
import {readFileSync} from 'node:fs'
import tailwindcss from '@tailwindcss/vite'
export default defineConfig({
  plugins:[tailwindcss(),{name:'dataset-notices',generateBundle(){
    this.emitFile({type:'asset',fileName:'dataset-notices.txt',source:readFileSync(new URL('./DATASETS.md',import.meta.url),'utf8')})
  }}],
  esbuild:{jsx:'automatic'},
  // CSP allows same-origin fonts only, so never inline them as data: URIs.
  build:{assetsInlineLimit:(file)=>/\.(woff2?|ttf|otf)$/.test(file)?false:undefined,rollupOptions:{output:{manualChunks:{canvas:['react-force-graph-2d']}}}}
})
