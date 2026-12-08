import { beforeAll, describe, expect, it } from 'vitest'
import { createLowlight } from 'lowlight'
import { grammars } from './codeGrammars'
import { ensureLanguages, lowlight } from './codeLanguages'

beforeAll(() => ensureLanguages())

const classes = (tree: unknown): string[] => {
  const out: string[] = []
  const walk = (n: { properties?: { className?: string[] }; children?: unknown[]; value?: string }) => {
    if (n.properties?.className) out.push(`${n.properties.className.join('.')}:${(n.children?.[0] as { value?: string })?.value ?? ''}`)
    for (const c of n.children ?? []) walk(c as never)
  }
  walk(tree as never)
  return out
}

describe('resaltado de código', () => {
  it('marca llamadas, propiedades y operadores fuera de cadenas y comentarios', () => {
    const got = classes(lowlight.highlight('python', 'total = suma(a, b) # suma(x)\nprint(obj.valor)'))
    expect(got).toContain('hljs-title.function_.is-call:suma')
    expect(got).toContain('hljs-property:valor')
    expect(got).toContain('hljs-operator:=')
    // dentro del comentario no
    expect(got.filter((c) => c.endsWith(':suma'))).toHaveLength(1)
  })
  it('deja el texto de Markdown como está', () => {
    const got = classes(lowlight.highlight('markdown', 'hola (mundo)'))
    expect(got.some((c) => c.includes('punctuation'))).toBe(false)
  })
  it('la lista de lenguajes es la de las gramáticas que se cargan', () => {
    expect([...lowlight.listLanguages()].sort()).toEqual(createLowlight(grammars).listLanguages().sort())
  })
})
