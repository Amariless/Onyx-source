import { useEffect, useMemo, useState, type JSX } from 'react'
import { X } from 'lucide-react'
import {
  addCard,
  addLane,
  editCard,
  moveCard,
  moveLane,
  parseKanban,
  removeCard,
  removeLane,
  renameLane,
  serializeKanban,
  toggleCard,
  type KanbanBoard,
} from '@onyx/format'
import type { I18nKey } from '@onyx/i18n'

const CARD_TYPE = 'application/x-onyx-card'
const LANE_TYPE = 'application/x-onyx-lane'

interface Props {
  /** Cuerpo de la nota (sin frontmatter) */
  body: string
  onChange: (body: string) => Promise<void>
  onOpenLink: (target: string) => void
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

/**
 * Tablero del plugin Kanban de Obsidian sobre la propia nota: cada columna es
 * un `## título` y cada tarjeta una tarea de su lista. Mover o editar una
 * tarjeta solo cambia sus líneas en el archivo.
 */
export function KanbanView({ body, onChange, onOpenLink, tr }: Props) {
  const parsed = useMemo(() => parseKanban(body), [body])
  const [board, setBoard] = useState<KanbanBoard>(parsed)
  useEffect(() => setBoard(parsed), [parsed])
  const [editing, setEditing] = useState<{ lane: number; index: number; text: string } | null>(null)
  const [adding, setAdding] = useState<{ lane: number; text: string } | null>(null)
  const [renaming, setRenaming] = useState<{ lane: number; text: string } | null>(null)
  const [newLane, setNewLane] = useState<string | null>(null)
  const [drop, setDrop] = useState<{ lane: number; index: number } | null>(null)

  const apply = (next: KanbanBoard) => {
    if (next === board) return
    setBoard(next)
    void onChange(serializeKanban(next))
  }

  const commitEdit = () => {
    if (!editing) return
    const text = editing.text.trim()
    apply(text ? editCard(board, editing.lane, editing.index, text) : removeCard(board, editing.lane, editing.index))
    setEditing(null)
  }
  const commitAdd = (keepOpen: boolean) => {
    if (!adding) return
    const text = adding.text.trim()
    if (text) apply(addCard(board, adding.lane, text))
    setAdding(keepOpen && text ? { lane: adding.lane, text: '' } : null)
  }

  const onDrop = (e: React.DragEvent, lane: number, index: number) => {
    e.preventDefault()
    setDrop(null)
    const card = e.dataTransfer.getData(CARD_TYPE)
    if (card) {
      const [fl, fi] = card.split(':').map(Number)
      // al mover dentro de la misma columna hacia abajo, el hueco se desplaza
      const to = fl === lane && fi < index ? index - 1 : index
      if (fl !== lane || fi !== to) apply(moveCard(board, [fl, fi], [lane, to]))
      return
    }
    const fromLane = e.dataTransfer.getData(LANE_TYPE)
    if (fromLane !== '' && Number(fromLane) !== lane) apply(moveLane(board, Number(fromLane), lane))
  }

  const accepts = (e: React.DragEvent) => e.dataTransfer.types.includes(CARD_TYPE) || e.dataTransfer.types.includes(LANE_TYPE)

  return (
    <div className="kanban" role="list">
      {board.lanes.map((lane, li) => (
        <section
          key={li}
          className={`kanban-lane ${lane.complete ? 'is-complete' : ''}`}
          role="listitem"
          onDragOver={(e) => {
            if (!accepts(e)) return
            e.preventDefault()
            if (e.dataTransfer.types.includes(CARD_TYPE) && drop?.lane !== li) setDrop({ lane: li, index: lane.cards.length })
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrop(null)
          }}
          onDrop={(e) => onDrop(e, li, drop?.lane === li ? drop.index : lane.cards.length)}
        >
          <header
            className="kanban-lane-head"
            draggable={!renaming}
            onDragStart={(e) => {
              e.dataTransfer.setData(LANE_TYPE, String(li))
              e.dataTransfer.effectAllowed = 'move'
            }}
          >
            {renaming?.lane === li ? (
              <input
                className="prop-input"
                autoFocus
                value={renaming.text}
                onChange={(e) => setRenaming({ lane: li, text: e.target.value })}
                onBlur={() => {
                  apply(renameLane(board, li, renaming.text))
                  setRenaming(null)
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
                  if (e.key === 'Escape') setRenaming(null)
                }}
              />
            ) : (
              <h3 onDoubleClick={() => setRenaming({ lane: li, text: lane.title })} title={tr('kanban.renameHint')}>
                {lane.title}
              </h3>
            )}
            <span className="kanban-count">{lane.cards.length}</span>
            <button
              type="button"
              className="btn-ghost btn-small kanban-lane-del"
              title={tr('kanban.removeLane')}
              onClick={() => {
                if (lane.cards.length === 0 || window.confirm(tr('kanban.confirmRemoveLane', { name: lane.title }))) {
                  apply(removeLane(board, li))
                }
              }}
            >
              <X size={14} />
            </button>
          </header>
          <ul className="kanban-cards">
            {lane.cards.map((card, ci) => (
              <li
                key={`${ci}-${card.raw}`}
                className={`kanban-card ${card.checked ? 'is-done' : ''} ${drop?.lane === li && drop.index === ci ? 'drop-before' : ''}`}
                draggable={editing === null}
                onDragStart={(e) => {
                  e.dataTransfer.setData(CARD_TYPE, `${li}:${ci}`)
                  e.dataTransfer.effectAllowed = 'move'
                }}
                onDragOver={(e) => {
                  if (!e.dataTransfer.types.includes(CARD_TYPE)) return
                  e.preventDefault()
                  e.stopPropagation()
                  const rect = e.currentTarget.getBoundingClientRect()
                  const index = e.clientY > rect.top + rect.height / 2 ? ci + 1 : ci
                  if (drop?.lane !== li || drop.index !== index) setDrop({ lane: li, index })
                }}
                onDrop={(e) => {
                  e.stopPropagation()
                  onDrop(e, li, drop?.lane === li ? drop.index : ci)
                }}
              >
                {editing?.lane === li && editing.index === ci ? (
                  <textarea
                    className="kanban-edit"
                    autoFocus
                    value={editing.text}
                    onChange={(e) => setEditing({ ...editing, text: e.target.value })}
                    onBlur={commitEdit}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault()
                        commitEdit()
                      }
                      if (e.key === 'Escape') setEditing(null)
                    }}
                  />
                ) : (
                  <>
                    <input
                      type="checkbox"
                      checked={card.checked}
                      onChange={() => apply(toggleCard(board, li, ci))}
                      aria-label={card.text}
                    />
                    <div className="kanban-text" onClick={() => setEditing({ lane: li, index: ci, text: card.text })}>
                      <CardText text={card.text} onOpenLink={onOpenLink} />
                    </div>
                    <button
                      type="button"
                      className="kanban-card-del"
                      title={tr('kanban.removeCard')}
                      onClick={() => apply(removeCard(board, li, ci))}
                    >
                      <X size={13} />
                    </button>
                  </>
                )}
              </li>
            ))}
            {drop?.lane === li && drop.index === lane.cards.length && lane.cards.length > 0 ? <li className="kanban-drop-end" /> : null}
          </ul>
          {adding?.lane === li ? (
            <textarea
              className="kanban-edit"
              autoFocus
              placeholder={tr('kanban.cardPlaceholder')}
              value={adding.text}
              onChange={(e) => setAdding({ lane: li, text: e.target.value })}
              onBlur={() => commitAdd(false)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  commitAdd(true)
                }
                if (e.key === 'Escape') setAdding(null)
              }}
            />
          ) : (
            <button type="button" className="kanban-add btn-ghost" onClick={() => setAdding({ lane: li, text: '' })}>
              + {tr('kanban.addCard')}
            </button>
          )}
        </section>
      ))}
      <section className="kanban-lane kanban-new">
        {newLane !== null ? (
          <input
            className="prop-input"
            autoFocus
            placeholder={tr('kanban.lanePlaceholder')}
            value={newLane}
            onChange={(e) => setNewLane(e.target.value)}
            onBlur={() => {
              if (newLane.trim()) apply(addLane(board, newLane))
              setNewLane(null)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
              if (e.key === 'Escape') setNewLane(null)
            }}
          />
        ) : (
          <button type="button" className="kanban-add btn-ghost" onClick={() => setNewLane('')}>
            + {tr('kanban.addLane')}
          </button>
        )}
      </section>
    </div>
  )
}

