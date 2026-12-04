import { useEffect, useMemo, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  EyeOff,
  FileText,
  Group,
  Image as ImageIcon,
  LayoutGrid,
  List,
  ListFilter,
  Map as MapIcon,
  MoreHorizontal,
  Paperclip,
  Table2,
  Trash2,
  X,
  type LucideIcon,
} from 'lucide-react'
import {
  addBaseView,
  dirOf,
  fileKind,
  groupLabel,
  Link,
  parseBase,
  propertyType,
  propId,
  removeBaseView,
  runBase,
  setBaseIn,
  type BaseConfig,
  type BaseFilter,
  type BaseResult,
  type BaseRow,
  type Value,
} from '@onyx/format'
import type { I18nKey } from '@onyx/i18n'
import { vaultFileUrl } from '../../api'
import { useDataset, type QueryActions } from '../../queryData'
import { QueryError } from './DataviewView'
import { PropEditor } from './PropEditor'
import { ValueView } from './ValueView'

interface Props {
  /** YAML de la base (archivo `.base` o bloque ` ```base `) */
  text: string
  /** Nota desde la que se ve (`this`) */
  from: string
  q: QueryActions
  /** Guarda cambios de la vista (orden, columnas…); sin él la configuración es de solo lectura */
  onChangeText?: (text: string) => void
  /** Vista inicial por nombre (`![[Libros.base#Pendientes]]`) */
  initialView?: string
  /** Clave para recordar la vista activa */
  storageKey?: string
  embedded?: boolean
  /** Cómo empezar, mientras la base está vacía */
  emptyHint?: string
}

const FILE_PROPS = ['file.name', 'file.basename', 'file.path', 'file.folder', 'file.ext', 'file.size', 'file.ctime', 'file.mtime', 'file.tags', 'file.links', 'file.backlinks']

