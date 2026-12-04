import type { NodeViewProps } from '@tiptap/core'
import { Music, Play, Square, Workflow } from 'lucide-react'
import { NodeViewContent, NodeViewWrapper } from '@tiptap/react'
import type { TuneObject } from 'abcjs'
import { useEffect, useMemo, useRef, useState, type JSX } from 'react'
import { useEditorEnv } from './editorEnv'

/**
 * Bloques especiales: fórmulas (KaTeX), diagramas Mermaid y partituras ABC.
 * En disco siguen siendo `$…$`, `$$…$$`, ` ```mermaid ` y ` ```music-abc `
 * (lo que entiende Obsidian); las bibliotecas se cargan al primer uso.
 */

// ── carga diferida ─────────────────────────────────────────────────────────

type Katex = typeof import('katex').default
type Mermaid = typeof import('mermaid').default
type Abcjs = typeof import('abcjs')

function lazy<T>(load: () => Promise<T>) {
  let promise: Promise<T> | null = null
  let value: T | null = null
  return {
    get: () => value,
    load: () => (promise ??= load().then((v) => (value = v))),
  }
}

const katexLib = lazy<Katex>(() =>
  Promise.all([import('katex'), import('katex/dist/katex.min.css')]).then(([m]) => m.default),
)
const mermaidLib = lazy<Mermaid>(() => import('mermaid').then((m) => m.default))
const abcLib = lazy<Abcjs>(() => import('abcjs'))

function useLib<T>(lib: ReturnType<typeof lazy<T>>): T | null {
  const [value, setValue] = useState(lib.get)
  useEffect(() => {
    if (value) return
    let alive = true
    void lib.load().then((v) => alive && setValue(() => v))
    return () => {
      alive = false
    }
  }, [lib, value])
  return value
}

/** Esquema de color de la app (`data-theme` en <html>), para los diagramas. */
function useScheme(): string {
  const [scheme, setScheme] = useState(() => document.documentElement.dataset.theme ?? 'dark')
  useEffect(() => {
    const obs = new MutationObserver(() => setScheme(document.documentElement.dataset.theme ?? 'dark'))
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => obs.disconnect()
  }, [])
  return scheme
}

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value)
  useEffect(() => {
    const id = window.setTimeout(() => setV(value), ms)
    return () => window.clearTimeout(id)
  }, [value, ms])
  return v
}

// ── fórmulas ───────────────────────────────────────────────────────────────

export function Formula({ tex, display }: { tex: string; display: boolean }): JSX.Element {
  const katex = useLib(katexLib)
  const html = useMemo(
    () =>
      katex
        ? katex.renderToString(tex, { displayMode: display, throwOnError: false, strict: 'ignore', trust: false })
        : null,
    [katex, tex, display],
  )
  if (html === null) return <span className="math-pending">{tex}</span>
  return <span className={display ? 'math math-display' : 'math'} dangerouslySetInnerHTML={{ __html: html }} />
}

/** `$x$` / `$$x$$` dentro del texto: clic para editar la fórmula. */
export function InlineMathView({ node, updateAttributes, deleteNode, selected, editor }: NodeViewProps): JSX.Element {
  const { tr } = useEditorEnv()
  const source = String(node.attrs.source ?? '')
  const delim = source.length > 2 && source.startsWith('$$') ? '$$' : '$'
  const tex = String(node.attrs.display ?? '')
  const [draft, setDraft] = useState<string | null>(tex ? null : '')

  const commit = () => {
    if (draft === null) return
    const f = draft.trim()
    setDraft(null)
    if (!f) deleteNode()
    else if (f !== tex) updateAttributes({ source: `${delim}${f}${delim}`, display: f })
  }

  return (
    <NodeViewWrapper
      as="span"
      className={`math-inline ${selected ? 'is-selected' : ''} ${tex ? '' : 'is-empty'}`}
      title={source}
      onClick={() => editor.isEditable && draft === null && setDraft(tex)}
    >
      <Formula tex={(draft ?? tex) || '\\square'} display={delim === '$$'} />
      {draft !== null ? (
        <span className="math-popover" contentEditable={false}>
          <input
            autoFocus
            type="text"
            value={draft}
            placeholder={tr('math.placeholder')}
            spellCheck={false}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              e.stopPropagation()
              if (e.key === 'Enter' || e.key === 'Escape') {
                e.preventDefault()
                commit()
                editor.commands.focus()
              }
            }}
          />
        </span>
      ) : null}
    </NodeViewWrapper>
  )
}

