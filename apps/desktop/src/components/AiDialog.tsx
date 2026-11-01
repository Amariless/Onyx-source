import { useEffect, useRef, useState } from 'react'
import { ArrowDownToLine, Copy, Replace, Sparkles, Square } from 'lucide-react'
import type { AiMessage } from '@onyx/format'
import type { I18nKey, Lang } from '@onyx/i18n'
import { api, errorText } from '../api'
import { AI_PRESETS, systemPrompt, type AiBridge } from '../ai'

interface Props {
  bridge: AiBridge | null
  /** Hay proveedor configurado */
  configured: boolean
  lang: Lang
  onOpenSettings: () => void
  onClose: () => void
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

interface Turn {
  ask: string
  answer: string
  error: string | null
}

/**
 * Asistente de IA sobre la nota: acciones rápidas o una petición libre sobre
 * la selección (o la nota entera); la respuesta llega en directo y se puede
 * insertar, sustituir la selección o pedir cambios.
 */
export function AiDialog({ bridge, configured, lang, onOpenSettings, onClose, tr }: Props) {
  // el contexto se toma al abrir (el editor pierde el foco después)
  const [ctx] = useState(() => bridge?.context() ?? { selection: '', note: '', title: '' })
  const [prompt, setPrompt] = useState('')
  const [turns, setTurns] = useState<Turn[]>([])
  const [running, setRunning] = useState<string | null>(null)
  const history = useRef<AiMessage[]>([])
  const outRef = useRef<HTMLDivElement>(null)
  const source = ctx.selection || ctx.note

  useEffect(() => {
    outRef.current?.scrollTo({ top: outRef.current.scrollHeight })
  }, [turns])
  useEffect(() => () => void (running && api.aiCancel(running)), [running])
  // Escape cierra también sin campo con el foco (p. ej. sin proveedor)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !running) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [running, onClose])

  const ask = async (instruction: string, label: string) => {
    if (running || !instruction.trim()) return
    const first = history.current.length === 0
    const content = first
      ? `${instruction}\n\n${ctx.selection ? tr('ai.ctxSelection', { title: ctx.title }) : tr('ai.ctxNote', { title: ctx.title })}\n\n<texto>\n${source}\n</texto>`
      : instruction
    history.current = [...history.current, { role: 'user', content }]
    const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`
    setRunning(id)
    setPrompt('')
    setTurns((t) => [...t, { ask: label, answer: '', error: null }])
    const update = (fn: (turn: Turn) => Turn) => setTurns((t) => [...t.slice(0, -1), fn(t[t.length - 1])])
    let answer = ''
    try {
      await api.aiRun(id, systemPrompt(lang === 'es' ? 'es' : 'en'), history.current, (ev) => {
        if (ev.type === 'text') {
          answer += ev.text
          update((turn) => ({ ...turn, answer }))
        } else if (ev.type === 'error') {
          update((turn) => ({ ...turn, error: ev.message }))
        }
      })
    } catch (e) {
      update((turn) => ({ ...turn, error: errorText(lang, e) }))
    } finally {
      setRunning(null)
      history.current = [...history.current, { role: 'assistant', content: answer }]
    }
  }

  const last = turns[turns.length - 1]
  const result = last && !running && !last.error ? last.answer.trim() : ''
  return (
    <div className="dialog-overlay" role="dialog" aria-modal="true" aria-label={tr('ai.title')} onClick={running ? undefined : onClose}>
      <div className="dialog ai-dialog" onClick={(e) => e.stopPropagation()}>
        <h2 className="dialog-title-icon">
          <Sparkles size={18} /> {tr('ai.title')}
        </h2>
        {!configured ? (
          <div className="ai-setup">
            <p className="dialog-msg">{tr('ai.notConfigured')}</p>
            <button className="btn-primary" onClick={onOpenSettings}>
              {tr('ai.configure')}
            </button>
          </div>
        ) : (
          <>
            <p className="settings-hint">
              {ctx.selection ? tr('ai.onSelection', { n: ctx.selection.length }) : tr('ai.onNote', { title: ctx.title })}
            </p>
            {turns.length === 0 ? (
              <div className="ai-presets">
                {AI_PRESETS[lang === 'es' ? 'es' : 'en'].map((p) => (
                  <button key={p.id} className="settings-chip" disabled={!source.trim()} onClick={() => void ask(p.prompt, tr(`ai.preset.${p.id}` as I18nKey))}>
                    <p.icon size={14} /> {tr(`ai.preset.${p.id}` as I18nKey)}
                  </button>
                ))}
              </div>
            ) : (
              <div className="ai-output" ref={outRef}>
                {turns.map((t, i) => (
                  <div key={i} className="ai-turn">
                    <div className="ai-ask">{t.ask}</div>
                    <div className="ai-answer">{t.answer || (running && i === turns.length - 1 ? '…' : '')}</div>
                    {t.error ? <div className="error-text">{t.error}</div> : null}
                  </div>
                ))}
              </div>
            )}
            <div className="sync-inline">
              <input
                autoFocus
                value={prompt}
                placeholder={turns.length ? tr('ai.followUp') : tr('ai.custom')}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void ask(prompt, prompt)
                }}
              />
              {running ? (
                <button className="btn-ghost btn-small" onClick={() => void api.aiCancel(running)}>
                  <Square size={13} /> {tr('ai.stop')}
                </button>
              ) : (
                <button className="btn-primary btn-small" disabled={!prompt.trim()} onClick={() => void ask(prompt, prompt)}>
                  {tr('ai.send')}
                </button>
              )}
            </div>
            {result ? (
              <div className="dialog-actions ai-actions">
                <button className="btn-ghost" onClick={() => void navigator.clipboard.writeText(result).catch(() => {})}>
                  <Copy size={15} /> {tr('ai.copy')}
                </button>
                <button
                  className="btn-ghost"
                  onClick={() => {
                    bridge?.insert(result, 'below')
                    onClose()
                  }}
                >
                  <ArrowDownToLine size={15} /> {tr('ai.insertBelow')}
                </button>
                {ctx.selection ? (
                  <button
                    className="btn-primary"
                    onClick={() => {
                      bridge?.insert(result, 'replace')
                      onClose()
                    }}
                  >
                    <Replace size={15} /> {tr('ai.replace')}
                  </button>
                ) : null}
              </div>
            ) : null}
          </>
        )}
      </div>
    </div>
  )
}