/** Base de datos sobre las notas del vault (formato Bases de Obsidian). */
export function BaseView({ text, from, q, onChangeText, initialView, storageKey, embedded, emptyHint }: Props) {
  const data = useDataset(q.seq, q.lang)
  const parsed = useMemo((): { config: BaseConfig | null; error: string | null } => {
    try {
      return { config: parseBase(text), error: null }
    } catch (e) {
      return { config: null, error: (e as Error).message }
    }
  }, [text])
  const config = parsed.config
  const [viewIdx, setViewIdx] = useState(() => {
    const byName = initialView && config ? config.views.findIndex((v) => v.name.toLowerCase() === initialView.toLowerCase()) : -1
    if (byName >= 0) return byName
    try {
      return Number(storageKey ? localStorage.getItem(`onyx.baseview:${storageKey}`) : 0) || 0
    } catch {
      return 0
    }
  })
  const views = config?.views.length ? config.views : null
  const idx = views ? Math.min(viewIdx, views.length - 1) : 0
  useEffect(() => {
    try {
      if (storageKey) localStorage.setItem(`onyx.baseview:${storageKey}`, String(idx))
    } catch {
      /* sin almacenamiento: no pasa nada */
    }
  }, [idx, storageKey])

  const result = useMemo((): BaseResult | null => (config && data ? runBase(config, idx, data, from) : null), [config, data, idx, from])
  const [showFilters, setShowFilters] = useState(false)
  const [addingCol, setAddingCol] = useState(false)
  const [colMenu, setColMenu] = useState<string | null>(null)
  const [renamingView, setRenamingView] = useState<number | null>(null)
  const [newView, setNewView] = useState(false)
  // propiedades que existen en el vault (para añadir columnas y filtros)
  const known = useKnownProps(data, config)

  if (parsed.error) return <QueryError label="Base" message={parsed.error} />
  if (!config || !result || !data) return <div className="q-loading" />
  const view = config.views[idx] ?? { type: 'table', name: '', order: [], sort: [], columnSize: {}, filters: undefined }
  const edit = onChangeText
  const tr = q.tr
  const write = (path: (string | number)[], value: unknown) => {
    if (!edit) return
    // sin vistas en el archivo, la primera se crea al tocar algo
    let base = text
    if (!config.views.length) base = addBaseView(base, { type: 'table', name: tr('base.defaultView') })
    edit(setBaseIn(base, path, value))
  }
  const order = view.order.length ? view.order : ['file.name']
  const bare = (id: string) => propId(id).replace(/^note\./, '')

  const sortOf = (col: string) => view.sort.find((s) => propId(s.property) === col)?.direction ?? null
  const cycleSort = (col: string) => {
    const cur = sortOf(col)
    const next = cur === null ? 'ASC' : cur === 'ASC' ? 'DESC' : null
    write(['views', idx, 'sort'], next ? [{ property: bare(col), direction: next }] : undefined)
  }

  const total = result.total
  const rows = result.groups.flatMap((g) => g.rows)
  const folderHint = folderOf(view.filters) ?? folderOf(config.filters) ?? dirOf(from)

  const newRow = async () => {
    const props = { ...defaultsOf(config.filters), ...defaultsOf(view.filters) }
    await q.createNote(tr('note.untitled'), folderHint, props)
  }

  return (
    <div className={`base ${embedded ? 'is-embedded' : ''}`}>
      <div className="base-bar">
        <div className="base-tabs" role="tablist">
          {(views ?? [view]).map((v, i) =>
            renamingView === i ? (
              <input
                key={i}
                className="prop-input base-tab-input"
                autoFocus
                defaultValue={v.name}
                onBlur={(e) => {
                  setRenamingView(null)
                  if (e.target.value.trim() && e.target.value !== v.name) write(['views', i, 'name'], e.target.value.trim())
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
                  if (e.key === 'Escape') setRenamingView(null)
                }}
              />
            ) : (
              <button
                key={i}
                type="button"
                role="tab"
                aria-selected={i === idx}
                className={`base-tab ${i === idx ? 'is-active' : ''}`}
                onClick={() => setViewIdx(i)}
                onDoubleClick={() => edit && views && setRenamingView(i)}
                title={edit ? tr('base.renameViewHint') : undefined}
              >
                <span className="base-tab-icon">{(() => {
                  const Icon = VIEW_ICON[v.type] ?? Table2
                  return <Icon size={14} />
                })()}</span>
                {v.name || tr('base.defaultView')}
              </button>
            ),
          )}
          {edit ? (
            <span className="base-newview">
              <button type="button" className="btn-ghost btn-small" onClick={() => setNewView((x) => !x)} title={tr('base.addView')}>
                +
              </button>
              {newView ? (
                <div className="base-menu" onMouseLeave={() => setNewView(false)}>
                  {(['table', 'cards', 'list'] as const).map((type) => (
                    <button
                      key={type}
                      type="button"
                      onClick={() => {
                        setNewView(false)
                        // «Tabla», «Tabla 2»…: dos vistas no se llaman igual
                        const label = tr(`base.view.${type}` as I18nKey)
                        const taken = new Set(config.views.map((x) => x.name.toLowerCase()))
                        let name = label
                        for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${label} ${n}`
                        edit(addBaseView(text, { type, name, order: view.order.length ? view.order : undefined }))
                        setViewIdx(config.views.length)
                      }}
                    >
                      {(() => {
                        const Icon = VIEW_ICON[type]
                        return <Icon size={14} />
                      })()}{' '}
                      {tr(`base.view.${type}` as I18nKey)}
                    </button>
                  ))}
                  {views && views.length > 1 ? (
                    <button
                      type="button"
                      className="is-danger"
                      onClick={() => {
                        setNewView(false)
                        edit(removeBaseView(text, idx))
                        setViewIdx(Math.max(0, idx - 1))
                      }}
                    >
                      <Trash2 size={14} /> {tr('base.removeView')}
                    </button>
                  ) : null}
                </div>
              ) : null}
            </span>
          ) : null}
        </div>
        <div className="base-tools">
          <span className="base-count">{tr(total === 1 ? 'base.countOne' : 'base.count', { n: total })}</span>
          <button
            type="button"
            className={`btn-ghost btn-small ${showFilters ? 'is-active' : ''}`}
            onClick={() => setShowFilters((x) => !x)}
          >
            <ListFilter size={14} /> {tr('base.filters')}
            {countFilters(view.filters) ? <span className="base-badge">{countFilters(view.filters)}</span> : null}
          </button>
          <button type="button" className="btn-ghost btn-small" onClick={() => void newRow()} title={tr('base.newHint')}>
            + {tr('base.new')}
          </button>
        </div>
      </div>

      {showFilters ? (
        <FilterEditor
          filter={view.filters}
          global={config.filters}
          props={known}
          readOnly={!edit}
          tr={tr}
          onChange={(f) => write(['views', idx, 'filters'], f)}
        />
      ) : null}
      {result.errors.length ? <QueryError label="Base" message={result.errors.join(' · ')} /> : null}

      {view.type === 'cards' ? (
        <Cards result={result} image={view.image} q={q} />
      ) : view.type === 'list' ? (
        <ListView result={result} q={q} />
      ) : (
        <div className="q-table-wrap">
          <table className="q-table base-table">
            <thead>
              <tr>
                {result.columns.map((c) => (
                  <th key={c.id} style={view.columnSize[c.id] ? { width: view.columnSize[c.id] } : undefined}>
                    <span className="base-th">
                      <button type="button" className="base-th-label" onClick={() => edit && cycleSort(c.id)} title={edit ? tr('base.sortHint') : undefined}>
                        {columnLabel(c.id, c.label, tr)}
                        {sortOf(c.id) ? <span className="base-sort">{sortOf(c.id) === 'ASC' ? <ArrowUp size={13} /> : <ArrowDown size={13} />}</span> : null}
                      </button>
                      {edit ? (
                        <button type="button" className="base-th-more" onClick={() => setColMenu(colMenu === c.id ? null : c.id)} aria-label={tr('tree.more')}>
                          <MoreHorizontal size={14} />
                        </button>
                      ) : null}
                      {colMenu === c.id ? (
                        <div className="base-menu" onMouseLeave={() => setColMenu(null)}>
                          <button type="button" onClick={() => (setColMenu(null), write(['views', idx, 'sort'], [{ property: bare(c.id), direction: 'ASC' }]))}>
                            <ArrowUp size={14} /> {tr('base.sortAsc')}
                          </button>
                          <button type="button" onClick={() => (setColMenu(null), write(['views', idx, 'sort'], [{ property: bare(c.id), direction: 'DESC' }]))}>
                            <ArrowDown size={14} /> {tr('base.sortDesc')}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setColMenu(null)
                              const grouped = view.groupBy && propId(view.groupBy.property) === c.id
                              write(['views', idx, 'groupBy'], grouped ? undefined : { property: bare(c.id), direction: 'ASC' })
                            }}
                          >
                            <Group size={14} /> {view.groupBy && propId(view.groupBy.property) === c.id ? tr('base.ungroup') : tr('base.groupBy')}
                          </button>
                          {order.length > 1 ? (
                            <button
                              type="button"
                              className="is-danger"
                              onClick={() => (setColMenu(null), write(['views', idx, 'order'], order.filter((o) => propId(o) !== c.id)))}
                            >
                              <EyeOff size={14} /> {tr('base.hideColumn')}
                            </button>
                          ) : null}
                        </div>
                      ) : null}
                    </span>
                  </th>
                ))}
                {edit ? (
                  <th className="base-th-add">
                    <button type="button" className="btn-ghost btn-small" onClick={() => setAddingCol((x) => !x)} title={tr('base.addColumn')}>
                      +
                    </button>
                    {addingCol ? (
                      <div className="base-menu base-menu-right" onMouseLeave={() => setAddingCol(false)}>
                        {known
                          .filter((p) => !order.some((o) => propId(o) === propId(p)))
                          .map((p) => (
                            <button key={p} type="button" onClick={() => (setAddingCol(false), write(['views', idx, 'order'], [...order, bare(p)]))}>
                              {columnLabel(propId(p), bare(p), tr)}
                            </button>
                          ))}
                      </div>
                    ) : null}
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {result.groups.map((g, gi) => (
                <GroupRows key={gi} group={g} grouped={!!view.groupBy} columns={result.columns.map((c) => c.id)} extra={edit ? 1 : 0} q={q} />
              ))}
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={result.columns.length + (edit ? 1 : 0)} className="q-empty">
                    {tr('query.noResults')}
                    {emptyHint ? <p className="base-explain">{emptyHint}</p> : null}
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

const VIEW_ICON: Record<string, LucideIcon> = { table: Table2, cards: LayoutGrid, list: List, map: MapIcon }

function columnLabel(id: string, label: string, tr: QueryActions['tr']): string {
  if (label !== id.replace(/^note\./, '')) return label
  const key = `base.col.${id}` as I18nKey
  const t = tr(key)
  return t === key ? label.replace(/^formula\./, 'ƒ ') : t
}

function GroupRows({
  group,
  grouped,
  columns,
  extra,
  q,
}: {
  group: BaseResult['groups'][number]
  grouped: boolean
  columns: string[]
  extra: number
  q: QueryActions
}) {
  return (
    <>
      {grouped ? (
        <tr className="base-group">
          <td colSpan={columns.length + extra}>
            <span className="base-group-key">{groupLabel(group.key, q.lang) || q.tr('query.noValue')}</span>
            <span className="q-count">{group.rows.length}</span>
          </td>
        </tr>
      ) : null}
      {group.rows.map((r) => (
        <tr key={r.path}>
          {columns.map((c, i) => (
            <Cell key={c} id={c} value={r.values[i]} row={r} q={q} />
          ))}
          {extra ? <td /> : null}
        </tr>
      ))}
    </>
  )
}

function Cell({ id, value, row, q }: { id: string; value: Value; row: BaseRow; q: QueryActions }) {
  const [editing, setEditing] = useState(false)
  if (id === 'file.name' || id === 'file.basename') {
    return (
      <td className="base-name">
        <button type="button" className="q-link base-open" onClick={() => q.openNote(row.path)}>
          {row.row.isNote ? <FileText size={14} /> : fileKind(row.path) === 'image' ? <ImageIcon size={14} /> : <Paperclip size={14} />}
          <span>{String(value ?? '').replace(/\.md$/i, '')}</span>
        </button>
      </td>
    )
  }
  const key = id.startsWith('note.') ? id.slice(5) : null
  const fm = row.row.rec.frontmatter ?? {}
  const own = key !== null ? Object.keys(fm).find((k) => k === key || k.toLowerCase() === key.toLowerCase()) : undefined
  const inlineOnly = key !== null && own === undefined && row.row.rec.fields.some((f) => f.key.toLowerCase() === key.toLowerCase())
  const editable = key !== null && row.row.isNote && !inlineOnly
  if (editing && editable) {
    const name = own ?? key
    const raw = own !== undefined ? fm[own] : null
    const type = propertyType(name, raw, q.propertyTypes)
    return (
      <td className="base-cell is-editing">
        <PropEditor
          type={type}
          value={raw}
          autoFocus
          onChange={(v) => void q.setProperty(row.path, name, v)}
          onDone={() => setEditing(false)}
        />
      </td>
    )
  }
  return (
    <td
      className={`base-cell ${editable ? 'is-editable' : ''}`}
      onClick={() => editable && setEditing(true)}
      title={inlineOnly ? q.tr('base.inlineField') : undefined}
    >
      <PropValue id={id} value={value} q={q} />
    </td>
  )
}

function imageUrl(v: Value): string | null {
  if (v instanceof Link) return v.path && fileKind(v.path) === 'image' ? vaultFileUrl(v.path) : null
  if (typeof v === 'string') {
    if (/^https?:\/\//.test(v)) return v
    const clean = v.replace(/^!?\[\[|\]\]$/g, '')
    return fileKind(clean) === 'image' ? vaultFileUrl(clean) : null
  }
  if (Array.isArray(v)) return v.map(imageUrl).find(Boolean) ?? null
  return null
}

/** Propiedades que son un estado: su valor se ve como etiqueta de color. */
const STATUS = /^(note\.)?(estado|status|state|fase|stage|etapa|prioridad|priority)$/i
const TONES: [RegExp, string][] = [
  [/^(hecho|hecha|terminad|completad|le[ií]d|publicad|done|finished|complete|read$|published)/i, 'green'],
  [/^(en curso|en progreso|haciendo|leyendo|doing|in progress|reading|media|medium)/i, 'blue'],
  [/^(bloquead|cancelad|abandonad|blocked|cancel|dropped|urgente|urgent|alta$|high$)/i, 'danger'],
]

function PropValue({ id, value, q }: { id: string; value: Value; q: QueryActions }) {
  if (typeof value === 'string' && value && STATUS.test(id)) {
    const tone = TONES.find(([re]) => re.test(value.trim()))?.[1] ?? 'text-dim'
    return (
      <span className="base-status" style={{ '--tone': `var(--onyx-${tone})` } as React.CSSProperties}>
        {value}
      </span>
    )
  }
  return <ValueView value={value} lang={q.lang} onOpen={q.openNote} />
}

function Cards({ result, image, q }: { result: BaseResult; image?: string; q: QueryActions }) {
  const cols = result.columns.filter((c) => c.id !== 'file.name')
  const coverOf = (r: BaseRow) => (image ? imageUrl(r.row.prop(image.replace(/^note\./, '')) ?? null) : null)
  // sin ninguna portada, las tarjetas no reservan sitio para ella
  const covers = result.groups.some((g) => g.rows.some((r) => coverOf(r)))
  return (
    <div className="base-cards">
      {result.groups.flatMap((g) =>
        g.rows.map((r) => {
          const cover = coverOf(r)
          return (
            <button key={r.path} type="button" className="base-card" onClick={() => q.openNote(r.path)}>
              {cover ? (
                <img className="base-card-cover" src={cover} alt="" draggable={false} />
              ) : covers ? (
                <span className="base-card-cover is-empty">
                  <FileText size={28} strokeWidth={1.5} />
                </span>
              ) : null}
              <span className="base-card-title">{r.path.split('/').pop()!.replace(/\.md$/i, '')}</span>
              {cols.map((c) => {
                const v = r.values[result.columns.indexOf(c)]
                return v === null || v === '' ? null : (
                  <span key={c.id} className="base-card-prop">
                    <PropValue id={c.id} value={v} q={q} />
                  </span>
                )
              })}
            </button>
          )
        }),
      )}
    </div>
  )
}

function ListView({ result, q }: { result: BaseResult; q: QueryActions }) {
  const cols = result.columns.filter((c) => c.id !== 'file.name')
  return (
    <ul className="q-results base-list">
      {result.groups.flatMap((g) =>
        g.rows.map((r) => (
          <li key={r.path}>
            <button type="button" className="q-link" onClick={() => q.openNote(r.path)}>
              {r.path.split('/').pop()!.replace(/\.md$/i, '')}
            </button>
            {cols.map((c) => {
              const v = r.values[result.columns.indexOf(c)]
              return v === null || v === '' ? null : (
                <span key={c.id} className="base-list-prop">
                  <ValueView value={v} lang={q.lang} onOpen={q.openNote} />
                </span>
              )
            })}
          </li>
        )),
      )}
    </ul>
  )
}

/** Propiedades conocidas del vault: las de las notas, las fórmulas y las de archivo. */
function useKnownProps(data: ReturnType<typeof useDataset>, config: BaseConfig | null): string[] {
  return useMemo(() => {
    const seen = new Map<string, string>()
    for (const row of data?.rows ?? []) {
      for (const k of Object.keys(row.rec.frontmatter ?? {})) if (!seen.has(k.toLowerCase())) seen.set(k.toLowerCase(), k)
      for (const f of row.rec.fields) if (!seen.has(f.key.toLowerCase())) seen.set(f.key.toLowerCase(), f.key)
    }
    const notes = [...seen.values()].sort((a, b) => a.localeCompare(b)).map((k) => `note.${k}`)
    return [...notes, ...Object.keys(config?.formulas ?? {}).map((f) => `formula.${f}`), ...FILE_PROPS]
  }, [data, config])
}

// ── filtros ─────────────────────────────────────────────────────────────────

/** Condiciones de primer nivel (`and`) de un filtro, o null si es más complejo. */
function andList(f: BaseFilter | undefined): string[] | null {
  if (f === undefined) return []
  if (typeof f === 'string') return [f]
  if ('and' in f && f.and.every((x) => typeof x === 'string')) return f.and as string[]
  return null
}

function countFilters(f: BaseFilter | undefined): number {
  if (f === undefined) return 0
  if (typeof f === 'string') return f.trim() ? 1 : 0
  const items = 'and' in f ? f.and : 'or' in f ? f.or : f.not
  return items.length
}

/** Carpeta sugerida por un filtro `file.inFolder("x")` (para las filas nuevas). */
function folderOf(f: BaseFilter | undefined): string | null {
  for (const cond of andList(f) ?? []) {
    const m = /^file\.inFolder\(\s*"([^"]*)"\s*\)$/.exec(cond.trim())
    if (m) return m[1]
  }
  return null
}

/** Propiedades que una fila nueva necesita para cumplir los filtros simples. */
function defaultsOf(f: BaseFilter | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const cond of andList(f) ?? []) {
    const c = parseCondition(cond)
    if (c && c.op === '==' && c.prop.startsWith('note.')) out[c.prop.slice(5)] = c.value
    const tag = /^file\.hasTag\(\s*"([^"]+)"\s*\)$/.exec(cond.trim())
    if (tag) out.tags = [...((out.tags as string[]) ?? []), tag[1].replace(/^#/, '')]
  }
  return out
}

type CondOp = '==' | '!=' | '>' | '<' | '>=' | '<=' | 'contains' | '!contains' | 'empty' | '!empty'

interface Condition {
  prop: string
  op: CondOp
  value: string | number | boolean
}

const OPS: CondOp[] = ['==', '!=', 'contains', '!contains', '>', '<', '>=', '<=', 'empty', '!empty']

/** `estado == "x"`, `titulo.contains("a")`, `!fecha.isEmpty()` → condición editable. */
function parseCondition(src: string): Condition | null {
  const s = src.trim()
  const lit = (v: string): string | number | boolean | null => {
    if (/^".*"$/.test(v)) return v.slice(1, -1).replace(/\\"/g, '"')
    if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v)
    if (v === 'true' || v === 'false') return v === 'true'
    return null
  }
  const cmp = /^([\p{L}\p{N}_.-]+)\s*(==|!=|>=|<=|>|<)\s*(.+)$/u.exec(s)
  if (cmp) {
    const value = lit(cmp[3].trim())
    if (value !== null) return { prop: propId(cmp[1]), op: cmp[2] as CondOp, value }
  }
  const has = /^(!?)([\p{L}\p{N}_.-]+)\.contains\((".*")\)$/u.exec(s)
  if (has) return { prop: propId(has[2]), op: has[1] ? '!contains' : 'contains', value: lit(has[3]) as string }
  const empty = /^(!?)([\p{L}\p{N}_.-]+)\.isEmpty\(\)$/u.exec(s)
  if (empty) return { prop: propId(empty[2]), op: empty[1] ? '!empty' : 'empty', value: '' }
  return null
}

function conditionText(c: Condition): string {
  const prop = c.prop.replace(/^note\./, '')
  const v = typeof c.value === 'string' ? JSON.stringify(c.value) : String(c.value)
  switch (c.op) {
    case 'contains':
      return `${prop}.contains(${JSON.stringify(String(c.value))})`
    case '!contains':
      return `!${prop}.contains(${JSON.stringify(String(c.value))})`
    case 'empty':
      return `${prop}.isEmpty()`
    case '!empty':
      return `!${prop}.isEmpty()`
    default:
      return `${prop} ${c.op} ${v}`
  }
}

/** Valor tecleado → literal (número si lo parece). */
const typed = (text: string): string | number | boolean => (/^-?\d+(\.\d+)?$/.test(text.trim()) ? Number(text) : text === 'true' || text === 'false' ? text === 'true' : text)

function FilterEditor({
  filter,
  global,
  props,
  readOnly,
  tr,
  onChange,
}: {
  filter: BaseFilter | undefined
  global: BaseFilter | undefined
  props: string[]
  readOnly: boolean
  tr: QueryActions['tr']
  onChange: (f: BaseFilter | undefined) => void
}) {
  const list = andList(filter)
  const save = (items: string[]) => onChange(items.length ? { and: items } : undefined)
  return (
    <div className="base-filters">
      {global !== undefined ? (
        <div className="base-filter-global">
          {tr('base.globalFilter')}: <code>{filterText(global)}</code>
        </div>
      ) : null}
      {list === null ? (
        <div className="base-filter-global">
          {tr('base.complexFilter')}: <code>{filterText(filter!)}</code>
        </div>
      ) : (
        <>
          {list.map((cond, i) => {
            const c = parseCondition(cond)
            const replace = (text: string) => save(list.map((x, j) => (j === i ? text : x)))
            return (
              <div key={i} className="base-filter">
                {c ? (
                  <>
                    <select disabled={readOnly} value={c.prop} onChange={(e) => replace(conditionText({ ...c, prop: e.target.value }))}>
                      {(props.includes(c.prop) ? props : [c.prop, ...props]).map((p) => (
                        <option key={p} value={p}>
                          {columnLabel(p, p.replace(/^note\./, ''), tr)}
                        </option>
                      ))}
                    </select>
                    <select disabled={readOnly} value={c.op} onChange={(e) => replace(conditionText({ ...c, op: e.target.value as CondOp }))}>
                      {OPS.map((op) => (
                        <option key={op} value={op}>
                          {tr(`base.op.${op}` as I18nKey)}
                        </option>
                      ))}
                    </select>
                    {c.op === 'empty' || c.op === '!empty' ? null : (
                      <input
                        className="prop-input"
                        disabled={readOnly}
                        defaultValue={String(c.value)}
                        onBlur={(e) => e.target.value !== String(c.value) && replace(conditionText({ ...c, value: typed(e.target.value) }))}
                        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
                      />
                    )}
                  </>
                ) : (
                  <input
                    className="prop-input base-filter-raw"
                    disabled={readOnly}
                    defaultValue={cond}
                    onBlur={(e) => e.target.value !== cond && replace(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
                  />
                )}
                {readOnly ? null : (
                  <button type="button" className="btn-ghost btn-small" onClick={() => save(list.filter((_, j) => j !== i))} aria-label={tr('settings.calloutRemove')}>
                    <X size={14} />
                  </button>
                )}
              </div>
            )
          })}
          {readOnly ? null : (
            <button
              type="button"
              className="btn-ghost btn-small"
              onClick={() => save([...list, conditionText({ prop: props[0] ?? 'file.name', op: '!empty', value: '' })])}
            >
              + {tr('base.addFilter')}
            </button>
          )}
        </>
      )}
    </div>
  )
}

function filterText(f: BaseFilter): string {
  if (typeof f === 'string') return f
  if ('and' in f) return f.and.map(filterText).join(' && ')
  if ('or' in f) return f.or.map(filterText).join(' || ')
  return `!(${f.not.map(filterText).join(' || ')})`
}
