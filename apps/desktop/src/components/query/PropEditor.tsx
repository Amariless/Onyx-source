import { useEffect, useRef, useState } from 'react'
import type { PropType } from '@onyx/format'
import { uiText } from '../../uiText'

/**
 * Editor del valor de una propiedad según su tipo (como Obsidian): texto,
 * número, casilla, fecha, fecha y hora, o lista (texto múltiple, etiquetas,
 * alias). Los textos se confirman al salir o con Enter; Escape deshace.
 */
export function PropEditor({
  type,
  value,
  onChange,
  autoFocus,
  placeholder,
  onDone,
}: {
  type: PropType
  value: unknown
  onChange: (value: unknown) => void
  autoFocus?: boolean
  placeholder?: string
  /** Se terminó de editar (Enter/Escape/salir): para cerrar el editor de una celda */
  onDone?: () => void
}) {
  if (type === 'checkbox') {
    return (
      <input
        type="checkbox"
        className="prop-check"
        checked={value === true}
        autoFocus={autoFocus}
        onChange={(e) => {
          onChange(e.target.checked)
          onDone?.()
        }}
      />
    )
  }
  if (type === 'multitext' || type === 'tags' || type === 'aliases') {
    return <ListEditor type={type} value={value} onChange={onChange} autoFocus={autoFocus} placeholder={placeholder} onDone={onDone} />
  }
  if (type === 'date' || type === 'datetime') {
    const text = typeof value === 'string' ? value : ''
    const shown = type === 'date' ? text.slice(0, 10) : text.replace(' ', 'T').slice(0, 16)
    return (
      <input
        type={type === 'date' ? 'date' : 'datetime-local'}
        className="prop-input prop-date"
        value={shown}
        autoFocus={autoFocus}
        onChange={(e) => onChange(e.target.value || null)}
        onBlur={() => onDone?.()}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === 'Escape') onDone?.()
        }}
      />
    )
  }
  return (
    <TextEditor
      numeric={type === 'number'}
      value={value}
      onChange={onChange}
      autoFocus={autoFocus}
      placeholder={placeholder}
      onDone={onDone}
    />
  )
}

function TextEditor({
  numeric,
  value,
  onChange,
  autoFocus,
  placeholder,
  onDone,
}: {
  numeric: boolean
  value: unknown
  onChange: (value: unknown) => void
  autoFocus?: boolean
  placeholder?: string
  onDone?: () => void
}) {
  const initial = value === null || value === undefined ? '' : Array.isArray(value) ? value.join(', ') : String(value)
  const [text, setText] = useState(initial)
  const skip = useRef(false)
  useEffect(() => setText(initial), [initial])
  const commit = () => {
    if (skip.current) {
      skip.current = false
      return
    }
    if (text !== initial) {
      if (numeric) {
        const n = Number(text.replace(',', '.'))
        onChange(text.trim() === '' ? null : Number.isFinite(n) ? n : text)
      } else onChange(text)
    }
    onDone?.()
  }
  return (
    <input
      type="text"
      inputMode={numeric ? 'decimal' : undefined}
      className={`prop-input ${numeric ? 'prop-number' : ''}`}
      value={text}
      placeholder={placeholder}
      autoFocus={autoFocus}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
        if (e.key === 'Escape') {
          skip.current = true
          setText(initial)
          ;(e.target as HTMLInputElement).blur()
          onDone?.()
        }
      }}
    />
  )
}

function ListEditor({
  type,
  value,
  onChange,
  autoFocus,
  placeholder,
  onDone,
}: {
  type: PropType
  value: unknown
  onChange: (value: unknown) => void
  autoFocus?: boolean
  placeholder?: string
  onDone?: () => void
}) {
  const items = Array.isArray(value) ? value.map(String) : value === null || value === undefined || value === '' ? [] : [String(value)]
  const [draft, setDraft] = useState('')
  const add = () => {
    const parts = draft
      .split(',')
      .map((s) => (type === 'tags' ? s.trim().replace(/^#/, '') : s.trim()))
      .filter(Boolean)
    setDraft('')
    if (parts.length) onChange([...items, ...parts.filter((p) => !items.includes(p))])
  }
  return (
    <span className="prop-list">
      {items.map((item, i) => (
        <span key={`${item}-${i}`} className={`prop-chip ${type === 'tags' ? 'is-tag' : ''}`}>
          {type === 'tags' ? `#${item}` : item}
          <button
            type="button"
            className="prop-chip-x"
            aria-label={uiText('prop.removeValue', { value: item })}
            onClick={() => onChange(items.filter((_, j) => j !== i))}
          >
            ×
          </button>
        </span>
      ))}
      <input
        type="text"
        className="prop-input prop-list-input"
        value={draft}
        placeholder={items.length ? '' : placeholder}
        autoFocus={autoFocus}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          add()
          onDone?.()
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ',') {
            e.preventDefault()
            add()
          } else if (e.key === 'Backspace' && draft === '' && items.length) {
            onChange(items.slice(0, -1))
          } else if (e.key === 'Escape') {
            setDraft('')
            onDone?.()
          }
        }}
      />
    </span>
  )
}
