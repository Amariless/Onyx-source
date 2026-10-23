import { useCallback, useEffect, useState } from 'react'
import type { Backlink, MentionHit } from '@onyx/format'
import type { I18nKey } from '@onyx/i18n'
import { api } from '../api'

interface Props {
  path: string
  /** Cambia cuando el vault cambió (hay que volver a pedir los datos) */
  seq: number
  onOpen: (path: string) => void
  /** Tras enlazar una mención: otra nota cambió en disco */
  onChanged: () => void
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

/**
 * Referencias de la nota, como en Notion: bajo el título, "N enlaces" que se
 * despliega con las notas que enlazan aquí (y la línea donde lo hacen) y las
 * menciones del título sin enlazar, que se pueden convertir en `[[enlace]]`.
 */
export function LinkedRefs({ path, seq, onOpen, onChanged, tr }: Props) {
  const [links, setLinks] = useState<Backlink[]>([])
  const [mentions, setMentions] = useState<MentionHit[] | null>(null)
  const [open, setOpen] = useState(false)
  const [showMentions, setShowMentions] = useState(false)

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
    if (showMentions) void loadMentions()
  }, [showMentions, loadMentions, seq])

  const count = links.length
  const linkOne = async (m: MentionHit) => {
    try {
      await api.linkMention(m, path)
    } finally {
      await Promise.all([load(), loadMentions()])
      onChanged()
    }
  }

  return (
    <section className={`refs ${open ? 'is-open' : ''}`}>
      <button type="button" className="refs-toggle" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="refs-icon">↙</span>
        {count === 0 ? tr('refs.none') : count === 1 ? tr('refs.one') : tr('refs.count', { n: count })}
      </button>
      {open ? (
        <div className="refs-body">
          {links.map((b) => (
            <div key={b.path} className="refs-item">
              <button type="button" className="refs-note" onClick={() => onOpen(b.path)}>
                📄 {b.title}
              </button>
              {b.lines.map((l) =>
                l.context ? (
                  <p key={l.line} className="refs-context">
                    {l.context}
                  </p>
                ) : null,
              )}
            </div>
          ))}
          <button type="button" className="refs-mentions-toggle" onClick={() => setShowMentions(!showMentions)}>
            {showMentions ? '▾' : '▸'} {tr('refs.mentions')}
            {mentions ? ` (${mentions.length})` : ''}
          </button>
          {showMentions ? (
            mentions === null ? (
              <p className="refs-empty">…</p>
            ) : mentions.length === 0 ? (
              <p className="refs-empty">{tr('refs.noMentions')}</p>
            ) : (
              mentions.map((m) => (
                <div key={`${m.path}:${m.start}`} className="refs-item">
                  <div className="refs-mention-row">
                    <button type="button" className="refs-note" onClick={() => onOpen(m.path)}>
                      📄 {m.title}
                    </button>
                    <button type="button" className="btn-ghost btn-small" onClick={() => void linkOne(m)}>
                      {tr('refs.link')}
                    </button>
                  </div>
                  <p className="refs-context">{m.context}</p>
                </div>
              ))
            )
          ) : null}
        </div>
      ) : null}
    </section>
  )
}
