import { beforeAll, describe, expect, it } from 'vitest'

beforeAll(() => {
  // sin navegador: el sistema pide oscuro
  ;(globalThis as unknown as { window: unknown }).window = { matchMedia: () => ({ matches: false }) }
})

describe('tema «Colores del escritorio»', async () => {
  const { contrastRatio, desktopTheme } = await import('./appearance')

  it('usa los colores de KDE tal cual si se leen bien', () => {
    const t = desktopTheme({ bg: '#202326', surface: '#141618', text: '#fcfcfc', text_dim: '#a1a9b1', accent: '#3daee9' })
    expect(t.scheme).toBe('dark')
    expect(t.tokens['--onyx-bg']).toBe('#202326')
    expect(t.tokens['--onyx-surface']).toBe('#141618')
    expect(t.tokens['--onyx-text']).toBe('#fcfcfc')
    expect(t.tokens['--onyx-text-dim']).toBe('#a1a9b1')
    expect(t.tokens['--onyx-accent']).toBe('#3daee9')
  })

  it('el texto contrasta siempre 4,5:1 y el acento 3:1', () => {
    // texto gris sobre gris y acento amarillo pálido sobre blanco
    const t = desktopTheme({ bg: '#ffffff', surface: '#f0f0f0', text: '#aaaaaa', text_dim: '#dddddd', accent: '#ffee88' })
    expect(t.scheme).toBe('light')
    expect(contrastRatio(t.tokens['--onyx-text'], '#ffffff')).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(t.tokens['--onyx-text'], '#f0f0f0')).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(t.tokens['--onyx-text-dim'], '#ffffff')).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(t.tokens['--onyx-accent'], '#ffffff')).toBeGreaterThanOrEqual(3)
  })

  it('lo que falta sale de la paleta de Onyx (GNOME: solo acento y claro/oscuro)', () => {
    const t = desktopTheme({ scheme: 'light', accent: '#3584e4' })
    expect(t.scheme).toBe('light')
    expect(t.tokens['--onyx-bg']).toBe('#fafaf9')
    expect(t.tokens['--onyx-text']).toBe('#1b1b20')
    expect(t.tokens['--onyx-accent']).toBe('#3584e4')
    const none = desktopTheme(null)
    expect(none.scheme).toBe('dark')
    expect(none.tokens['--onyx-accent']).toBe('#8b7cf6')
  })

  it('manda el fondo: «oscuro» con fondo claro se ve claro', () => {
    expect(desktopTheme({ scheme: 'dark', bg: '#eff0f1' }).scheme).toBe('light')
  })
})
