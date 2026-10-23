import { useState } from 'react'
import { coerceProperty, emptyProperty, PROP_TYPES, propertyType, type PropType } from '@onyx/format'
import type { I18nKey } from '@onyx/i18n'
import { PropEditor } from './query/PropEditor'

const TYPE_ICON: Record<PropType, string> = {
  text: '≡',
  multitext: '☰',
  number: '#',
  checkbox: '☑',
  date: '📅',
  datetime: '🕒',
  tags: '🏷',
  aliases: '↪',
}

/** Claves que Onyx gestiona por su cuenta y no se muestran como propiedades. */
const HIDDEN = new Set(['kanban-plugin'])

interface Props {
  frontmatter: Record<string, unknown>
  types: Record<string, string>
  onChange: (next: Record<string, unknown>) => void
  onSetType: (key: string, type: PropType) => void
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

/**
 * Propiedades de la nota bajo el título (como Notion y Obsidian). Se guardan
 * en el frontmatter; cambiar una solo reescribe esa clave en disco.
 */
export function PropertiesPanel({ frontmatter, types, onChange, onSetType, tr }: Props) {
  const keys = Object.keys(frontmatter).filter((k) => !HIDDEN.has(k))
  const [open, setOpen] = useState(true)
  const [adding, setAdding] = useState(false)
  const [newKey, setNewKey] = useState('')
  const [menu, setMenu] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<{ key: string; value: string } | null>(null)

  const set = (key: string, value: unknown) => onChange({ ...frontmatter, [key]: value })
  const remove = (key: string) => {
    const next = { ...frontmatter }
    delete next[key]
    onChange(next)
  }
  const rename = (from: string, to: string) => {
    const name = to.trim()
    setRenaming(null)
    if (!name || name === from || name in frontmatter) return
    // la clave cambia de nombre en el mismo sitio
    onChange(Object.fromEntries(Object.entries(frontmatter).map(([k, v]) => (k === from ? [name, v] : [k, v]))))
  }
  const addKey = () => {
    const name = newKey.trim()
    setAdding(false)
    setNewKey('')
    if (!name || name in frontmatter) return
    set(name, emptyProperty(propertyType(name, '', types)))
  }

  if (keys.length === 0 && !adding) {
    return (
      <div className="props props-empty">
        <button type="button" className="props-add btn-ghost btn-small" onClick={() => setAdding(true)}>
          + {tr('props.add')}
        </button>
      </div>
    )
  }

  return (
    <div className="props" onClick={(e) => e.stopPropagation()}>
      {keys.length > 0 ? (
        <button type="button" className="props-toggle" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          {open ? '▾' : '▸'} {tr('props.title')} <span className="props-count">{keys.length}</span>
        </button>
      ) : null}
      {open || adding ? (
        <div className="props-rows">
          {keys.map((key) => {
            const type = propertyType(key, frontmatter[key], types)
            return (
              <div key={key} className="props-row">
                <div className="props-key">
                  <button
                    type="button"
                    className="props-type"
                    title={tr(`props.type.${type}` as I18nKey)}
                    onClick={() => setMenu(menu === key ? null : key)}
                  >
                    {TYPE_ICON[type]}
                  </button>
                  {renaming?.key === key ? (
                    <input
                      className="prop-input"
                      autoFocus
                      value={renaming.value}
                      onChange={(e) => setRenaming({ key, value: e.target.value })}
                      onBlur={() => rename(key, renaming.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') rename(key, renaming.value)
                        if (e.key === 'Escape') setRenaming(null)
                      }}
                    />
                  ) : (
                    <span className="props-name" onDoubleClick={() => setRenaming({ key, value: key })} title={key}>
                      {key}
                    </span>
                  )}
                  {menu === key ? (
                    <div className="props-menu" role="menu" onMouseLeave={() => setMenu(null)}>
                      <div className="props-menu-label">{tr('props.typeLabel')}</div>
                      {PROP_TYPES.filter((t) => t !== 'tags' && t !== 'aliases').map((t) => (
                        <button
                          key={t}
                          type="button"
                          role="menuitemradio"
                          aria-checked={t === type}
                          className={t === type ? 'is-active' : ''}
                          onClick={() => {
                            setMenu(null)
                            onSetType(key, t)
                            set(key, coerceProperty(frontmatter[key], t))
                          }}
                        >
                          <span>{TYPE_ICON[t]}</span> {tr(`props.type.${t}` as I18nKey)}
                        </button>
                      ))}
                      <hr />
                      <button type="button" onClick={() => (setMenu(null), setRenaming({ key, value: key }))}>
                        ✎ {tr('props.rename')}
                      </button>
                      <button type="button" className="is-danger" onClick={() => (setMenu(null), remove(key))}>
                        🗑 {tr('props.remove')}
                      </button>
                    </div>
                  ) : null}
                </div>
                <div className="props-value">
                  <PropEditor type={type} value={frontmatter[key]} onChange={(v) => set(key, v)} placeholder={tr('props.empty')} />
                </div>
              </div>
            )
          })}
          {adding ? (
            <div className="props-row">
              <div className="props-key">
                <input
                  className="prop-input"
                  autoFocus
                  placeholder={tr('props.newName')}
                  value={newKey}
                  onChange={(e) => setNewKey(e.target.value)}
                  onBlur={addKey}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') addKey()
                    if (e.key === 'Escape') {
                      setAdding(false)
                      setNewKey('')
                    }
                  }}
                />
              </div>
            </div>
          ) : (
            <button type="button" className="props-add btn-ghost btn-small" onClick={() => setAdding(true)}>
              + {tr('props.add')}
            </button>
          )}
        </div>
      ) : null}
    </div>
  )
}