/** Texto de una tarjeta: `[[enlaces]]` clicables, `#etiquetas` y **negrita** sin sintaxis visible. */
function CardText({ text, onOpenLink }: { text: string; onOpenLink: (target: string) => void }) {
  const out: JSX.Element[] = []
  const re = /(!?)\[\[([^[\]|]+)(?:\|([^[\]]*))?\]\]|\*\*([^*]+)\*\*|(?<=^|\s)#([\p{L}\p{N}_/-]+)|\n/gu
  let last = 0
  let k = 0
  for (const m of text.matchAll(re)) {
    const at = m.index ?? 0
    if (at > last) out.push(<span key={k++}>{text.slice(last, at)}</span>)
    if (m[2]) {
      const target = m[2].trim()
      out.push(
        <button
          key={k++}
          type="button"
          className="wikilink kanban-link"
          onClick={(e) => {
            e.stopPropagation()
            onOpenLink(target)
          }}
        >
          {m[3] ?? target}
        </button>,
      )
    } else if (m[4]) out.push(<strong key={k++}>{m[4]}</strong>)
    else if (m[5]) out.push(<span key={k++} className="tag">#{m[5]}</span>)
    else out.push(<br key={k++} />)
    last = at + m[0].length
  }
  if (last < text.length) out.push(<span key={k++}>{text.slice(last)}</span>)
  return <>{out}</>
}
