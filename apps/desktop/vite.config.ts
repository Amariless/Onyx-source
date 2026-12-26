import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { iconPacks } from './build/iconPacks'

/**
 * KaTeX declara cada fuente en woff2, woff y ttf; los webview de Onyx leen
 * woff2, así que las otras dos (unos 800 KB) solo engordaban el paquete.
 */
function katexWoff2Only(): Plugin {
  return {
    name: 'onyx-katex-woff2',
    enforce: 'pre',
    transform(code, id) {
      if (!/katex[\\/]dist[\\/]katex(\.min)?\.css/.test(id)) return
      return code.replace(/,url\(fonts\/[^)]+\.woff\) format\("woff"\),url\(fonts\/[^)]+\.ttf\) format\("truetype"\)/g, '')
    },
  }
}

export default defineConfig({
  plugins: [react(), iconPacks(), katexWoff2Only()],
  clearScreen: false,
  server: {
    port: 5173,
    strictPort: true,
  },
  build: {
    target: 'es2022',
    // los mapas (unos 25 MB) irían dentro del ejecutable: solo si se piden
    // (ONYX_SOURCEMAP=1) para depurar una build
    sourcemap: process.env.ONYX_SOURCEMAP === '1',
  },
})
