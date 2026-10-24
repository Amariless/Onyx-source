import { describe, expect, it } from 'vitest'
import { localPaths } from './components/NoteEditor'

describe('rutas pegadas o soltadas', () => {
  it('reconoce file:// y rutas absolutas con extensión', () => {
    expect(localPaths('file:///home/a/Im%C3%A1genes/x.png\r\n')).toEqual(['file:///home/a/Im%C3%A1genes/x.png'])
    expect(localPaths('/home/user/Imágenes/Captura de pantalla 2025-08-15 035208.png')).toHaveLength(1)
    expect(localPaths('C:\\Users\\a\\doc.pdf')).toHaveLength(1)
  })
  it('deja el texto normal como texto', () => {
    expect(localPaths('hola /mundo')).toEqual([])
    expect(localPaths('/ruta/sin/extension')).toEqual([])
    expect(localPaths('una línea\n/home/a/x.png')).toEqual([])
  })
})
