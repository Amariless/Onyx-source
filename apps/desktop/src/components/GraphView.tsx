import { useEffect, useMemo, useRef, useState } from 'react'
import { Minus, Plus, SlidersHorizontal } from 'lucide-react'
import {
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type Simulation,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from 'd3-force'
import type { I18nKey, Lang } from '@onyx/i18n'
import { loadVaultData } from '../queryData'
import { buildGraph, type GraphNode } from '../graph'
import { useOutsideClose } from './popover'

type Node = GraphNode & SimulationNodeDatum
type Link = SimulationLinkDatum<Node>

interface Props {
  seq: number
  lang: Lang
  /** Nota abierta: centro del grafo local */
  current: string | null
  onOpen: (path: string) => void
  onOpenTag: (tag: string) => void
  exclude: (path: string) => boolean
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

interface Settings {
  local: boolean
  depth: number
  tags: boolean
  attachments: boolean
  orphans: boolean
  missing: boolean
  subpages: boolean
}

const DEFAULTS: Settings = { local: false, depth: 1, tags: false, attachments: false, orphans: true, missing: false, subpages: true }

function loadSettings(): Settings {
  try {
    return { ...DEFAULTS, ...(JSON.parse(localStorage.getItem('onyx.graph') ?? '{}') as Partial<Settings>) }
  } catch {
    return DEFAULTS
  }
}

const radius = (n: Node) => 3 + Math.sqrt(n.degree) * 1.6

/**
 * Posiciones de cada punto entre reconstrucciones del grafo (y al volver a
 * la vista): al guardar una nota o refrescar el proyecto el dibujo no se
 * desordena ni vuelve a «explotar».
 */
const positions = new Map<string, { x: number; y: number }>()

/** Colores de los tokens del tema (se releen al cambiar de tema). */
function palette() {
  const css = getComputedStyle(document.documentElement)
  const v = (name: string) => css.getPropertyValue(name).trim()
  return {
    node: v('--onyx-text-dim') || '#999',
    text: v('--onyx-text') || '#ddd',
    edge: v('--onyx-border') || '#444',
    accent: v('--onyx-accent') || '#8b7cf6',
    tag: v('--onyx-green') || '#46a758',
    file: v('--onyx-orange') || '#f5a623',
    bg: v('--onyx-bg') || '#111',
    font: v('--onyx-font-ui') || 'system-ui, sans-serif',
  }
}

/**
 * Grafo de notas como el de Obsidian: puntos = notas (más grandes cuanto más
 * conectadas), líneas = enlaces. Rueda para acercar, arrastrar el fondo para
 * moverse, arrastrar un punto para recolocarlo, clic para abrir.
 */
export function GraphView({ seq, lang, current, onOpen, onOpenTag, exclude, tr }: Props) {
  const [settings, setSettings] = useState<Settings>(loadSettings)
  const [records, setRecords] = useState<Awaited<ReturnType<typeof loadVaultData>>['records'] | null>(null)
  const [filter, setFilter] = useState('')
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    try {
      localStorage.setItem('onyx.graph', JSON.stringify(settings))
    } catch {
      /* sin almacenamiento: solo esta sesión */
    }
  }, [settings])

  useEffect(() => {
    let alive = true
    loadVaultData(seq)
      .then((d) => alive && setRecords(d.records))
      .catch(() => alive && setRecords([]))
    return () => {
      alive = false
    }
  }, [seq, lang])

  const local = settings.local && current ? { path: current, depth: settings.depth } : undefined
  const graph = useMemo(
    () =>
      records
        ? buildGraph(records, {
            tags: settings.tags,
            attachments: settings.attachments,
            orphans: settings.orphans,
            missing: settings.missing,
            subpages: settings.subpages,
            local,
            exclude,
          })
        : null,
    // `local` se recrea en cada render: se compara por sus valores
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [records, settings.tags, settings.attachments, settings.orphans, settings.missing, settings.subpages, local?.path, local?.depth, exclude],
  )

  // si los puntos y las líneas son los mismos, no se rehace la simulación
  const stable = useRef<{ sig: string; graph: typeof graph }>({ sig: '', graph: null })
  const sig = graph ? `${graph.nodes.map((n) => `${n.id}:${n.kind}`).join('|')}#${graph.links.map((l) => `${l.source}>${l.target}${l.both ? '=' : ''}`).join('|')}` : ''
  if (sig !== stable.current.sig) stable.current = { sig, graph }
  const shown = stable.current.graph

  // estado mutable de la vista (no provoca renders)
  const view = useRef({ x: 0, y: 0, k: 1, hover: null as Node | null, filter: '', current: null as string | null })
  view.current.filter = filter.trim().toLowerCase()
  view.current.current = current
  const drawRef = useRef<() => void>(() => {})
  const legend = useRef({ parents: '', children: '' })
  legend.current = { parents: tr('graph.parents'), children: tr('graph.children') }
  // los clics usan siempre las acciones actuales sin rehacer la simulación
  const actions = useRef({ onOpen, onOpenTag })
  actions.current = { onOpen, onOpenTag }

  useEffect(() => {
    const canvas = canvasRef.current
    const wrap = wrapRef.current
    if (!canvas || !wrap || !shown) return
    const graph = shown
    const ctx = canvas.getContext('2d')!
    // los puntos conocidos vuelven a su sitio; los nuevos, cerca del centro
    const nodes: Node[] = graph.nodes.map((n) => ({ ...n, ...positions.get(n.id) }))
    const known = nodes.filter((n) => positions.has(n.id)).length
    const byId = new Map(nodes.map((n) => [n.id, n]))
    const links: Link[] = graph.links.map((l) => ({ source: byId.get(l.source)!, target: byId.get(l.target)! }))
    const neighbors = new Map<string, Set<string>>()
    /** Quién apunta a cada nodo (sus «padres»: lo enlazan o lo tienen de subpágina) */
    const incoming = new Map<string, Set<string>>()
    const outgoing = new Map<string, Set<string>>()
    const addTo = (m: Map<string, Set<string>>, k: string, v: string) => {
      if (!m.has(k)) m.set(k, new Set())
      m.get(k)!.add(v)
    }
    for (const l of graph.links) {
      addTo(neighbors, l.source, l.target)
      addTo(neighbors, l.target, l.source)
      addTo(outgoing, l.source, l.target)
      addTo(incoming, l.target, l.source)
      if (l.both) {
        addTo(outgoing, l.target, l.source)
        addTo(incoming, l.source, l.target)
      }
    }
    let colors = palette()
    let width = 0
    let height = 0
    const v = view.current
    if (!known) {
      v.x = 0
      v.y = 0
      v.k = nodes.length < 20 ? 1.6 : nodes.length > 300 ? 0.6 : 1
    }

    const draw = () => {
      const dpr = window.devicePixelRatio || 1
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, width, height)
      ctx.save()
      ctx.translate(width / 2 + v.x, height / 2 + v.y)
      ctx.scale(v.k, v.k)
      const focus = v.hover
      const near = focus ? neighbors.get(focus.id) : null
      const lit = (n: Node) => !focus || n === focus || !!near?.has(n.id)
      const match = (n: Node) => !!v.filter && n.label.toLowerCase().includes(v.filter)
      // en vaults pequeños se leen todos los nombres
      const labelAll = nodes.length <= 60 && v.k > 0.7

      ctx.lineWidth = 1 / v.k
      for (const l of links) {
        const s = l.source as Node
        const t = l.target as Node
        const on = focus && (s === focus || t === focus)
        // hacia un padre en el color de los padres; hacia una hija, en el suyo
        const other = s === focus ? t : s
        ctx.strokeStyle = !on ? colors.node : incoming.get(focus!.id)?.has(other.id) ? colors.accent : colors.tag
        ctx.globalAlpha = focus && !on ? 0.08 : on ? 0.9 : 0.35
        ctx.beginPath()
        ctx.moveTo(s.x!, s.y!)
        ctx.lineTo(t.x!, t.y!)
        ctx.stroke()
      }
      // padres (lo enlazan) e hijas (las enlaza) del punto señalado, en colores distintos
      const parents = focus ? incoming.get(focus.id) : null
      const children = focus ? outgoing.get(focus.id) : null
      const roleColor = (n: Node) => (!focus || n === focus ? null : parents?.has(n.id) ? colors.accent : children?.has(n.id) ? colors.tag : null)
      for (const n of nodes) {
        const r = radius(n)
        ctx.globalAlpha = lit(n) || match(n) ? 1 : 0.2
        ctx.fillStyle =
          n === focus || n.id === v.current || match(n)
            ? colors.accent
            : (roleColor(n) ??
              (n.kind === 'tag' ? colors.tag : n.kind === 'file' ? colors.file : colors.node))
        ctx.beginPath()
        ctx.arc(n.x!, n.y!, n.kind === 'missing' ? r * 0.8 : r, 0, Math.PI * 2)
        if (n.kind === 'missing') {
          ctx.strokeStyle = colors.node
          ctx.stroke()
        } else {
          ctx.fill()
        }
        if (n === focus) {
          // anillo: se ve cuál es el señalado aunque haya otros resaltados
          ctx.lineWidth = 2 / v.k
          ctx.strokeStyle = colors.accent
          ctx.globalAlpha = 0.45
          ctx.beginPath()
          ctx.arc(n.x!, n.y!, r + 4 / v.k, 0, Math.PI * 2)
          ctx.stroke()
          ctx.lineWidth = 1 / v.k
        }
      }
      ctx.restore()

      // etiquetas, en pantalla (siempre del mismo tamaño): primero las más
      // importantes y nunca dos encima de otra; la del punto señalado va encima
      // de él (debajo quedaba tapada por el ratón), más grande y con fondo
      const cx = width / 2 + v.x
      const cy = height / 2 + v.y
      const placed: { x0: number; y0: number; x1: number; y1: number }[] = []
      const fits = (b: (typeof placed)[number]) => !placed.some((o) => b.x0 < o.x1 && b.x1 > o.x0 && b.y0 < o.y1 && b.y1 > o.y0)
      const rank = (n: Node) =>
        n === focus ? 0 : n.id === v.current ? 1 : match(n) ? 2 : parents?.has(n.id) ? 3 : children?.has(n.id) ? 4 : 10 - Math.min(5, n.degree / 4)
      const wanted = nodes
        .filter((n) => n === focus || near?.has(n.id) || match(n) || n.id === v.current || labelAll || v.k > 1.4 || n.degree > 8 / v.k)
        .sort((a, b) => rank(a) - rank(b))
      ctx.textAlign = 'center'
      for (const n of wanted) {
        const sx = cx + n.x! * v.k
        const sy = cy + n.y! * v.k
        const r = radius(n) * v.k
        const isFocus = n === focus
        const size = isFocus ? 14 : 12
        ctx.font = `${isFocus ? 650 : parents?.has(n.id) || children?.has(n.id) ? 550 : 400} ${size}px ${colors.font}`
        const w = ctx.measureText(n.label).width
        // debajo del punto; si choca con otra, encima o a un lado
        const spots: [number, number][] = isFocus
          ? [[sx, sy - r - 8 - size - 6]]
          : [
              [sx, sy + r + 3],
              [sx, sy - r - 3 - size],
              [sx + r + 6 + w / 2, sy - size / 2],
              [sx - r - 6 - w / 2, sy - size / 2],
            ]
        const boxOf = ([x, t]: [number, number]) => ({ x0: x - w / 2 - 4, y0: t - 2, x1: x + w / 2 + 4, y1: t + size + 4 })
        const spot = isFocus ? spots[0] : spots.find((p) => fits(boxOf(p)))
        if (!spot) continue
        const box = boxOf(spot)
        const top = spot[1]
        placed.push(box)
        ctx.globalAlpha = lit(n) || match(n) ? 1 : 0.25
        if (isFocus) {
          ctx.fillStyle = colors.bg
          ctx.globalAlpha = 0.92
          ctx.beginPath()
          if (ctx.roundRect) ctx.roundRect(box.x0 - 4, box.y0, box.x1 - box.x0 + 8, box.y1 - box.y0 + 2, 6)
          else ctx.rect(box.x0 - 4, box.y0, box.x1 - box.x0 + 8, box.y1 - box.y0 + 2)
          ctx.fill()
          ctx.globalAlpha = 1
        }
        ctx.textBaseline = 'top'
        ctx.fillStyle = isFocus ? colors.text : (roleColor(n) ?? colors.text)
        ctx.fillText(n.label, spot[0], top + 1)
      }
      // leyenda mientras se señala un punto con padres o hijas
      if (focus && (parents?.size || children?.size)) {
        ctx.globalAlpha = 1
        ctx.font = `12px ${colors.font}`
        ctx.textAlign = 'left'
        ctx.textBaseline = 'middle'
        let x = 14
        const y = height - 16
        for (const [label, color, count] of [
          [legend.current.parents, colors.accent, parents?.size ?? 0],
          [legend.current.children, colors.tag, children?.size ?? 0],
        ] as const) {
          if (!count) continue
          ctx.fillStyle = color
          ctx.beginPath()
          ctx.arc(x + 4, y, 4, 0, Math.PI * 2)
          ctx.fill()
          ctx.fillStyle = colors.text
          const text = `${label} (${count})`
          ctx.fillText(text, x + 13, y)
          x += 13 + ctx.measureText(text).width + 16
        }
      }
      ctx.globalAlpha = 1
    }
    drawRef.current = draw

    const resize = () => {
      const dpr = window.devicePixelRatio || 1
      width = wrap.clientWidth
      height = wrap.clientHeight
      canvas.width = Math.round(width * dpr)
      canvas.height = Math.round(height * dpr)
      canvas.style.width = `${width}px`
      canvas.style.height = `${height}px`
      draw()
    }
    const ro = new ResizeObserver(resize)
    ro.observe(wrap)
    resize()

    const sim: Simulation<Node, Link> = forceSimulation(nodes)
      .force('link', forceLink<Node, Link>(links).distance(55).strength(0.4))
      .force('charge', forceManyBody().strength(-140).distanceMax(500))
      // (sin forceCenter: al arrastrar una nota, todo el grafo se desplazaba
      // en sentido contrario, como si la cámara la persiguiera)
      // atracción suave al centro: las notas sueltas no se alejan sin fin
      .force('x', forceX(0).strength(0.07))
      .force('y', forceY(0).strength(0.07))
      .force('collide', forceCollide<Node>((n) => radius(n) + 3).strength(0.8))
      // menos rozamiento: los enlaces actúan como muelles y las notas rebotan
      .velocityDecay(0.26)
      // si casi todo ya estaba colocado, solo se ajusta un poco (sin saltos)
      .alpha(known >= nodes.length * 0.8 ? 0.08 : 1)
      .on('tick', () => {
        for (const n of nodes) positions.set(n.id, { x: n.x!, y: n.y! })
        draw()
      })

    // ── interacción ──
    const toWorld = (e: { clientX: number; clientY: number }) => {
      const rect = canvas.getBoundingClientRect()
      return {
        x: (e.clientX - rect.left - width / 2 - v.x) / v.k,
        y: (e.clientY - rect.top - height / 2 - v.y) / v.k,
      }
    }
    const pick = (e: { clientX: number; clientY: number }): Node | null => {
      const p = toWorld(e)
      let best: Node | null = null
      let bestD = Infinity
      for (const n of nodes) {
        const d = Math.hypot(n.x! - p.x, n.y! - p.y)
        // zona generosa alrededor de cada punto (con el cursor de mano cuesta apuntar)
        if (d < Math.max(radius(n) + 9 / v.k, 14 / v.k) && d < bestD) {
          best = n
          bestD = d
        }
      }
      return best
    }
    let drag: { node: Node | null; startX: number; startY: number; ox: number; oy: number; moved: boolean } | null = null
    /** Últimas posiciones del puntero: la velocidad al soltar (inercia). */
    let trail: { x: number; y: number; t: number }[] = []
    let glide = 0
    const stopGlide = () => cancelAnimationFrame(glide)
    const down = (e: PointerEvent) => {
      canvas.setPointerCapture(e.pointerId)
      stopGlide()
      const node = pick(e)
      drag = { node, startX: e.clientX, startY: e.clientY, ox: v.x, oy: v.y, moved: false }
      trail = [{ x: e.clientX, y: e.clientY, t: performance.now() }]
      if (node) {
        node.fx = node.x
        node.fy = node.y
        sim.alphaTarget(0.18).restart()
      }
    }
    const move = (e: PointerEvent) => {
      if (!drag) {
        const n = pick(e)
        if (n !== v.hover) {
          v.hover = n
          canvas.style.cursor = n ? 'pointer' : 'grab'
          draw()
        }
        return
      }
      if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) > 3) drag.moved = true
      trail.push({ x: e.clientX, y: e.clientY, t: performance.now() })
      if (trail.length > 6) trail.shift()
      if (drag.node) {
        const p = toWorld(e)
        drag.node.fx = p.x
        drag.node.fy = p.y
      } else {
        v.x = drag.ox + e.clientX - drag.startX
        v.y = drag.oy + e.clientY - drag.startY
        draw()
      }
    }
    const up = () => {
      if (!drag) return
      const { node, moved } = drag
      drag = null
      // velocidad del puntero en los últimos milisegundos (px/ms)
      const a = trail[0]
      const b = trail[trail.length - 1]
      const dt = b && a ? Math.max(1, b.t - a.t) : 1
      const vx = b && a && b.t - a.t < 160 ? (b.x - a.x) / dt : 0
      const vy = b && a && b.t - a.t < 160 ? (b.y - a.y) / dt : 0
      if (node) {
        node.fx = null
        node.fy = null
        // se suelta con impulso: sale lanzada y los enlaces la devuelven
        node.vx = (vx * 16) / v.k
        node.vy = (vy * 16) / v.k
        sim.alphaTarget(0).alpha(Math.max(sim.alpha(), 0.35)).restart()
        if (!moved) {
          if (node.kind === 'note') actions.current.onOpen(node.id)
          else if (node.kind === 'tag') actions.current.onOpenTag(node.label.slice(1))
        }
      } else if (moved && (vx || vy)) {
        // arrastre del lienzo: sigue deslizándose y frena poco a poco
        let sx = vx * 16
        let sy = vy * 16
        const step = () => {
          sx *= 0.9
          sy *= 0.9
          v.x += sx
          v.y += sy
          draw()
          if (Math.hypot(sx, sy) > 0.3) glide = requestAnimationFrame(step)
        }
        glide = requestAnimationFrame(step)
      }
    }
    // zoom suave: la rueda fija un objetivo y la vista se acerca a él
    let zoomTarget = v.k
    let zoomAt = { x: 0, y: 0 }
    let zooming = 0
    const zoomStep = () => {
      const k = v.k + (zoomTarget - v.k) * 0.22
      const done = Math.abs(zoomTarget - k) < 0.002
      const nk = done ? zoomTarget : k
      v.x = zoomAt.x - ((zoomAt.x - v.x) * nk) / v.k
      v.y = zoomAt.y - ((zoomAt.y - v.y) * nk) / v.k
      v.k = nk
      draw()
      zooming = done ? 0 : requestAnimationFrame(zoomStep)
    }
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      const rect = canvas.getBoundingClientRect()
      zoomAt = { x: e.clientX - rect.left - width / 2, y: e.clientY - rect.top - height / 2 }
      zoomTarget = Math.min(6, Math.max(0.15, zoomTarget * Math.exp(-e.deltaY * 0.0015)))
      if (!zooming) zooming = requestAnimationFrame(zoomStep)
    }
    const leave = () => {
      v.hover = null
      draw()
    }
    canvas.addEventListener('pointerdown', down)
    canvas.addEventListener('pointermove', move)
    canvas.addEventListener('pointerup', up)
    canvas.addEventListener('pointercancel', up)
    canvas.addEventListener('pointerleave', leave)
    canvas.addEventListener('wheel', wheel, { passive: false })
    const themeObs = new MutationObserver(() => {
      colors = palette()
      draw()
    })
    themeObs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'style'] })

    return () => {
      sim.stop()
      stopGlide()
      cancelAnimationFrame(zooming)
      ro.disconnect()
      themeObs.disconnect()
      canvas.removeEventListener('pointerdown', down)
      canvas.removeEventListener('pointermove', move)
      canvas.removeEventListener('pointerup', up)
      canvas.removeEventListener('pointercancel', up)
      canvas.removeEventListener('pointerleave', leave)
      canvas.removeEventListener('wheel', wheel)
    }
  }, [shown])

  // resaltar al buscar sin rehacer la simulación
  useEffect(() => drawRef.current(), [filter, current])

  const set = (patch: Partial<Settings>) => setSettings((s) => ({ ...s, ...patch }))
  const [options, setOptions] = useState<DOMRect | null>(null)

  return (
    <div className="graph-view">
      <div className="graph-toolbar">
        <div className="graph-modes" role="group">
          <button className={`graph-mode ${!settings.local ? 'is-active' : ''}`} onClick={() => set({ local: false })}>
            {tr('graph.global')}
          </button>
          <button
            className={`graph-mode ${settings.local ? 'is-active' : ''}`}
            disabled={!current}
            title={current ? tr('graph.localDesc') : tr('graph.localHint')}
            onClick={() => set({ local: true })}
          >
            {tr('graph.local')}
          </button>
        </div>
        <input className="graph-search" type="search" value={filter} placeholder={tr('graph.search')} onChange={(e) => setFilter(e.target.value)} />
        <button
          type="button"
          className={`sb-icon-btn graph-options-btn ${options ? 'is-active' : ''}`}
          data-popover-toggle
          title={tr('graph.options')}
          onClick={(e) => setOptions(options ? null : e.currentTarget.getBoundingClientRect())}
        >
          <SlidersHorizontal size={16} />
        </button>
      </div>
      {options ? <GraphOptions anchor={options} settings={settings} set={set} local={!!current} onClose={() => setOptions(null)} tr={tr} /> : null}
      <div className="graph-canvas" ref={wrapRef}>
        <canvas ref={canvasRef} aria-label={tr('graph.title')} />
        {shown && shown.nodes.length === 0 ? <p className="graph-empty">{tr('graph.empty')}</p> : null}
        {shown ? (
          <span className="graph-count">{tr('graph.count', { nodes: shown.nodes.length, links: shown.links.length })}</span>
        ) : null}
      </div>
    </div>
  )
}

