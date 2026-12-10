import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type JSX } from 'react'
import { createPortal } from 'react-dom'
import { Check, Maximize2, Minus, Plus, X } from 'lucide-react'
import {
  addCard,
  addLane,
  editCard,
  kanbanLayout,
  laneKeys,
  moveCard,
  parseKanban,
  removeCard,
  removeLane,
  renameLane,
  serializeKanban,
  toggleCard,
  withKanbanSettings,
  type KanbanBoard,
  type LaneBox,
} from '@onyx/format'
import type { I18nKey } from '@onyx/i18n'
import { haptic, isMobile } from '../platform'

/** Cuadrícula del lienzo: las columnas se ajustan a ella. */
const GRID = 24
const LANE_W = 288
const GAP = GRID
const MIN_W = 216
const MAX_W = 720
const snap = (v: number) => Math.round(v / GRID) * GRID

interface Props {
  /** Cuerpo de la nota (sin frontmatter) */
  body: string
  onChange: (body: string) => Promise<void>
  onOpenLink: (target: string) => void
  /** Para recordar el encuadre (ruta de la nota) */
  storageKey: string
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

type View = { x: number; y: number; k: number }
type Rect = { x: number; y: number; w: number; h: number }

const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

/**
 * Si una columna tapa a otra que está debajo, la de abajo baja (y en cadena
 * las que tenga debajo). Las de más arriba nunca se mueven.
 */
export function pushDown(boxes: Record<string, LaneBox>, heights: Record<string, number>): Record<string, LaneBox> {
  const keys = Object.keys(boxes).sort((a, b) => boxes[a].y - boxes[b].y || boxes[a].x - boxes[b].x)
  const out: Record<string, LaneBox> = {}
  const placed: string[] = []
  for (const k of keys) {
    const box = { ...boxes[k] }
    const h = heights[k] ?? 120
    for (let guard = 0; guard < 200; guard++) {
      const hit = placed.find((p) => overlaps({ x: box.x, y: box.y, w: box.w, h: h + GAP }, { x: out[p].x, y: out[p].y, w: out[p].w, h: (heights[p] ?? 120) + GAP }))
      if (!hit) break
      box.y = snap(out[hit].y + (heights[hit] ?? 120) + GAP + GRID / 2)
    }
    out[k] = box
    placed.push(k)
  }
  return out
}

/**
 * Tablero del plugin Kanban de Obsidian sobre la propia nota: cada columna es
 * un `## título` y cada tarjeta una tarea de su lista. Las columnas se
 * colocan libremente en un lienzo (posición y ancho en los ajustes del
 * tablero), con zoom, cuadrícula y selección de varias a la vez.
 */
export function KanbanView({ body, onChange, onOpenLink, storageKey, tr }: Props) {
  const parsed = useMemo(() => parseKanban(body), [body])
  const [board, setBoard] = useState<KanbanBoard>(parsed)
  useEffect(() => setBoard(parsed), [parsed])
  const keys = useMemo(() => laneKeys(board), [board])
  const saved = useMemo(() => kanbanLayout(board), [board])

  const [editing, setEditing] = useState<{ lane: number; index: number; text: string; fresh?: boolean } | null>(null)
  const [renaming, setRenaming] = useState<{ lane: number; text: string; fresh?: boolean } | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  /** Cajas mientras se arrastran o redimensionan (aún sin guardar) */
  const [live, setLive] = useState<Record<string, LaneBox> | null>(null)
  const [heights, setHeights] = useState<Record<string, number>>({})
  const [marquee, setMarquee] = useState<Rect | null>(null)
  const [cardDrag, setCardDrag] = useState<{ lane: number; index: number; x: number; y: number; dx: number; dy: number; w: number; h: number; text: string } | null>(null)
  const [drop, setDrop] = useState<{ lane: number; index: number } | null>(null)

  const viewKey = `onyx.kanban.view:${storageKey}`
  const [view, setView] = useState<View>(() => {
    try {
      const v = JSON.parse(localStorage.getItem(viewKey) ?? 'null') as View | null
      if (v && Number.isFinite(v.x) && Number.isFinite(v.y) && v.k > 0) return v
    } catch {
      // sin encuadre guardado
    }
    return { x: 40, y: 24, k: 1 }
  })
  useEffect(() => {
    try {
      localStorage.setItem(viewKey, JSON.stringify(view))
    } catch {
      // sin almacenamiento
    }
  }, [view, viewKey])

  const canvasRef = useRef<HTMLDivElement>(null)
  const laneEls = useRef(new Map<number, HTMLElement>())

  // cajas efectivas: las guardadas y, para las columnas sin sitio, a la derecha
  const layout = useMemo(() => {
    const out: Record<string, LaneBox> = {}
    let right = 0
    for (const k of keys) if (saved[k]) right = Math.max(right, saved[k].x + saved[k].w + GAP)
    keys.forEach((k, i) => {
      if (saved[k]) out[k] = saved[k]
      else if (Object.keys(saved).length === 0) out[k] = { x: i * (LANE_W + GAP), y: 0, w: LANE_W }
      else {
        out[k] = { x: snap(right), y: 0, w: LANE_W }
        right += LANE_W + GAP
      }
    })
    return out
  }, [keys, saved])
  const boxes = live ? { ...layout, ...live } : layout

  // el tablero más reciente (los guardados diferidos no deben pisar cambios nuevos)
  const boardRef = useRef(board)
  boardRef.current = board
  const apply = useCallback(
    (next: KanbanBoard) => {
      if (next === boardRef.current) return
      boardRef.current = next
      setBoard(next)
      void onChange(serializeKanban(next))
    },
    [onChange],
  )
  /** Guarda la disposición (de las columnas que existen) junto con un cambio del tablero. */
  const withLayout = (b: KanbanBoard, next: Record<string, LaneBox>) => {
    const ks = new Set(laneKeys(b))
    const clean = Object.fromEntries(Object.entries(next).filter(([k]) => ks.has(k)).map(([k, v]) => [k, { x: Math.round(v.x), y: Math.round(v.y), w: Math.round(v.w) }]))
    return withKanbanSettings(b, { 'onyx-layout': clean })
  }
  const saveLayout = (next: Record<string, LaneBox>) => apply(withLayout(boardRef.current, next))

  // altura de cada columna (para no taparse)
  useLayoutEffect(() => {
    const ro = new ResizeObserver(() => {
      const next: Record<string, number> = {}
      laneEls.current.forEach((el, i) => {
        if (keys[i]) next[keys[i]] = el.offsetHeight
      })
      setHeights((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next))
    })
    laneEls.current.forEach((el) => ro.observe(el))
    return () => ro.disconnect()
  }, [keys, board])

  // si una columna creció y tapa a la de abajo, la de abajo baja
  const pushTimer = useRef<number | undefined>(undefined)
  useEffect(() => {
    if (live || cardDrag || Object.keys(heights).length < keys.length) return
    const resolved = pushDown(layout, heights)
    const changed = keys.some((k) => resolved[k].y !== layout[k].y)
    window.clearTimeout(pushTimer.current)
    if (changed) pushTimer.current = window.setTimeout(() => saveLayout(resolved), 250)
    return () => window.clearTimeout(pushTimer.current)
    // saveLayout cambia con el tablero; basta con las alturas y la disposición
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [heights, layout, live, cardDrag])

  // ── encuadre: rueda = zoom, botón derecho (o central) = mover ──
  const toWorld = (cx: number, cy: number) => {
    const r = canvasRef.current!.getBoundingClientRect()
    return { x: (cx - r.left - view.x) / view.k, y: (cy - r.top - view.y) / view.k }
  }
  const zoomAt = (cx: number, cy: number, factor: number) => {
    const r = canvasRef.current?.getBoundingClientRect()
    if (!r) return
    setView((v) => {
      const k = Math.min(2, Math.max(0.3, v.k * factor))
      const mx = cx - r.left
      const my = cy - r.top
      return { k, x: mx - ((mx - v.x) * k) / v.k, y: my - ((my - v.y) * k) / v.k }
    })
  }
  useEffect(() => {
    const el = canvasRef.current
    if (!el) return
    const wheel = (e: WheelEvent) => {
      // dentro de un texto que se está editando, la rueda es suya
      if ((e.target as HTMLElement).closest('textarea, input')) return
      e.preventDefault()
      e.stopPropagation()
      zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * 0.0015))
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  })

  const fit = () => {
    const el = canvasRef.current
    if (!el || keys.length === 0) return setView({ x: 40, y: 24, k: 1 })
    const xs = keys.map((k) => boxes[k])
    const minX = Math.min(...xs.map((b) => b.x))
    const minY = Math.min(...xs.map((b) => b.y))
    const maxX = Math.max(...xs.map((b) => b.x + b.w))
    const maxY = Math.max(...keys.map((k) => boxes[k].y + (heights[k] ?? 200)))
    const k = Math.min(1, Math.max(0.3, Math.min((el.clientWidth - 80) / (maxX - minX), (el.clientHeight - 80) / (maxY - minY))))
    setView({ k, x: (el.clientWidth - (maxX - minX) * k) / 2 - minX * k, y: 40 - minY * k })
  }

  /** El gesto en curso (arrastre o pulsación): un segundo dedo lo cancela para hacer zoom. */
  const gesture = useRef<(() => void) | null>(null)

  /** Arrastre genérico con el puntero (se suelta donde sea). `cancelled`: lo cortó otro dedo. */
  const track = (
    e: React.PointerEvent,
    onMove: (dx: number, dy: number, ev: PointerEvent) => void,
    onUp: (moved: boolean, ev: PointerEvent, cancelled?: boolean) => void,
    cursor = 'grabbing',
  ) => {
    const sx = e.clientX
    const sy = e.clientY
    const id = e.pointerId
    let moved = false
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return
      if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 4) return
      if (!moved) document.body.dataset.kanbanDrag = cursor
      moved = true
      onMove(ev.clientX - sx, ev.clientY - sy, ev)
    }
    const stop = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
      delete document.body.dataset.kanbanDrag
      if (gesture.current === abort) gesture.current = null
    }
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return
      stop()
      onUp(moved, ev)
    }
    const cancel = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return
      stop()
      onUp(moved, ev, true)
    }
    const abort = () => {
      stop()
      onUp(moved, new PointerEvent('pointercancel', { clientX: sx, clientY: sy }), true)
    }
    gesture.current?.()
    gesture.current = abort
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
  }

  /**
   * Un dedo sobre una tarjeta o una lista: deslizar mueve el lienzo (casi
   * todo él son tarjetas en un teléfono), tocar es un clic y mantenerlo
   * pulsado la coge para arrastrarla, como en las apps nativas.
   */
  const touchHold = (e: React.PointerEvent, onTap: () => void, onHold: () => void) => {
    const sx = e.clientX
    const sy = e.clientY
    const id = e.pointerId
    const start = view
    let panning = false
    const timer = window.setTimeout(() => {
      stop()
      haptic()
      onHold()
    }, 380)
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return
      if (!panning && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 8) return
      if (!panning) window.clearTimeout(timer)
      panning = true
      setView({ ...start, x: start.x + ev.clientX - sx, y: start.y + ev.clientY - sy })
    }
    const stop = () => {
      window.clearTimeout(timer)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', stop)
      if (gesture.current === stop) gesture.current = null
    }
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return
      stop()
      if (!panning) onTap()
    }
    gesture.current?.()
    gesture.current = stop
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', stop)
  }

  // dos dedos: zoom y desplazamiento a la vez (el punto entre ellos no se mueve)
  const fingers = useRef(new Map<number, { x: number; y: number }>())
  const onTouchCapture = (e: React.PointerEvent) => {
    if (e.pointerType !== 'touch') return
    const map = fingers.current
    map.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (map.size !== 2) return
    e.stopPropagation()
    gesture.current?.()
    const r = canvasRef.current!.getBoundingClientRect()
    const [a0, b0] = [...map.values()]
    const d0 = Math.hypot(a0.x - b0.x, a0.y - b0.y) || 1
    const v0 = view
    // el punto del mundo que queda bajo los dedos al empezar
    const wx = ((a0.x + b0.x) / 2 - r.left - v0.x) / v0.k
    const wy = ((a0.y + b0.y) / 2 - r.top - v0.y) / v0.k
    const move = (ev: PointerEvent) => {
      if (!map.has(ev.pointerId)) return
      map.set(ev.pointerId, { x: ev.clientX, y: ev.clientY })
      if (map.size < 2) return
      const [a, b] = [...map.values()]
      const k = Math.min(2, Math.max(0.3, (v0.k * Math.hypot(a.x - b.x, a.y - b.y)) / d0))
      setView({ k, x: (a.x + b.x) / 2 - r.left - wx * k, y: (a.y + b.y) / 2 - r.top - wy * k })
    }
    const up = (ev: PointerEvent) => {
      map.delete(ev.pointerId)
      if (map.size) return
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
  }
  // los dedos que se levantan fuera de un pellizco también se olvidan
  useEffect(() => {
    const forget = (ev: PointerEvent) => {
      if (fingers.current.size < 2) fingers.current.delete(ev.pointerId)
    }
    window.addEventListener('pointerup', forget, true)
    window.addEventListener('pointercancel', forget, true)
    return () => {
      window.removeEventListener('pointerup', forget, true)
      window.removeEventListener('pointercancel', forget, true)
    }
  }, [])

  const onCanvasDown = (e: React.PointerEvent) => {
    const onEmpty = e.target === canvasRef.current || (e.target as HTMLElement).classList.contains('kanban-world')
    // mover el lienzo: botón derecho, central o un dedo en el móvil (también
    // si empieza en un botón: tocarlo sin moverse sigue siendo un clic)
    const touchPan = e.pointerType === 'touch' && !(e.target as HTMLElement).closest('input, textarea')
    if (e.button === 2 || e.button === 1 || touchPan) {
      // con el dedo no se cancela: tocar un hueco quita el foco de la tarjeta
      // que se está escribiendo (y la guarda), como un clic
      if (!touchPan) e.preventDefault()
      const start = view
      track(e, (dx, dy) => setView({ ...start, x: start.x + dx, y: start.y + dy }), () => {})
      return
    }
    if (e.button !== 0 || !onEmpty) return
    // izquierdo en un hueco: selección por área
    const additive = e.shiftKey || e.ctrlKey || e.metaKey
    const base = additive ? new Set(selected) : new Set<string>()
    if (!additive) setSelected(new Set())
    const a = toWorld(e.clientX, e.clientY)
    track(
      e,
      (_dx, _dy, ev) => {
        const b = toWorld(ev.clientX, ev.clientY)
        const rect = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) }
        setMarquee(rect)
        const hit = new Set(base)
        for (const k of keys) if (overlaps(rect, { ...boxes[k], h: heights[k] ?? 120 })) hit.add(k)
        setSelected(hit)
      },
      () => setMarquee(null),
      'crosshair',
    )
  }

  // ── columnas: elegir, mover (todas las elegidas) y cambiar el ancho ──
  const onLaneDown = (e: React.PointerEvent, key: string, held = false) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button, input, textarea, .kanban-card, .kanban-resize')) return
    if (e.pointerType === 'touch' && !held) {
      e.stopPropagation()
      touchHold(
        e,
        () => setSelected(new Set([key])),
        () => onLaneDown(e, key, true),
      )
      return
    }
    const toggle = e.shiftKey || e.ctrlKey || e.metaKey
    let moving: string[]
    if (toggle) {
      const next = new Set(selected)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      setSelected(next)
      moving = [...next]
    } else {
      moving = selected.has(key) ? [...selected] : [key]
      if (!selected.has(key)) setSelected(new Set([key]))
    }
    const start = Object.fromEntries(moving.map((k) => [k, boxes[k]]))
    track(
      e,
      (dx, dy) => setLive(Object.fromEntries(moving.map((k) => [k, { ...start[k], x: snap(start[k].x + dx / view.k), y: snap(start[k].y + dy / view.k) }]))),
      (moved, _ev, cancelled) => {
        setLive((cur) => {
          if (moved && cur && !cancelled) saveLayout(pushDown({ ...layout, ...cur }, heights))
          return null
        })
      },
    )
  }

  const onResizeDown = (e: React.PointerEvent, key: string) => {
    e.stopPropagation()
    e.preventDefault()
    const start = boxes[key]
    track(
      e,
      (dx) => setLive({ [key]: { ...start, w: Math.min(MAX_W, Math.max(MIN_W, snap(start.w + dx / view.k))) } }),
      (moved) =>
        setLive((cur) => {
          if (moved && cur) saveLayout(pushDown({ ...layout, ...cur }, heights))
          return null
        }),
      'ew-resize',
    )
  }

  // ── tarjetas: arrastre preciso (sin el de HTML: nada de cursores raros) ──
  const dropAt = (cx: number, cy: number, from: { lane: number; index: number }): { lane: number; index: number } | null => {
    let best: { lane: number; index: number } | null = null
    laneEls.current.forEach((el, li) => {
      if (best) return
      const r = el.getBoundingClientRect()
      if (cx < r.left || cx > r.right || cy < r.top - 20 || cy > r.bottom + 60) return
      const cards = [...el.querySelectorAll<HTMLElement>('.kanban-card[data-ci]')].filter(
        (c) => !(li === from.lane && Number(c.dataset.ci) === from.index),
      )
      let index = cards.length
      for (let i = 0; i < cards.length; i++) {
        const cr = cards[i].getBoundingClientRect()
        if (cy < cr.top + cr.height / 2) {
          index = i
          break
        }
      }
      best = { lane: li, index }
    })
    return best
  }

  const onCardDown = (e: React.PointerEvent, li: number, ci: number, text: string, held?: HTMLElement) => {
    if (e.button !== 0 || editing || (e.target as HTMLElement).closest('button, input, textarea, a')) return
    // (tras la espera, `currentTarget` del evento ya no vale: se guarda antes)
    const el = held ?? (e.currentTarget as HTMLElement)
    if (e.pointerType === 'touch' && !held) {
      e.stopPropagation()
      touchHold(
        e,
        () => setEditing({ lane: li, index: ci, text }),
        () => onCardDown(e, li, ci, text, el),
      )
      return
    }
    const r = el.getBoundingClientRect()
    const from = { lane: li, index: ci }
    track(
      e,
      (_dx, _dy, ev) => {
        setCardDrag({ ...from, x: ev.clientX, y: ev.clientY, dx: e.clientX - r.left, dy: e.clientY - r.top, w: r.width, h: r.height, text })
        setDrop(dropAt(ev.clientX, ev.clientY, from))
      },
      (moved, ev, cancelled) => {
        const target = moved && !cancelled ? dropAt(ev.clientX, ev.clientY, from) : null
        setCardDrag(null)
        setDrop(null)
        if (cancelled || (held && !moved)) return
        if (!moved) {
          setEditing({ lane: li, index: ci, text })
          return
        }
        if (target && (target.lane !== li || target.index !== ci)) apply(moveCard(board, [li, ci], [target.lane, target.index]))
      },
    )
  }

  // ── crear sin Intro: la tarjeta (o columna) nace con un nombre y se renombra ──
  const newCardIn = (li: number) => {
    const next = addCard(board, li, tr('kanban.newCard'))
    apply(next)
    setEditing({ lane: li, index: next.lanes[li].cards.length - 1, text: '', fresh: true })
  }
  const commitEdit = (andNext = false) => {
    if (!editing) return
    const text = editing.text.trim() || (editing.fresh ? tr('kanban.newCard') : '')
    const next = text ? editCard(board, editing.lane, editing.index, text) : removeCard(board, editing.lane, editing.index)
    setEditing(null)
    if (andNext) {
      const more = addCard(next, editing.lane, tr('kanban.newCard'))
      apply(more)
      setEditing({ lane: editing.lane, index: more.lanes[editing.lane].cards.length - 1, text: '', fresh: true })
    } else apply(next)
  }
  const newLaneHere = () => {
    const title = tr('kanban.newLane')
    const next = addLane(board, title)
    const nextKeys = laneKeys(next)
    const key = nextKeys[nextKeys.length - 1]
    const right = keys.reduce((m, k) => Math.max(m, boxes[k].x + boxes[k].w + GAP), 0)
    apply(withLayout(next, { ...layout, [key]: { x: snap(right), y: 0, w: LANE_W } }))
    setRenaming({ lane: next.lanes.length - 1, text: '', fresh: true })
  }
  const commitRename = () => {
    if (!renaming) return
    const title = renaming.text.trim() || (renaming.fresh ? tr('kanban.newLane') : '')
    setRenaming(null)
    if (!title) return
    const oldKey = keys[renaming.lane]
    const next = renameLane(board, renaming.lane, title)
    if (next === board) return
    const newKey = laneKeys(next)[renaming.lane]
    const moved = { ...layout }
    if (moved[oldKey]) {
      moved[newKey] = moved[oldKey]
      if (newKey !== oldKey) delete moved[oldKey]
    }
    apply(withLayout(next, moved))
    if (selected.has(oldKey)) setSelected(new Set([...selected].map((k) => (k === oldKey ? newKey : k))))
  }

  const deleteLanes = (which: string[]) => {
    const idx = which.map((k) => keys.indexOf(k)).filter((i) => i >= 0).sort((a, b) => b - a)
    const cards = idx.reduce((n, i) => n + board.lanes[i].cards.length, 0)
    if (idx.length === 0) return
    if (cards > 0 && !window.confirm(tr('kanban.confirmRemoveLanes', { n: idx.length, cards }))) return
    let next = board
    for (const i of idx) next = removeLane(next, i)
    apply(withLayout(next, layout))
    setSelected(new Set())
  }

  // Supr borra las columnas elegidas; Esc deja de elegirlas
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, textarea, [contenteditable="true"]')) return
      if (e.key === 'Escape' && selected.size) setSelected(new Set())
      if ((e.key === 'Delete' || e.key === 'Backspace') && selected.size) {
        e.preventDefault()
        deleteLanes([...selected])
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  return (
    <div
      ref={canvasRef}
      className="kanban-canvas"
      style={{
        backgroundSize: `${GRID * view.k}px ${GRID * view.k}px`,
        backgroundPosition: `${view.x}px ${view.y}px`,
      }}
      onPointerDown={onCanvasDown}
      onPointerDownCapture={onTouchCapture}
      // la pulsación larga ya vibra al coger la tarjeta (touchHold)
      onContextMenu={(e) => {
        e.preventDefault()
        e.stopPropagation()
      }}
    >
      <div className="kanban-world" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}>
        {board.lanes.map((lane, li) => {
          const key = keys[li]
          const box = boxes[key]
          const isLive = !!live?.[key]
          return (
            <section
              key={key}
              ref={(el) => {
                if (el) laneEls.current.set(li, el)
                else laneEls.current.delete(li)
              }}
              className={`kanban-lane ${lane.complete ? 'is-complete' : ''} ${selected.has(key) ? 'is-selected' : ''} ${isLive ? 'is-moving' : ''} ${drop?.lane === li ? 'is-drop' : ''}`}
              style={{ left: box.x, top: box.y, width: box.w }}
              onPointerDown={(e) => onLaneDown(e, key)}
            >
              <header className="kanban-lane-head">
                {renaming?.lane === li ? (
                  <input
                    className="kanban-lane-input"
                    autoFocus
                    value={renaming.text}
                    placeholder={lane.title}
                    onChange={(e) => setRenaming({ ...renaming, text: e.target.value })}
                    onBlur={commitRename}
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
                <button type="button" className="kanban-lane-del" title={tr('kanban.removeLane')} onClick={() => deleteLanes([key])}>
                  <X size={14} />
                </button>
              </header>
              <ul className="kanban-cards">
                {lane.cards.map((card, ci) => {
                  const dragging = cardDrag?.lane === li && cardDrag.index === ci
                  const before = drop?.lane === li && drop.index === visibleIndex(li, ci, cardDrag)
                  return (
                    <li key={`${ci}-${card.raw}`} className="kanban-slot">
                      {before && cardDrag ? <div className="kanban-placeholder" style={{ height: cardDrag.h }} /> : null}
                      <div
                        data-ci={ci}
                        className={`kanban-card ${card.checked ? 'is-done' : ''} ${dragging ? 'is-dragging' : ''}`}
                        onPointerDown={(e) => onCardDown(e, li, ci, card.text)}
                      >
                        <button
                          type="button"
                          className={`kanban-check ${card.checked ? 'is-on' : ''}`}
                          onClick={() => apply(toggleCard(board, li, ci))}
                          aria-label={card.text}
                          aria-pressed={card.checked}
                        >
                          {card.checked ? <Check size={13} strokeWidth={3} /> : null}
                        </button>
                        {editing?.lane === li && editing.index === ci ? (
                          <AutoText
                            value={editing.text}
                            placeholder={editing.fresh ? tr('kanban.newCard') : ''}
                            onChange={(text) => setEditing({ ...editing, text })}
                            onCommit={commitEdit}
                            onCancel={() => setEditing(null)}
                          />
                        ) : (
                          <div className="kanban-text">
                            <CardText text={card.text} onOpenLink={onOpenLink} />
                          </div>
                        )}
                        <button type="button" className="kanban-card-del" title={tr('kanban.removeCard')} onClick={() => apply(removeCard(board, li, ci))}>
                          <X size={13} />
                        </button>
                      </div>
                    </li>
                  )
                })}
                {drop?.lane === li && cardDrag && drop.index >= visibleCount(li, lane.cards.length, cardDrag) ? (
                  <li className="kanban-slot">
                    <div className="kanban-placeholder" style={{ height: cardDrag.h }} />
                  </li>
                ) : null}
              </ul>
              <button type="button" className="kanban-add" onClick={() => newCardIn(li)}>
                <Plus size={14} /> {tr('kanban.addCard')}
              </button>
              <span className="kanban-resize" onPointerDown={(e) => onResizeDown(e, key)} title={tr('kanban.resize')} />
            </section>
          )
        })}
        {marquee ? <div className="kanban-marquee" style={{ left: marquee.x, top: marquee.y, width: marquee.w, height: marquee.h }} /> : null}
      </div>

      <div className="kanban-tools" onPointerDown={(e) => e.stopPropagation()}>
        <button type="button" className="kanban-tool-add" onClick={newLaneHere}>
          <Plus size={14} /> {tr('kanban.addLane')}
        </button>
        <span className="kanban-tools-sep" />
        <button type="button" className="sb-icon-btn sb-mini" onClick={() => zoomAt(window.innerWidth / 2, window.innerHeight / 2, 1 / 1.2)} title={tr('kanban.zoomOut')}>
          <Minus size={14} />
        </button>
        <button type="button" className="kanban-zoom" onClick={() => setView((v) => ({ ...v, k: 1 }))} title={tr('kanban.zoomReset')}>
          {Math.round(view.k * 100)} %
        </button>
        <button type="button" className="sb-icon-btn sb-mini" onClick={() => zoomAt(window.innerWidth / 2, window.innerHeight / 2, 1.2)} title={tr('kanban.zoomIn')}>
          <Plus size={14} />
        </button>
        <button type="button" className="sb-icon-btn sb-mini" onClick={fit} title={tr('kanban.fit')}>
          <Maximize2 size={13} />
        </button>
      </div>
      {selected.size > 1 ? (
        <div className="kanban-selection" onPointerDown={(e) => e.stopPropagation()}>
          {tr('kanban.selected', { n: selected.size })}
          <button type="button" className="btn-ghost btn-small is-danger" onClick={() => deleteLanes([...selected])}>
            {tr('menu.delete')}
          </button>
        </div>
      ) : null}
      <p className="kanban-hint">{tr(isMobile() ? 'kanban.canvasHintTouch' : 'kanban.canvasHint')}</p>

      {cardDrag
        ? createPortal(
            <div
              className="kanban-card kanban-ghost"
              style={{ left: cardDrag.x - cardDrag.dx, top: cardDrag.y - cardDrag.dy, width: cardDrag.w / view.k, transform: `scale(${view.k})` }}
            >
              <span className="kanban-check" />
              <div className="kanban-text">
                <CardText text={cardDrag.text} onOpenLink={() => {}} />
              </div>
            </div>,
            document.body,
          )
        : null}
    </div>
  )
}

/** Posición de la tarjeta `ci` en la lista sin la que se arrastra. */
function visibleIndex(li: number, ci: number, drag: { lane: number; index: number } | null): number {
  return drag && drag.lane === li && ci > drag.index ? ci - 1 : ci
}
function visibleCount(li: number, count: number, drag: { lane: number; index: number } | null): number {
  return drag && drag.lane === li ? count - 1 : count
}

/** Campo de texto de una línea que crece con lo escrito (mide lo mismo que la tarjeta). */
function AutoText(props: { value: string; placeholder: string; onChange: (v: string) => void; onCommit: (andNext?: boolean) => void; onCancel: () => void }) {
  const { value, placeholder, onChange, onCommit, onCancel } = props
  const ref = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = '0px'
    el.style.height = `${el.scrollHeight}px`
  }, [value])
  return (
    <textarea
      ref={ref}
      className="kanban-edit"
      autoFocus
      rows={1}
      value={value}
      placeholder={placeholder}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => onChange(e.target.value)}
      onBlur={() => onCommit(false)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault()
          onCommit(true)
        }
        if (e.key === 'Escape') {
          e.preventDefault()
          onCancel()
        }
      }}
    />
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
