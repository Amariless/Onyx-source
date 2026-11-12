import { useEffect, useRef, useState } from 'react'
import {
  AlignLeft,
  Calendar,
  CalendarClock,
  CornerUpRight,
  Hash,
  List,
  Pencil,
  Plus,
  SquareCheck,
  Tags,
  Trash2,
  type LucideIcon,
} from 'lucide-react'
import { coerceProperty, emptyProperty, PROP_TYPES, propertyType, type PropType } from '@onyx/format'
import type { I18nKey } from '@onyx/i18n'
import { PropEditor } from './query/PropEditor'
import { closeOutside, currentOpener } from './popover'

export const TYPE_ICON: Record<PropType, LucideIcon> = {
  text: AlignLeft,
  multitext: List,
  number: Hash,
  checkbox: SquareCheck,
  date: Calendar,
  datetime: CalendarClock,
  tags: Tags,
  aliases: CornerUpRight,
}

/**
 * Claves que Onyx gestiona por su cuenta y no se muestran como propiedades
 * (el icono se ve junto al título, la portada encima y el tablero, como tablero).
 */
export const HIDDEN_PROPS = new Set(['kanban-plugin', 'icon', 'iconColor', 'banner', 'banner_y', 'cssclasses', 'cssclass', 'locked'])

interface Props {
  frontmatter: Record<string, unknown>
  types: Record<string, string>
  onChange: (next: Record<string, unknown>) => void
  onSetType: (key: string, type: PropType) => void
  /** Se está escribiendo el nombre de una propiedad nueva */
  adding: boolean
  setAdding: (on: boolean) => void
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

/**
 * Propiedades de la página (como en Notion y Obsidian): datos con tipo
 * —fecha, estado, etiquetas…— que se guardan en el frontmatter del archivo y
 * que las bases de datos y las consultas pueden filtrar y ordenar.
 */
export function PropertiesPanel({ frontmatter, types, onChange, onSetType, adding, setAdding, tr }: Props) {
  const keys = Object.keys(frontmatter).filter((k) => !HIDDEN_PROPS.has(k))
  const [newKey, setNewKey] = useState('')
  const [menu, setMenu] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<{ key: string; value: string } | null>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!menu) return
    const opener = currentOpener()
    const close = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) closeOutside(e, opener, () => setMenu(null))
    }
    window.addEventListener('pointerdown', close, true)
    return () => window.removeEventListener('pointerdown', close, true)
  }, [menu])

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

  /** Propiedad de ejemplo (con su tipo) en un clic */
  const addPreset = (name: string, type: PropType) => {
    setAdding(false)
    setNewKey('')
    if (name in frontmatter) return
    onSetType(name, type)
    set(name, emptyProperty(type))
  }

  if (keys.length === 0 && !adding) return null

  return (
    <div className="props" onClick={(e) => e.stopPropagation()}>
      {keys.map((key) => {
        const type = propertyType(key, frontmatter[key], types)
        const Icon = TYPE_ICON[type]
        return (
          <div key={key} className="props-row">
            <div className="props-key">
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
                <button
                  type="button"
                  className="props-name"
                  title={`${key} · ${tr(`props.type.${type}` as I18nKey)}`}
                  onClick={() => setMenu(menu === key ? null : key)}
                >
                  <Icon size={15} />
                  <span>{key}</span>
                </button>
              )}
              {menu === key ? (
                <div className="props-menu" role="menu" ref={menuRef}>
                  <button type="button" onClick={() => (setMenu(null), setRenaming({ key, value: key }))}>
                    <Pencil size={14} /> {tr('props.rename')}
                  </button>
                  <div className="menu-label">{tr('props.typeLabel')}</div>
                  {PROP_TYPES.filter((t) => t !== 'tags' && t !== 'aliases').map((t) => {
                    const TIcon = TYPE_ICON[t]
                    return (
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
                        <TIcon size={14} /> {tr(`props.type.${t}` as I18nKey)}
                      </button>
                    )
                  })}
                  <div className="context-sep" />
                  <button type="button" className="is-danger" onClick={() => (setMenu(null), remove(key))}>
                    <Trash2 size={14} /> {tr('props.remove')}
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
          <div className="props-value props-hint">{tr('props.newHint')}</div>
        </div>
      ) : null}
      {adding ? (
        <div className="props-explain">
          <p>{tr('props.what')}</p>
          <div className="props-presets">
            {(
              [
                [tr('props.presetStatus'), 'text'],
                [tr('props.presetDate'), 'date'],
                [tr('props.presetTags'), 'tags'],
                [tr('props.presetPriority'), 'number'],
                [tr('props.presetDone'), 'checkbox'],
              ] as [string, PropType][]
            ).map(([name, type]) => {
              const TIcon = TYPE_ICON[type]
              return (
                <button
                  key={name}
                  type="button"
                  className="props-preset"
                  // antes de que el campo de nombre pierda el foco y se cierre
                  onMouseDown={(e) => {
                    e.preventDefault()
                    addPreset(name, type)
                  }}
                >
                  <TIcon size={13} /> {name}
                </button>
              )
            })}
          </div>
        </div>
      ) : (
        <button type="button" className="props-add" onClick={() => setAdding(true)}>
          <Plus size={15} /> {tr('props.add')}
        </button>
      )}
    </div>
  )
}
