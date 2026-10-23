import { useCallback, useEffect, useState } from 'react'
import { ArrowUpLeft, FileText, Link2 } from 'lucide-react'
import { stripTaskSigns, type Backlink, type MentionHit } from '@onyx/format'
import type { I18nKey } from '@onyx/i18n'
import { api } from '../api'
import { PageGlyph, type PageIconData } from '../icons'
import { useOutsideClose } from './popover'

interface Props {
  path: string
  /** Páginas que enlazan aquí (las pide la app para el contador del botón) */
  links: Backlink[]
  anchor: DOMRect
  icons: ReadonlyMap<string, PageIconData>
  onOpen: (path: string) => void
  /** Tras enlazar una mención: otra nota cambió en disco */
  onChanged: () => void
  onClose: () => void
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

/**
 * Desplegable «Enlaces» de la barra superior: las páginas que enlazan a esta
 * (con la línea donde lo hacen) y, aparte, las que escriben su título sin
 * enlazarlo, que se convierten en enlace con un clic. No ocupa sitio en la página.
 */
export function LinksMenu({ path, links, anchor, icons, onOpen, onChanged, onClose, tr }: Props) {
  const [mentions, setMentions] = useState<MentionHit[] | null>(null)
  const ref = useOutsideClose<HTMLDivElement>(onClose)

  const loadMentions = useCallback(async () => {
    try {
      setMentions(await api.unlinkedMentions(path))
    } catch {
      setMentions([])
    }
  }, [path])
  useEffect(() => {
    void loadMentions()
  }, [loadMentions])

  const linkOne = async (m: MentionHit) => {
    try {
      await api.linkMention(m, path)
    } finally {
      await loadMentions()
      onChanged()
    }
  }

  const open = (p: string) => {
    onClose()
    onOpen(p)
  }

  return (
    <div
      ref={ref}
      className="context-menu links-menu"
      style={{ top: anchor.bottom + 6, right: Math.max(8, window.innerWidth - anchor.right) }}
      role="dialog"
      aria-label={tr('refs.title')}
    >
      <div className="menu-label">
        <ArrowUpLeft size={13} /> {links.length === 1 ? tr('refs.one') : tr('refs.count', { n: links.length })}
      </div>
      {links.length === 0 ? <p className="refs-empty">{tr('refs.none')}</p> : null}
      {links.map((b) => (
        <div key={b.path} className="links-item">
          <button type="button" className="links-note" onClick={() => open(b.path)}>
            <PageGlyph icon={icons.get(b.path)} fallback={FileText} size={15} /> {b.title}
          </button>
          {b.lines.map((l) =>
            l.context ? (
              <p key={l.line} className="links-context">
                {stripTaskSigns(l.context)}
              </p>
            ) : null,
          )}
        </div>
      ))}
      <div className="context-sep" />
      <div className="menu-label" title={tr('refs.mentionsHint')}>
        <Link2 size={13} /> {tr('refs.mentions')}
        {mentions ? <span className="sb-count">{mentions.length}</span> : null}
      </div>
      {mentions === null ? <span className="q-loading" /> : null}
      {mentions?.length === 0 ? <p className="refs-empty">{tr('refs.noMentions')}</p> : null}
      {mentions?.map((m) => (
        <div key={`${m.path}:${m.start}`} className="links-item">
          <div className="links-mention-row">
            <button type="button" className="links-note" onClick={() => open(m.path)}>
              <PageGlyph icon={icons.get(m.path)} fallback={FileText} size={15} /> {m.title}
            </button>
            <button type="button" className="btn-ghost btn-small" onClick={() => void linkOne(m)}>
              {tr('refs.link')}
            </button>
          </div>
          <p className="links-context">{stripTaskSigns(m.context)}</p>
        </div>
      ))}
    </div>
  )
}
