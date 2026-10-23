import { defineConfig, devices } from '@playwright/test'

/**
 * Pruebas de extremo a extremo de la interfaz sobre el backend simulado
 * (`dev/mock.html`): las mismas pantallas que la app, sin Tauri.
 */
export default defineConfig({
  testDir: 'e2e',
  testMatch: '**/*.e2e.ts',
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL: 'http://localhost:5174',
    viewport: { width: 1280, height: 800 },
    trace: 'retain-on-failure',
    // la interfaz sigue el idioma del sistema: las pruebas usan el español
    locale: 'es-ES',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 }, locale: 'es-ES' } }],
  webServer: {
    command: 'npx vite --port 5174 --strictPort',
    url: 'http://localhost:5174/dev/mock.html',
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
})
