import { scrollBehavior } from '../appearance'
import { useEffect, useRef, useState } from 'react'
import type { Editor } from '@tiptap/core'
import { TextSelection } from '@tiptap/pm/state'
import { CaseSensitive, ChevronDown, ChevronRight, ChevronUp, X } from 'lucide-react'
import type { I18nKey } from '@onyx/i18n'
import { closeFind, findState, replaceAll, replaceCurrent, setFind, stepFind } from '../findReplace'

interface Props {
  editor: Editor
  /** Abierta con Ctrl+H: ya con la fila de reemplazar */
  replace: boolean
  /** Texto con el que se abre (lo seleccionado) */
  initial: string
  /** Cambia cada vez que se pide abrirla (vuelve a enfocar el campo) */
  seq: number
  onClose: () => void
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

/**
 * Barra de buscar y reemplazar de la nota (Ctrl+F, Ctrl+H). Intro va a la
 * siguiente, Mayús+Intro a la anterior y Esc cierra con la coincidencia
 * seleccionada en el texto.
 */
export function FindBar({ editor, replace, initial, seq, onClose, tr }: Props) {
  const [query, setQuery] = useState(initial)
  const [withCase, setWithCase] = useState(false)
  const [showReplace, setShowReplace] = useState(replace)
  const [replacement, setReplacement] = useState('')
  const [, redraw] = useState(0)
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (initial) setQuery(initial)
    if (replace) setShowReplace(true)
    input.current?.focus()
    input.current?.select()
  }, [seq, initial, replace])

  useEffect(() => {
    setFind(editor.view, query, withCase)
    // la primera búsqueda llega antes de escuchar las transacciones
    redraw((n) => n + 1)
  }, [editor, query, withCase])

  // el contador y la actual siguen al documento (escribir, deshacer)
  useEffect(() => {
    const update = () => redraw((n) => n + 1)
    editor.on('transaction', update)
    return () => {
      editor.off('transaction', update)
      closeFind(editor.view)
    }
  }, [editor])

  const { matches, current } = findState(editor.view)
  const at = matches[current]

  // la coincidencia actual, a la vista (en el centro si estaba fuera)
  useEffect(() => {
    if (!at) return
    const scroller = editor.view.dom.closest('.editor-content')
    if (!scroller) return
    const c = editor.view.coordsAtPos(at.from)
    const box = scroller.getBoundingClientRect()
    if (c.top < box.top + 60 || c.bottom > box.bottom - 40) {
      scroller.scrollTo({ top: scroller.scrollTop + c.top - box.top - box.height / 3, behavior: scrollBehavior() })
    }
  }, [at?.from, at?.to, editor])

  const close = () => {
    const m = findState(editor.view).matches[findState(editor.view).current]
    if (m) editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, m.from, m.to)))
    onClose()
    editor.commands.focus()
  }

  // Esc cierra desde la barra o si el foco se quedó en el aire (un botón que
  // se desactiva, como «Todas» al no quedar ninguna, suelta el foco)
  const closeRef = useRef(close)
  closeRef.current = close
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      const t = document.activeElement as HTMLElement | null
      if (t && t !== document.body && !t.closest('.find-bar')) return
      e.preventDefault()
      closeRef.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <div className="find-bar" role="search">
      <div className="find-row">
        <button
          type="button"
          className="find-btn find-toggle"
          title={tr('find.replace')}
          aria-expanded={showReplace}
          onClick={() => setShowReplace((v) => !v)}
        >
          {showReplace ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        </button>
        <input
          ref={input}
          className="find-input"
          value={query}
          placeholder={tr('find.placeholder')}
          aria-label={tr('find.placeholder')}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              stepFind(editor.view, e.shiftKey ? -1 : 1)
            }
          }}
        />
        <span className={`find-count ${query && !matches.length ? 'is-none' : ''}`}>
          {query ? (matches.length ? tr('find.count', { n: current + 1, total: matches.length }) : tr('find.none')) : ''}
        </span>
        <button
          type="button"
          className={`find-btn ${withCase ? 'is-on' : ''}`}
          title={tr('find.case')}
          aria-pressed={withCase}
          onClick={() => setWithCase((v) => !v)}
        >
          <CaseSensitive size={16} />
        </button>
        <button type="button" className="find-btn" title={tr('find.prev')} disabled={!matches.length} onClick={() => stepFind(editor.view, -1)}>
          <ChevronUp size={15} />
        </button>
        <button type="button" className="find-btn" title={tr('find.next')} disabled={!matches.length} onClick={() => stepFind(editor.view, 1)}>
          <ChevronDown size={15} />
        </button>
        <button type="button" className="find-btn" title={tr('find.close')} onClick={close}>
          <X size={15} />
        </button>
      </div>
      {showReplace ? (
        <div className="find-row">
          <span className="find-indent" />
          <input
            className="find-input"
            value={replacement}
            placeholder={tr('find.replaceWith')}
            aria-label={tr('find.replaceWith')}
            onChange={(e) => setReplacement(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                if (e.ctrlKey || e.metaKey) replaceAll(editor.view, replacement)
                else replaceCurrent(editor.view, replacement)
              }
            }}
          />
          <button type="button" className="find-text-btn" disabled={!at} onClick={() => replaceCurrent(editor.view, replacement)}>
            {tr('find.replaceOne')}
          </button>
          <button type="button" className="find-text-btn" disabled={!matches.length} onClick={() => replaceAll(editor.view, replacement)}>
            {tr('find.replaceAll')}
          </button>
        </div>
      ) : null}
    </div>
  )
}
