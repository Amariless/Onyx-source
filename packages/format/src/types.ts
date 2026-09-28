/**
 * Nodo de un documento Onyx, compatible estructuralmente con el JSON de
 * TipTap/ProseMirror (por eso el editor puede consumirlo directamente).
 */
export interface DocNode {
  type: string
  attrs?: Record<string, unknown> | null
  content?: DocNode[]
  marks?: Mark[]
  text?: string
}

export interface Mark {
  type: string
  attrs?: Record<string, unknown> | null
}

export interface OnyxDoc {
  type: 'doc'
  content: DocNode[]
}

/**
 * Bloques extendidos de Onyx: se serializan en Markdown como bloques vallados
 * `​```onyx` con payload JSON, para que otras apps los muestren como código
 * (degradación elegante) sin perder información.
 */
export interface OnyxBlockAttrs {
  kind: string
  data?: unknown
  [extra: string]: unknown
}