/** Qué muestra el grafo: cada opción con su explicación; la profundidad del local, aparte. */
function GraphOptions({
  anchor,
  settings,
  set,
  local,
  onClose,
  tr,
}: {
  anchor: DOMRect
  settings: Settings
  set: (patch: Partial<Settings>) => void
  local: boolean
  onClose: () => void
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}) {
  const ref = useOutsideClose<HTMLDivElement>(onClose)
  const toggle = (key: 'tags' | 'attachments' | 'orphans' | 'missing' | 'subpages', label: I18nKey, desc: I18nKey) => (
    <label className="graph-toggle">
      <span className="graph-toggle-texts">
        <span className="graph-toggle-label">{tr(label)}</span>
        <span className="graph-toggle-desc">{tr(desc)}</span>
      </span>
      <input type="checkbox" className="switch" checked={settings[key]} onChange={(e) => set({ [key]: e.target.checked })} />
    </label>
  )
  return (
    <div ref={ref} className="context-menu graph-options" style={{ top: anchor.bottom + 6, right: Math.max(8, window.innerWidth - anchor.right) }}>
      <div className="menu-label">{tr('graph.show')}</div>
      {toggle('tags', 'graph.tags', 'graph.tagsDesc')}
      {toggle('attachments', 'graph.attachments', 'graph.attachmentsDesc')}
      {toggle('missing', 'graph.missing', 'graph.missingDesc')}
      {toggle('orphans', 'graph.orphans', 'graph.orphansDesc')}
      {toggle('subpages', 'graph.subpages', 'graph.subpagesDesc')}
      <div className="context-sep" />
      <div className="menu-label">{tr('graph.depth')}</div>
      <div className={`graph-depth ${local && settings.local ? '' : 'is-off'}`}>
        <span className="graph-toggle-desc">{tr('graph.depthDesc')}</span>
        <span className="graph-stepper">
          <button type="button" disabled={settings.depth <= 1} onClick={() => set({ depth: settings.depth - 1 })} aria-label="-1">
            <Minus size={14} />
          </button>
          <span>{settings.depth}</span>
          <button type="button" disabled={settings.depth >= 4} onClick={() => set({ depth: settings.depth + 1 })} aria-label="+1">
            <Plus size={14} />
          </button>
        </span>
      </div>
    </div>
  )
}
