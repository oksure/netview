import {defineConfig} from 'vite'
export default defineConfig({
  esbuild:{jsx:'automatic'},
  build:{rollupOptions:{output:{manualChunks:{canvas:['react-force-graph-2d']}}}}
})
