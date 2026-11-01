import { useMemo, useState } from 'react'
import { Check, CircleAlert, MoreHorizontal, Pencil } from 'lucide-react'
import type { Conflict, MergeChunk, Resolution } from '@onyx/format'
import type { I18nKey } from '@onyx/i18n'

type Pick = 'ours' | 'theirs' | 'both'

/** Decisión por archivo: elección por trozo (texto), o lado entero. */
interface FileChoice {
  picks: (Pick | null)[]
  /** Texto final editado a mano (sustituye a las elecciones) */
  manual: string | null
  /** binary / deleted: ours | theirs | delete */
  whole: string | null
}

interface Props {
  conflicts: Conflict[]
  busy: boolean
  onResolve: (resolutions: Resolution[]) => void
  onAbort: () => void
  onClose: () => void
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

function compose(chunks: MergeChunk[], picks: (Pick | null)[]): string {
  let k = 0
  return chunks
    .map((c) => {
      if (c.kind === 'same') return c.text
      const pick = picks[k++]
      if (pick === 'ours') return c.ours
      if (pick === 'theirs') return c.theirs
      const sep = c.ours.endsWith('\n') || !c.ours ? '' : '\n'
      return c.ours + sep + c.theirs
    })
    .join('')
}

/**
 * Resolver conflictos de sync: el vault no cambia hasta terminar. Para cada
 * trozo en conflicto se elige «la mía», «la remota» o «ambas» (o se edita
 * el resultado a mano).
 */
export function ConflictDialog({ conflicts, busy, onResolve, onAbort, onClose, tr }: Props) {
  const [current, setCurrent] = useState(0)
  const [choices, setChoices] = useState<Record<string, FileChoice>>(() =>
    Object.fromEntries(
      conflicts.map((c) => [
        c.path,
        { picks: c.chunks.filter((ch) => ch.kind === 'conflict').map(() => null), manual: null, whole: null },
      ]),
    ),
  )
  const conflict = conflicts[current]
  const choice = choices[conflict.path]
  const set = (patch: Partial<FileChoice>) => setChoices((all) => ({ ...all, [conflict.path]: { ...all[conflict.path], ...patch } }))

  const done = (c: Conflict) => {
    const ch = choices[c.path]
    if (c.kind !== 'text') return ch.whole !== null
    return ch.manual !== null || ch.picks.every((p) => p !== null)
  }
  const allDone = conflicts.every(done)
  const result = useMemo(
    () => (conflict.kind === 'text' ? (choice.manual ?? compose(conflict.chunks, choice.picks.map((p) => p ?? 'both'))) : ''),
    [conflict, choice],
  )

  const finish = () => {
    onResolve(
      conflicts.map((c): Resolution => {
        const ch = choices[c.path]
        if (c.kind !== 'text') return { path: c.path, choice: ch.whole!, content: null }
        return { path: c.path, choice: 'content', content: ch.manual ?? compose(c.chunks, ch.picks) }
      }),
    )
  }

  let k = -1
  return (
    <div className="dialog-overlay" role="dialog" aria-modal="true" aria-label={tr('conflict.title')}>
      <div className="dialog conflict-dialog">
        <h2>{tr('conflict.title')}</h2>
        <p className="dialog-msg">{tr('conflict.desc')}</p>
        <div className="conflict-layout">
          <ul className="conflict-files">
            {conflicts.map((c, i) => (
              <li key={c.path}>
                <button
                  type="button"
                  className={`conflict-file ${i === current ? 'is-active' : ''}`}
                  onClick={() => setCurrent(i)}
                >
                  <span className={`conflict-mark ${done(c) ? 'is-done' : ''}`}>{done(c) ? <Check size={13} /> : <CircleAlert size={13} />}</span>
                  <span className="conflict-name">{c.path}</span>
                </button>
              </li>
            ))}
          </ul>
          <div className="conflict-body">
            {conflict.kind === 'binary' ? (
              <div className="conflict-whole">
                <p>{tr('conflict.binary')}</p>
                <WholeChoice
                  value={choice.whole}
                  onChange={(whole) => set({ whole })}
                  options={[
                    ['ours', tr('conflict.keepMine')],
                    ['theirs', tr('conflict.useRemote')],
                  ]}
                />
              </div>
            ) : conflict.kind === 'deleted' ? (
              <div className="conflict-whole">
                <p>{conflict.deleted_by === 'ours' ? tr('conflict.deletedHere') : tr('conflict.deletedThere')}</p>
                <WholeChoice
                  value={choice.whole}
                  onChange={(whole) => set({ whole })}
                  options={
                    conflict.deleted_by === 'ours'
                      ? [
                          ['theirs', tr('conflict.restore')],
                          ['delete', tr('conflict.delete')],
                        ]
                      : [
                          ['ours', tr('conflict.keepMine')],
                          ['delete', tr('conflict.delete')],
                        ]
                  }
                />
              </div>
            ) : choice.manual !== null ? (
              <div className="conflict-manual">
                <textarea value={choice.manual} spellCheck={false} onChange={(e) => set({ manual: e.target.value })} />
                <button type="button" className="btn-ghost btn-small" onClick={() => set({ manual: null })}>
                  {tr('conflict.backToChoices')}
                </button>
              </div>
            ) : (
              <div className="conflict-chunks">
                {conflict.chunks.map((c, i) => {
                  if (c.kind === 'same') return <SameChunk key={i} text={c.text} />
                  k += 1
                  const n = k
                  const pick = choice.picks[n]
                  const choose = (p: Pick) => set({ picks: choice.picks.map((x, j) => (j === n ? p : x)) })
                  return (
                    <div key={i} className={`conflict-chunk ${pick ? 'is-picked' : ''}`}>
                      <div className={`conflict-side ${pick === 'ours' || pick === 'both' ? 'is-chosen' : ''}`}>
                        <div className="conflict-side-head">{tr('conflict.mine')}</div>
                        <pre>{c.ours || tr('conflict.emptySide')}</pre>
                      </div>
                      <div className={`conflict-side ${pick === 'theirs' || pick === 'both' ? 'is-chosen' : ''}`}>
                        <div className="conflict-side-head">{tr('conflict.remote')}</div>
                        <pre>{c.theirs || tr('conflict.emptySide')}</pre>
                      </div>
                      <div className="conflict-picks">
                        {(['ours', 'theirs', 'both'] as const).map((p) => (
                          <button
                            key={p}
                            type="button"
                            className={`settings-chip ${pick === p ? 'is-active' : ''}`}
                            onClick={() => choose(p)}
                          >
                            {tr(p === 'ours' ? 'conflict.pickMine' : p === 'theirs' ? 'conflict.pickRemote' : 'conflict.pickBoth')}
                          </button>
                        ))}
                      </div>
                    </div>
                  )
                })}
                <button type="button" className="btn-ghost btn-small" onClick={() => set({ manual: result })}>
                  <Pencil size={14} /> {tr('conflict.editManually')}
                </button>
              </div>
            )}
          </div>
        </div>
        <div className="dialog-actions">
          <button className="btn-ghost" onClick={onAbort} disabled={busy} title={tr('conflict.abortHint')}>
            {tr('conflict.abort')}
          </button>
          <button className="btn-ghost" onClick={onClose} disabled={busy}>
            {tr('conflict.later')}
          </button>
          <button className="btn-primary" onClick={finish} disabled={!allDone || busy}>
            {busy ? tr('sync.busy') : tr('conflict.finish')}
          </button>
        </div>
      </div>
    </div>
  )
}

function WholeChoice({
  value,
  onChange,
  options,
}: {
  value: string | null
  onChange: (v: string) => void
  options: [string, string][]
}) {
  return (
    <div className="settings-options">
      {options.map(([v, label]) => (
        <button key={v} type="button" className={`settings-chip ${value === v ? 'is-active' : ''}`} onClick={() => onChange(v)}>
          {label}
        </button>
      ))}
    </div>
  )
}

/** Texto común: solo unas líneas de contexto alrededor de los conflictos. */
function SameChunk({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  const lines = text.replace(/\n$/, '').split('\n')
  if (open || lines.length <= 6) return <pre className="conflict-same">{text}</pre>
  return (
    <pre className="conflict-same">
      {lines.slice(0, 2).join('\n')}
      {'\n'}
      <button type="button" className="conflict-more" onClick={() => setOpen(true)}>
        <MoreHorizontal size={14} /> {lines.length - 4}
      </button>
      {'\n'}
      {lines.slice(-2).join('\n')}
    </pre>
  )
}
