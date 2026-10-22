import { describe, expect, it } from 'vitest'
import { fuzzyFilter, fuzzyScore, looksLikeMarkdown } from './fuzzy'

describe('búsqueda difusa', () => {
  it('encuentra por iniciales y sin acentos', () => {
    expect(fuzzyScore('pyonx', 'Proyecto Onyx')).not.toBeNull()
    expect(fuzzyScore('diseno', 'Diseño del editor')).not.toBeNull()
    expect(fuzzyScore('xyz', 'Proyecto Onyx')).toBeNull()
  })

  it('ordena: prefijo e inicio de palabra primero', () => {
    const notes = ['Recetas de cocina', 'Rust en el editor', 'Ideas Rust']
    expect(fuzzyFilter('rust', notes, (n) => n).map((h) => h.item)).toEqual(['Rust en el editor', 'Ideas Rust'])
    expect(fuzzyFilter('re', notes, (n) => n)[0].item).toBe('Recetas de cocina')
  })

  it('resalta la coincidencia contigua si existe', () => {
    expect(fuzzyScore('tema', 'Cambiar entre tema claro')?.positions).toEqual([14, 15, 16, 17])
  })

  it('sin consulta devuelve todo', () => {
    expect(fuzzyFilter('', ['a', 'b'], (n) => n)).toHaveLength(2)
  })
})

describe('detección de Markdown al pegar', () => {
  it('estructura → sí', () => {
    expect(looksLikeMarkdown('# Título\n\ntexto')).toBe(true)
    expect(looksLikeMarkdown('- uno\n- dos')).toBe(true)
    expect(looksLikeMarkdown('| a | b |\n|---|---|')).toBe(true)
    expect(looksLikeMarkdown('línea con **negrita**\ny otra')).toBe(true)
  })
  it('texto normal → no', () => {
    expect(looksLikeMarkdown('una frase cualquiera')).toBe(false)
    expect(looksLikeMarkdown('dos líneas\nnormales')).toBe(false)
    expect(looksLikeMarkdown('solo **negrita** en una línea')).toBe(false)
  })
})
