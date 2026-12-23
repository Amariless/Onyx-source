/**
 * La simulación de fuerzas del grafo, fuera del hilo de la interfaz. Con
 * miles de notas cada paso tarda decenas o cientos de milisegundos: en el
 * hilo principal congelaba la ventana más de un minuto. Aquí calcula a su
 * ritmo y manda las posiciones; la interfaz solo dibuja la última.
 */
import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY, type Simulation, type SimulationNodeDatum } from 'd3-force'

interface N extends SimulationNodeDatum {
  r: number
}

export type ToWorker =
  /** `pos`: x, y por nodo (NaN = sin sitio aún); `links`: pares de índices */
  | { type: 'init'; pos: Float32Array; radius: Float32Array; links: Uint32Array; alpha: number }
  | { type: 'fix'; i: number; x: number; y: number }
  | { type: 'free'; i: number; vx: number; vy: number }
  | { type: 'heat'; target: number; alpha?: number }
  | { type: 'stop' }

export type FromWorker = { type: 'tick'; pos: Float32Array; alpha: number } | { type: 'end' }

let sim: Simulation<N, undefined> | null = null
let nodes: N[] = []

const post = (m: FromWorker, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer)

function send() {
  const pos = new Float32Array(nodes.length * 2)
  for (let i = 0; i < nodes.length; i++) {
    pos[i * 2] = nodes[i].x!
    pos[i * 2 + 1] = nodes[i].y!
  }
  post({ type: 'tick', pos, alpha: sim?.alpha() ?? 0 }, [pos.buffer])
}

self.onmessage = (e: MessageEvent<ToWorker>) => {
  const m = e.data
  if (m.type === 'init') {
    nodes = Array.from(m.radius, (r, i) => {
      const x = m.pos[i * 2]
      const y = m.pos[i * 2 + 1]
      return Number.isNaN(x) ? { r } : { r, x, y }
    })
    const links = []
    for (let i = 0; i < m.links.length; i += 2) links.push({ source: m.links[i], target: m.links[i + 1] })
    // mismas fuerzas que en GraphView; con muchísimos puntos, sin colisiones
    // (lo más caro) y enfriando antes
    const huge = nodes.length > 3000
    sim = forceSimulation(nodes)
      .force('link', forceLink(links).distance(55).strength(0.4))
      .force('charge', forceManyBody().strength(-140).distanceMax(500).theta(huge ? 1.1 : 0.9))
      .force('x', forceX(0).strength(0.07))
      .force('y', forceY(0).strength(0.07))
      .velocityDecay(0.26)
      .alphaDecay(huge ? 0.04 : 0.0228)
      .alpha(m.alpha)
      .on('tick', send)
      .on('end', () => post({ type: 'end' }))
    if (!huge) sim.force('collide', forceCollide<N>((n) => n.r + 3).strength(0.8))
  } else if (!sim) {
    return
  } else if (m.type === 'fix') {
    nodes[m.i].fx = m.x
    nodes[m.i].fy = m.y
  } else if (m.type === 'free') {
    const n = nodes[m.i]
    n.fx = null
    n.fy = null
    n.vx = m.vx
    n.vy = m.vy
  } else if (m.type === 'heat') {
    sim.alphaTarget(m.target)
    if (m.alpha !== undefined) sim.alpha(Math.max(sim.alpha(), m.alpha))
    sim.restart()
  } else if (m.type === 'stop') {
    sim.stop()
    self.close()
  }
}