/** Partes de `$$ … $$` para reescribir la fórmula con los mismos saltos. */
function splitMathBlock(source: string): { open: string; tex: string; close: string } {
  const m = /^\$\$([ \t]*\r?\n?)([\s\S]*?)(\r?\n?[ \t]*)\$\$\s*$/.exec(source)
  if (!m) return { open: '\n', tex: source, close: '\n' }
  return { open: m[1], tex: m[2], close: m[3] }
}

/** Bloque `$$ … $$`: fórmula centrada; clic para editarla con vista previa. */
export function MathBlockView({ node, updateAttributes, deleteNode, selected, editor }: NodeViewProps): JSX.Element {
  const { tr } = useEditorEnv()
  const { open, tex, close } = splitMathBlock(String(node.attrs.source ?? ''))
  const [draft, setDraft] = useState<string | null>(tex.trim() ? null : '')

  const commit = () => {
    if (draft === null) return
    setDraft(null)
    const f = draft.replace(/^\n+|\n+$/g, '')
    if (!f.trim()) deleteNode()
    else if (f !== tex) {
      // una fórmula nueva va en sus propias líneas, como la escribe Obsidian
      const o = open || (f.includes('\n') ? '\n' : '')
      const c = close || (f.includes('\n') ? '\n' : '')
      updateAttributes({ source: `$$${o}${f}${c}$$` })
    }
  }

  return (
    <NodeViewWrapper className={`math-block ${selected ? 'is-selected' : ''} ${draft !== null ? 'is-editing' : ''}`}>
      <div
        className="math-block-view"
        contentEditable={false}
        onClick={() => editor.isEditable && draft === null && setDraft(tex)}
        title={editor.isEditable ? tr('math.edit') : undefined}
      >
        {(draft ?? tex).trim() ? (
          <Formula tex={draft ?? tex} display />
        ) : (
          <span className="math-empty">{tr('math.empty')}</span>
        )}
      </div>
      {draft !== null ? (
        <div className="math-block-editor" contentEditable={false}>
          <textarea
            autoFocus
            value={draft}
            spellCheck={false}
            placeholder={tr('math.placeholder')}
            rows={Math.min(8, Math.max(2, draft.split('\n').length))}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              e.stopPropagation()
              if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) {
                e.preventDefault()
                commit()
                editor.commands.focus()
              }
            }}
          />
          <span className="math-hint">{tr('math.hint')}</span>
        </div>
      ) : null}
    </NodeViewWrapper>
  )
}

// ── diagramas y partituras ─────────────────────────────────────────────────

/** Lenguajes de bloque que se muestran dibujados. */
export const DIAGRAM_LANGS = new Set(['mermaid', 'music-abc', 'abc'])

/**
 * ` ```mermaid ` y ` ```music-abc `: en pantalla el dibujo; el código se
 * edita con «Editar», doble clic o al entrar con el cursor (nunca a ciegas).
 */
