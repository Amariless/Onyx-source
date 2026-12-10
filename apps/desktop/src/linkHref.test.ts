import { describe, expect, it } from 'vitest'
import { linkHref } from './linkHref'

describe('linkHref', () => {
  it('añade https:// a lo que parece un dominio', () => {
    expect(linkHref(' example.com ')).toBe('https://example.com')
    expect(linkHref('www.onyx.dev/docs?x=1')).toBe('https://www.onyx.dev/docs?x=1')
    expect(linkHref('localhost:3000')).toBe('localhost:3000')
  })
  it('deja lo demás como está', () => {
    expect(linkHref('https://a.com')).toBe('https://a.com')
    expect(linkHref('mailto:yo@a.com')).toBe('mailto:yo@a.com')
    expect(linkHref('#titulo')).toBe('#titulo')
    expect(linkHref('./otra.md')).toBe('./otra.md')
    expect(linkHref('notas de hoy')).toBe('notas de hoy')
    expect(linkHref('')).toBe('')
  })
})
