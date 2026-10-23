import { useSyncExternalStore } from 'react'
import DOMPurify from 'dompurify'
import { noteName, type PluginInfo } from '@onyx/format'
import { api } from '../api'
import { workerSource } from './runtime'

export interface PluginCommand {
  pluginId: string
  pluginName: string
  id: string
  name: string
}

/** Lo que la app ofrece a los plugins (lo conecta App). */
export interface PluginEnv {
  activePath: () => string | null
  openLink: (target: string) => void
  notice: (text: string) => void
  /** Un plugin escribió en el vault: refrescar listas y la nota abierta */
  touched: (path: string) => void
}

interface Running {
  info: PluginInfo
  worker: Worker
  error: string | null
}

export interface PluginSnapshot {
  commands: PluginCommand[]
  /** lenguaje de bloque → id del plugin que lo dibuja */
  blocks: ReadonlyMap<string, string>
  statuses: string[]
  errors: Record<string, string>
}

const PERMISSION_FOR: Record<string, string> = {
  'vault.list': 'vault:read',
  'vault.read': 'vault:read',
  'vault.modify': 'vault:write',
  'vault.create': 'vault:write',
}

/**
 * Ejecuta los plugins activados, cada uno en su Web Worker. Los permisos del
 * manifiesto se comprueban aquí en cada llamada; el HTML que devuelven los
 * bloques se sanea antes de mostrarse.
 */
