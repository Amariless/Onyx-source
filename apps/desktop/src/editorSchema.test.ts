import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { getSchema } from '@tiptap/core'
import { describe, expect, it } from 'vitest'
import { openMarkdown, serializeMarkdown, type OnyxDoc } from '@onyx/format'
import { editorExtensions } from './editorExtensions'

/**
 * El esquema REAL del editor debe conservar todo lo que el parser produce:
 * cargar una nota en el editor y guardarla sin tocarla deja el archivo
 * idéntico. Si una extensión olvida declarar un atributo, este test lo pilla.
 */
const FIXTURES = join(__dirname, '..', '..', '..', 'packages', 'format', 'fixtures', 'vault')
const schema = getSchema(editorExtensions('es'))

function bodyOf(raw: string): string {
  const m = /^---\r?\n[\s\S]*?\r?\n---\r?\n(?:\r?\n)*/.exec(raw)
  return m ? raw.slice(m[0].length) : raw
}

describe('esquema del editor', () => {
  for (const name of readdirSync(FIXTURES).filter((f) => f.endsWith('.md'))) {
    it(`${name}: editor → disco sin cambios`, () => {
      const md = bodyOf(readFileSync(join(FIXTURES, name), 'utf8'))
      const { doc, source } = openMarkdown(md)
      const node = schema.nodeFromJSON(doc)
      node.check() // contenido válido según el esquema
      const back = node.toJSON() as OnyxDoc
      expect(serializeMarkdown(back, source)).toBe(md)
      // y también reescrito desde cero significa lo mismo
      expect(openMarkdown(serializeMarkdown(back)).doc).toEqual(openMarkdown(serializeMarkdown(doc)).doc)
    })
  }
})
