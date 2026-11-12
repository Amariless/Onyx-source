import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { iconPacks } from './build/iconPacks'

export default defineConfig({
  plugins: [react(), iconPacks()],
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