export function DiagramBlockView({ node, editor, getPos, selected }: NodeViewProps): JSX.Element {
  const { tr } = useEditorEnv()
  const kind = String(node.attrs.language ?? '').toLowerCase() === 'mermaid' ? 'mermaid' : 'abc'
  const [showSource, setShowSource] = useState(false)
  const [cursorInside, setCursorInside] = useState(false)
  const source = node.textContent
  const shown = useDebounced(source, 300)
  const [tune, setTune] = useState<TuneObject | null>(null)

  useEffect(() => {
    const check = () => {
      const pos = typeof getPos === 'function' ? getPos() : null
      if (typeof pos !== 'number') return
      const { from, to } = editor.state.selection
      setCursorInside(from > pos && to < pos + node.nodeSize)
    }
    editor.on('selectionUpdate', check)
    return () => {
      editor.off('selectionUpdate', check)
    }
  }, [editor, getPos, node.nodeSize])

  const open = showSource || cursorInside || !source.trim()
  return (
    <NodeViewWrapper className={`onyx-query is-diagram is-${kind} ${selected ? 'is-selected' : ''}`} data-type="onyx-diagram">
      <div className="onyx-query-header" contentEditable={false}>
        <span className="onyx-query-kind">
          {kind === 'mermaid' ? <Workflow size={14} /> : <Music size={14} />} {kind === 'mermaid' ? tr('diagram.mermaid') : tr('diagram.abc')}
        </span>
        <span className="diagram-actions">
          {kind === 'abc' && tune ? <PlayButton tune={tune} /> : null}
          {editor.isEditable ? (
            <button type="button" className="btn-ghost btn-small" onClick={() => setShowSource((x) => !x)}>
              {open ? tr('diagram.hideSource') : tr('diagram.editSource')}
            </button>
          ) : null}
        </span>
      </div>
      <pre className={`onyx-query-source ${open ? '' : 'is-hidden'}`}>
        <NodeViewContent className="onyx-code-content" />
      </pre>
      <div
        className="diagram-output"
        contentEditable={false}
        onDoubleClick={() => editor.isEditable && setShowSource(true)}
      >
        {kind === 'mermaid' ? <MermaidDiagram code={shown} /> : <AbcScore abc={shown} onTune={setTune} />}
      </div>
    </NodeViewWrapper>
  )
}

let mermaidSeq = 0

/** Los diagramas usan los colores del tema de Onyx. */
function diagramColors(scheme: string) {
  const css = getComputedStyle(document.documentElement)
  const v = (name: string) => css.getPropertyValue(`--onyx-${name}`).trim()
  return {
    darkMode: scheme !== 'light',
    background: v('bg'),
    primaryColor: v('surface-2'),
    primaryTextColor: v('text'),
    primaryBorderColor: v('accent'),
    secondaryColor: v('surface'),
    tertiaryColor: v('surface'),
    lineColor: v('text-dim'),
    textColor: v('text'),
    edgeLabelBackground: v('surface'),
  }
}

function MermaidDiagram({ code }: { code: string }): JSX.Element {
  const { tr } = useEditorEnv()
  const mermaid = useLib(mermaidLib)
  const scheme = useScheme()
  const ref = useRef<HTMLDivElement>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!mermaid || !ref.current) return
    if (!code.trim()) {
      ref.current.innerHTML = ''
      setError(null)
      return
    }
    let alive = true
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      suppressErrorRendering: true,
      theme: 'base',
      themeVariables: diagramColors(scheme),
      fontFamily: 'inherit',
    })
    const id = `onyx-mermaid-${++mermaidSeq}`
    mermaid
      .render(id, code)
      .then(({ svg }) => {
        if (!alive || !ref.current) return
        // securityLevel strict: mermaid sanea el SVG (DOMPurify)
        ref.current.innerHTML = svg
        setError(null)
      })
      .catch((e: unknown) => {
        document.getElementById(id)?.remove()
        document.getElementById(`d${id}`)?.remove()
        if (alive) setError(e instanceof Error ? e.message : String(e))
      })
    return () => {
      alive = false
    }
  }, [mermaid, code, scheme])

  return (
    <>
      <div className="mermaid-svg" ref={ref} />
      {error ? (
        <div className="q-error" title={error}>
          {tr('diagram.error')}: {error.split('\n')[0]}
        </div>
      ) : null}
      {!mermaid ? <div className="q-loading" /> : null}
    </>
  )
}

