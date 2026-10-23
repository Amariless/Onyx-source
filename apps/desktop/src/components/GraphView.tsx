import { useEffect, useMemo, useRef, useState } from 'react'
import {
  forceCenter,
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
}

const DEFAULTS: Settings = { local: false, depth: 1, tags: false, attachments: false, orphans: true, missing: false }

function loadSettings(): Settings {
  try {
    return { ...DEFAULTS, ...(JSON.parse(localStorage.getItem('onyx.graph') ?? '{}') as Partial<Settings>) }
  } catch {
    return DEFAULTS
  }
}

const radius = (n: Node) => 3 + Math.sqrt(n.degree) * 1.6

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
            local,
            exclude,
          })
        : null,
    // `local` se recrea en cada render: se compara por sus valores
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [records, settings.tags, settings.attachments, settings.orphans, settings.missing, local?.path, local?.depth, exclude],
  )

  // estado mutable de la vista (no provoca renders)
  const view = useRef({ x: 0, y: 0, k: 1, hover: null as Node | null, filter: '', current: null as string | null })
  view.current.filter = filter.trim().toLowerCase()
  view.current.current = current
  const drawRef = useRef<() => void>(() => {})
  // los clics usan siempre las acciones actuales sin rehacer la simulación
  const actions = useRef({ onOpen, onOpenTag })
  actions.current = { onOpen, onOpenTag }

  useEffect(() => {
    const canvas = canvasRef.current
    const wrap = wrapRef.current
    if (!canvas || !wrap || !graph) return
    const ctx = canvas.getContext('2d')!
    const nodes: Node[] = graph.nodes.map((n) => ({ ...n }))
    const byId = new Map(nodes.map((n) => [n.id, n]))
    const links: Link[] = graph.links.map((l) => ({ source: byId.get(l.source)!, target: byId.get(l.target)! }))
    const neighbors = new Map<string, Set<string>>()
    for (const l of graph.links) {
      if (!neighbors.has(l.source)) neighbors.set(l.source, new Set())
      if (!neighbors.has(l.target)) neighbors.set(l.target, new Set())
      neighbors.get(l.source)!.add(l.target)
      neighbors.get(l.target)!.add(l.source)
    }
    let colors = palette()
    let width = 0
    let height = 0
    const v = view.current
    v.x = 0
    v.y = 0
    v.k = nodes.length < 20 ? 1.6 : nodes.length > 300 ? 0.6 : 1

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
        ctx.strokeStyle = on ? colors.accent : colors.node
        ctx.globalAlpha = focus && !on ? 0.08 : on ? 0.9 : 0.35
        ctx.beginPath()
        ctx.moveTo(s.x!, s.y!)
        ctx.lineTo(t.x!, t.y!)
        ctx.stroke()
      }
      for (const n of nodes) {
        const r = radius(n)
        ctx.globalAlpha = lit(n) || match(n) ? 1 : 0.2
        ctx.fillStyle =
          n === focus || n.id === v.current || match(n)
            ? colors.accent
            : n.kind === 'tag'
              ? colors.tag
              : n.kind === 'file'
                ? colors.file
                : colors.node
        ctx.beginPath()
        ctx.arc(n.x!, n.y!, n.kind === 'missing' ? r * 0.8 : r, 0, Math.PI * 2)
        if (n.kind === 'missing') {
          ctx.strokeStyle = colors.node
          ctx.stroke()
        } else {
          ctx.fill()
        }
      }
      // etiquetas: al acercarse, las más conectadas, y las resaltadas
      ctx.font = `${12 / Math.max(v.k, 0.6)}px ${colors.font}`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'top'
      ctx.fillStyle = colors.text
      for (const n of nodes) {
        const show =
          n === focus || near?.has(n.id) || match(n) || n.id === v.current || labelAll || v.k > 1.4 || n.degree > 8 / v.k
        if (!show) continue
        ctx.globalAlpha = lit(n) || match(n) ? 1 : 0.25
        ctx.fillText(n.label, n.x!, n.y! + radius(n) + 2)
      }
      ctx.restore()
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
      .force('center', forceCenter(0, 0))
      // atracción suave al centro: las notas sueltas no se alejan sin fin
      .force('x', forceX(0).strength(0.07))
      .force('y', forceY(0).strength(0.07))
      .force('collide', forceCollide<Node>((n) => radius(n) + 3))
      .on('tick', draw)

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
        if (d < Math.max(radius(n) + 4 / v.k, 6 / v.k) && d < bestD) {
          best = n
          bestD = d
        }
      }
      return best
    }
    let drag: { node: Node | null; startX: number; startY: number; ox: number; oy: number; moved: boolean } | null = null
    const down = (e: PointerEvent) => {
      canvas.setPointerCapture(e.pointerId)
      const node = pick(e)
      drag = { node, startX: e.clientX, startY: e.clientY, ox: v.x, oy: v.y, moved: false }
      if (node) {
        node.fx = node.x
        node.fy = node.y
        sim.alphaTarget(0.25).restart()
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
      if (node) {
        node.fx = null
        node.fy = null
        sim.alphaTarget(0)
        if (!moved) {
          if (node.kind === 'note') actions.current.onOpen(node.id)
          else if (node.kind === 'tag') actions.current.onOpenTag(node.label.slice(1))
        }
      }
    }
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      const rect = canvas.getBoundingClientRect()
      const mx = e.clientX - rect.left - width / 2
      const my = e.clientY - rect.top - height / 2
      const k = Math.min(6, Math.max(0.15, v.k * Math.exp(-e.deltaY * 0.0015)))
      v.x = mx - ((mx - v.x) * k) / v.k
      v.y = my - ((my - v.y) * k) / v.k
      v.k = k
      draw()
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
      ro.disconnect()
      themeObs.disconnect()
      canvas.removeEventListener('pointerdown', down)
      canvas.removeEventListener('pointermove', move)
      canvas.removeEventListener('pointerup', up)
      canvas.removeEventListener('pointercancel', up)
      canvas.removeEventListener('pointerleave', leave)
      canvas.removeEventListener('wheel', wheel)
    }
  }, [graph])

  // resaltar al buscar sin rehacer la simulación
  useEffect(() => drawRef.current(), [filter, current])

  const set = (patch: Partial<Settings>) => setSettings((s) => ({ ...s, ...patch }))
  const check = (key: 'tags' | 'attachments' | 'orphans' | 'missing', label: I18nKey) => (
    <label className="graph-check">
      <input type="checkbox" checked={settings[key]} onChange={(e) => set({ [key]: e.target.checked })} />
      {tr(label)}
    </label>
  )

  return (
    <div className="graph-view">
      <div className="graph-toolbar">
        <div className="settings-options">
          <button className={`settings-chip ${!settings.local ? 'is-active' : ''}`} onClick={() => set({ local: false })}>
            {tr('graph.global')}
          </button>
          <button
            className={`settings-chip ${settings.local ? 'is-active' : ''}`}
            disabled={!current}
            title={current ? undefined : tr('graph.localHint')}
            onClick={() => set({ local: true })}
          >
            {tr('graph.local')}
          </button>
          {settings.local ? (
            <label className="graph-depth">
              {tr('graph.depth')}
              <input type="range" min={1} max={4} value={settings.depth} onChange={(e) => set({ depth: Number(e.target.value) })} />
              {settings.depth}
            </label>
          ) : null}
        </div>
        <div className="graph-filters">
          {check('tags', 'graph.tags')}
          {check('attachments', 'graph.attachments')}
          {check('missing', 'graph.missing')}
          {check('orphans', 'graph.orphans')}
          <input
            className="graph-search"
            type="search"
            value={filter}
            placeholder={tr('graph.search')}
            onChange={(e) => setFilter(e.target.value)}
          />
        </div>
      </div>
      <div className="graph-canvas" ref={wrapRef}>
        <canvas ref={canvasRef} aria-label={tr('graph.title')} />
        {graph && graph.nodes.length === 0 ? <p className="graph-empty">{tr('graph.empty')}</p> : null}
        {graph ? (
          <span className="graph-count">{tr('graph.count', { nodes: graph.nodes.length, links: graph.links.length })}</span>
        ) : null}
      </div>
    </div>
  )
}
