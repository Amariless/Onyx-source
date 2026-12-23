import { beforeEach, expect, it, vi } from 'vitest'

const bundle = vi.fn()
vi.mock('@tauri-apps/api/app', () => ({ BundleType: { Deb: 'deb', Rpm: 'rpm', AppImage: 'appimage' }, getBundleType: () => bundle(), getVersion: async () => '0.4.0' }))
vi.mock('@tauri-apps/plugin-process', () => ({ relaunch: vi.fn() }))
vi.mock('@tauri-apps/plugin-updater', () => ({ check: async () => ({ version: '0.5.0', body: 'News' }) }))
vi.mock('./api', () => ({ api: {} }))
vi.mock('./platform', () => ({ isMobile: () => false }))

import { canInstall, findNewVersion } from './updater'

beforeEach(() => {
  vi.stubGlobal('window', {})
  bundle.mockReset()
})

it.each(['deb', 'rpm'])('instalada con .%s: avisa, pero no intenta instalarla', async (type) => {
  bundle.mockResolvedValue(type)
  const found = await findNewVersion()
  expect(found?.version).toBe('0.5.0')
  expect(canInstall(found!)).toBe(false)
})

it('AppImage o Windows: se instala sola', async () => {
  bundle.mockResolvedValue('appimage')
  expect(canInstall((await findNewVersion())!)).toBe(true)
  bundle.mockRejectedValue(new Error('sin dato'))
  expect(canInstall((await findNewVersion())!)).toBe(true)
})