function AbcScore({ abc, onTune }: { abc: string; onTune: (t: TuneObject | null) => void }): JSX.Element {
  const abcjs = useLib(abcLib)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!abcjs || !ref.current) return
    if (!abc.trim()) {
      ref.current.innerHTML = ''
      onTune(null)
      return
    }
    const tunes = abcjs.renderAbc(ref.current, abc, {
      responsive: 'resize',
      add_classes: true,
      paddingtop: 4,
      paddingbottom: 4,
      paddingleft: 0,
      paddingright: 0,
    })
    onTune(tunes[0] ?? null)
  }, [abcjs, abc, onTune])
  return <div className="abc-score" ref={ref} />
}

/**
 * Reproduce la partitura con un sintetizador propio (WebAudio): sin
 * soundfonts descargados de internet, funciona sin conexión.
 */
function PlayButton({ tune }: { tune: TuneObject }): JSX.Element {
  const { tr } = useEditorEnv()
  const [playing, setPlaying] = useState(false)
  const stopRef = useRef<(() => void) | null>(null)
  useEffect(() => () => stopRef.current?.(), [])
  useEffect(() => {
    stopRef.current?.()
  }, [tune])

  const play = () => {
    stopRef.current?.()
    const stop = playTune(tune, () => setPlaying(false))
    stopRef.current = () => {
      stop()
      stopRef.current = null
      setPlaying(false)
    }
    setPlaying(true)
  }
  return (
    <button
      type="button"
      className="btn-ghost btn-small"
      onClick={() => (playing ? stopRef.current?.() : play())}
      title={playing ? tr('diagram.stop') : tr('diagram.play')}
    >
      {playing ? <Square size={13} /> : <Play size={13} />} {playing ? tr('diagram.stop') : tr('diagram.play')}
    </button>
  )
}

function playTune(tune: TuneObject, onEnd: () => void): () => void {
  const ctx = new AudioContext()
  const audio = tune.setUpAudio({})
  const meter = tune.getMeterFraction()
  const fraction = meter.num && meter.den ? meter.num / meter.den : 1
  const secPerWhole = tune.millisecondsPerMeasure() / 1000 / fraction
  const t0 = ctx.currentTime + 0.08
  const master = ctx.createGain()
  master.gain.value = 0.22
  master.connect(ctx.destination)
  let end = 0
  for (const track of audio.tracks) {
    for (const ev of track) {
      if (ev.cmd !== 'note' || ev.duration <= 0 || ev.pitch === undefined) continue
      const start = t0 + ev.start * secPerWhole
      const dur = Math.max(0.05, ev.duration * secPerWhole - (ev.gap ?? 0) / 1920)
      const vol = Math.min(1, (ev.volume ?? 80) / 110)
      const osc = ctx.createOscillator()
      osc.type = 'triangle'
      osc.frequency.value = 440 * 2 ** ((ev.pitch - 69) / 12)
      const env = ctx.createGain()
      // envolvente tipo piano: ataque corto y caída suave
      env.gain.setValueAtTime(0.0001, start)
      env.gain.exponentialRampToValueAtTime(vol, start + 0.012)
      env.gain.exponentialRampToValueAtTime(vol * 0.35, start + Math.min(dur, 0.35))
      env.gain.exponentialRampToValueAtTime(0.0001, start + dur + 0.08)
      osc.connect(env).connect(master)
      osc.start(start)
      osc.stop(start + dur + 0.1)
      end = Math.max(end, start + dur + 0.1)
    }
  }
  const timer = window.setTimeout(() => {
    void ctx.close()
    onEnd()
  }, (end - ctx.currentTime) * 1000 + 50)
  return () => {
    window.clearTimeout(timer)
    void ctx.close()
  }
}
