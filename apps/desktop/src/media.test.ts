import { describe, expect, it } from 'vitest'
import { clampCrop, joinAlt, joinCrop, parseSize, snapWidth, splitAlt, splitCrop } from './media'

describe('tamaño y recorte de medios', () => {
  it('el tamaño va en el texto alternativo, como en Obsidian', () => {
    expect(splitAlt('foto|400')).toEqual({ label: 'foto', size: { width: 400 } })
    expect(splitAlt('a|b|600x300')).toEqual({ label: 'a|b', size: { width: 600, height: 300 } })
    expect(splitAlt('solo texto')).toEqual({ label: 'solo texto', size: {} })
    expect(joinAlt('foto', { width: 320.4 })).toBe('foto|320')
    expect(joinAlt('doc', { width: 700, height: 400 })).toBe('doc|700x400')
    expect(joinAlt('foto', {})).toBe('foto')
    expect(parseSize('800')).toEqual({ width: 800 })
    expect(parseSize('Mi leyenda')).toBeNull()
  })

  it('el recorte es un fragmento de la ruta y se puede quitar', () => {
    const src = joinCrop('img/foto.png', { x: 0.1, y: 0.05, w: 0.8, h: 0.9 })
    expect(src).toBe('img/foto.png#xywh=percent:10,5,80,90')
    expect(splitCrop(src)).toEqual({ path: 'img/foto.png', crop: { x: 0.1, y: 0.05, w: 0.8, h: 0.9 } })
    expect(joinCrop('foto.png', { x: 0, y: 0, w: 1, h: 1 })).toBe('foto.png')
    expect(splitCrop('foto%23.png')).toEqual({ path: 'foto%23.png', crop: null })
  })

  it('el recorte no se sale de la imagen y el ancho se pega al original', () => {
    expect(clampCrop({ x: 0.9, y: -0.2, w: 0.5, h: 0.01 })).toEqual({ x: 0.5, y: 0, w: 0.5, h: 0.05 })
    expect(snapWidth(590, [600, 720])).toBe(600)
    expect(snapWidth(650, [600, 720])).toBe(650)
  })
})