class PluginHost {
  private running = new Map<string, Running>()
  private commands: PluginCommand[] = []
  private blocks = new Map<string, string>()
  private statuses = new Map<string, string>()
  private errors: Record<string, string> = {}
  private listeners = new Set<() => void>()
  private snapshot: PluginSnapshot = { commands: [], blocks: new Map(), statuses: [], errors: {} }
  private seq = 0
  private waiting = new Map<number, { resolve: (html: string) => void; reject: (e: Error) => void }>()
  env: PluginEnv = { activePath: () => null, openLink: () => {}, notice: () => {}, touched: () => {} }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }
  getSnapshot = () => this.snapshot

  private emit() {
    this.snapshot = {
      commands: [...this.commands],
      blocks: new Map(this.blocks),
      statuses: [...this.statuses.values()],
      errors: { ...this.errors },
    }
    for (const fn of this.listeners) fn()
  }

  /** (Re)carga los plugins activados del vault. */
  async load(): Promise<PluginInfo[]> {
    this.unloadAll()
    let list: PluginInfo[] = []
    try {
      list = (await api.listPlugins()) ?? []
    } catch {
      return []
    }
    for (const info of list.filter((p) => p.enabled && !p.error)) {
      try {
        this.start(info, await api.pluginSource(info.id))
      } catch (e) {
        this.errors[info.id] = String(e)
      }
    }
    this.emit()
    return list
  }

  unloadAll() {
    for (const r of this.running.values()) {
      r.worker.postMessage({ type: 'unload' })
      window.setTimeout(() => r.worker.terminate(), 500)
    }
    this.running.clear()
    this.commands = []
    this.blocks.clear()
    this.statuses.clear()
    this.errors = {}
    for (const w of this.waiting.values()) w.reject(new Error('plugin descargado'))
    this.waiting.clear()
    this.emit()
  }

  private start(info: PluginInfo, code: string) {
    const manifest = { id: info.id, name: info.name, version: info.version }
    const url = URL.createObjectURL(new Blob([workerSource(manifest, code)], { type: 'text/javascript' }))
    const worker = new Worker(url)
    URL.revokeObjectURL(url)
    const run: Running = { info, worker, error: null }
    this.running.set(info.id, run)
    worker.onmessage = (e: MessageEvent) => void this.handle(run, e.data)
    worker.onerror = (e) => {
      e.preventDefault()
      this.fail(run, e.message || 'error en el plugin')
    }
  }

  private fail(run: Running, message: string) {
    run.error = message
    this.errors[run.info.id] = message
    console.warn(`onyx: plugin ${run.info.id}:`, message)
    this.emit()
  }

  private async handle(run: Running, m: Record<string, unknown>) {
    const id = run.info.id
    switch (m.type) {
      case 'register':
        if (m.kind === 'command') {
          this.commands = this.commands.filter((c) => !(c.pluginId === id && c.id === m.id))
          this.commands.push({ pluginId: id, pluginName: run.info.name, id: String(m.id), name: String(m.name) })
        } else if (m.kind === 'block') {
          this.blocks.set(String(m.lang).toLowerCase(), id)
        }
        this.emit()
        break
      case 'notice':
        this.env.notice(`${run.info.name}: ${String(m.text)}`)
        break
      case 'status': {
        const key = `${id}:${String(m.id)}`
        if (m.text === null) this.statuses.delete(key)
        else this.statuses.set(key, String(m.text))
        this.emit()
        break
      }
      case 'error':
        this.fail(run, String(m.message))
        break
      case 'blockResult': {
        const w = this.waiting.get(Number(m.id))
        if (!w) break
        this.waiting.delete(Number(m.id))
        if (m.error) w.reject(new Error(String(m.error)))
        else w.resolve(DOMPurify.sanitize(String(m.html ?? ''), { USE_PROFILES: { html: true, svg: true } }))
        break
      }
      case 'call': {
        const callId = m.id
        try {
          const value = await this.call(run.info, String(m.method), (m.args as unknown[]) ?? [])
          run.worker.postMessage({ type: 'result', id: callId, value })
        } catch (e) {
          run.worker.postMessage({ type: 'result', id: callId, error: e instanceof Error ? e.message : String(e) })
        }
        break
      }
    }
  }

  /** Llamada de un plugin a la app, con su permiso. */
  private async call(info: PluginInfo, method: string, args: unknown[]): Promise<unknown> {
    const needed = PERMISSION_FOR[method]
    if (needed && !info.permissions.includes(needed)) {
      throw new Error(`el plugin no tiene el permiso «${needed}» en su manifest.json`)
    }
    const file = (path: string) => ({
      path,
      name: path.split('/').pop() ?? path,
      basename: noteName(path),
      extension: path.split('.').pop() ?? '',
    })
    const path = String(args[0] ?? '')
    switch (method) {
      case 'vault.list':
        return (await api.listNotes()).map((n) => file(n.path))
      case 'vault.read':
        return api.readText(path)
      case 'vault.modify': {
        // el plugin trabaja con el texto completo (frontmatter incluido)
        const parsed = await api.parseFrontmatter(String(args[1] ?? ''))
        await api.writeNote(path, parsed.frontmatter ?? {}, parsed.body)
        this.env.touched(path)
        return null
      }
      case 'vault.create': {
        const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''
        const created = await api.createNote(noteName(path), noteName(path), dir, String(args[1] ?? ''))
        this.env.touched(created)
        return file(created)
      }
      case 'workspace.active': {
        const p = this.env.activePath()
        return p ? file(p) : null
      }
      case 'workspace.open':
        this.env.openLink(path)
        return null
      case 'data.load':
        return api.pluginData(info.id)
      case 'data.save':
        await api.savePluginData(info.id, args[0] ?? null)
        return null
      default:
        throw new Error(`función desconocida: ${method}`)
    }
  }

  runCommand(pluginId: string, id: string) {
    this.running.get(pluginId)?.worker.postMessage({ type: 'command', id })
  }

  /** HTML (saneado) de un bloque ```lenguaje``` que dibuja un plugin. */
  renderBlock(lang: string, source: string, notePath: string): Promise<string> {
    const pluginId = this.blocks.get(lang.toLowerCase())
    const run = pluginId ? this.running.get(pluginId) : undefined
    if (!run) return Promise.reject(new Error('plugin no cargado'))
    const id = ++this.seq
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject })
      run.worker.postMessage({ type: 'block', id, lang, source, path: notePath })
      window.setTimeout(() => {
        if (this.waiting.delete(id)) reject(new Error('el plugin tardó demasiado'))
      }, 8000)
    })
  }

  pluginName(id: string): string {
    return this.running.get(id)?.info.name ?? id
  }
}

export const pluginHost = new PluginHost()

export function usePlugins(): PluginSnapshot {
  return useSyncExternalStore(pluginHost.subscribe, pluginHost.getSnapshot)
}
