import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowUpLeft, ChevronDown, ChevronRight, FileText, Link2 } from 'lucide-react'
import { stripTaskSigns, type Backlink, type MentionHit } from '@onyx/format'
import type { I18nKey } from '@onyx/i18n'
import { api } from '../api'
import { PageGlyph, type PageIconData } from '../icons'

interface Props {
  path: string
  /** Cambia cuando el vault cambió (hay que volver a pedir los datos) */
  seq: number
  icons: ReadonlyMap<string, PageIconData>
  /** Sube cuando se pide ver las menciones (menú de la página) */
  showMentionsSeq: number
  onOpen: (path: string) => void
  /** Tras enlazar una mención: otra nota cambió en disco */
  onChanged: () => void
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

/**
 * Al pie de la página: las páginas que enlazan a esta con `[[…]]` (y la línea
 * donde lo hacen), y las que escriben su título sin enlazarlo, que se pueden
 * convertir en enlace con un clic. Sin enlaces, no ocupa sitio.
 */
export function LinkedRefs({ path, seq, icons, showMentionsSeq, onOpen, onChanged, tr }: Props) {
  const [links, setLinks] = useState<Backlink[]>([])
  const [mentions, setMentions] = useState<MentionHit[] | null>(null)
  const [open, setOpen] = useState(true)
  const [showMentions, setShowMentions] = useState(false)
  const ref = useRef<HTMLElement>(null)

  const load = useCallback(async () => {
    try {
      setLinks(await api.backlinks(path))
    } catch {
      setLinks([])
    }
  }, [path])

  const loadMentions = useCallback(async () => {
    try {
      setMentions(await api.unlinkedMentions(path))
    } catch {
      setMentions([])
    }
  }, [path])

  useEffect(() => {
    void load()
  }, [load, seq])

  useEffect(() => {
    setMentions(null)
    setShowMentions(false)
  }, [path])

  useEffect(() => {
    if (showMentionsSeq === 0) return
    setShowMentions(true)
    window.setTimeout(() => ref.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50)
  }, [showMentionsSeq])

  useEffect(() => {
    if (showMentions) void loadMentions()
  }, [showMentions, loadMentions, seq])

  const linkOne = async (m: MentionHit) => {
    try {
      await api.linkMention(m, path)
    } finally {
      await Promise.all([load(), loadMentions()])
      onChanged()
    }
  }

  if (links.length === 0 && !showMentions) return null

  return (
    <section className="refs" ref={ref}>
      {links.length > 0 ? (
        <>
          <button type="button" className="refs-head" onClick={() => setOpen(!open)} aria-expanded={open}>
            {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            <ArrowUpLeft size={14} />
            {links.length === 1 ? tr('refs.one') : tr('refs.count', { n: links.length })}
          </button>
          {open ? (
            <div className="refs-body">
              {links.map((b) => (
                <div key={b.path} className="refs-item">
                  <button type="button" className="refs-note" onClick={() => onOpen(b.path)}>
                    <PageGlyph icon={icons.get(b.path)} fallback={FileText} size={15} /> {b.title}
                  </button>
                  {b.lines.map((l) =>
                    l.context ? (
                      <p key={l.line} className="refs-context">
                        {stripTaskSigns(l.context)}
                      </p>
                    ) : null,
                  )}
                </div>
              ))}
            </div>
          ) : null}
        </>
      ) : null}
      <button type="button" className="refs-head refs-mentions" onClick={() => setShowMentions(!showMentions)} aria-expanded={showMentions}>
        {showMentions ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        <Link2 size={14} />
        {tr('refs.mentions')}
        {mentions ? <span className="sb-count">{mentions.length}</span> : null}
      </button>
      {showMentions ? (
        <div className="refs-body">
          {mentions === null ? <p className="refs-empty">…</p> : null}
          {mentions?.length === 0 ? <p className="refs-empty">{tr('refs.noMentions')}</p> : null}
          {mentions?.map((m) => (
            <div key={`${m.path}:${m.start}`} className="refs-item">
              <div className="refs-mention-row">
                <button type="button" className="refs-note" onClick={() => onOpen(m.path)}>
                  <PageGlyph icon={icons.get(m.path)} fallback={FileText} size={15} /> {m.title}
                </button>
                <button type="button" className="btn-ghost btn-small" onClick={() => void linkOne(m)}>
                  {tr('refs.link')}
                </button>
              </div>
              <p className="refs-context">{stripTaskSigns(m.context)}</p>
            </div>
          ))}
        </div>
      ) : null}
    </section>
  )
}
