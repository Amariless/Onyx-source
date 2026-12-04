import { useMemo, useState } from 'react'
import { FileCode2, FileText, FileType2, type LucideIcon } from 'lucide-react'
import type { PageNode } from '@onyx/format'
import type { I18nKey } from '@onyx/i18n'
import { errorText } from '../api'
import { directPdf, runExport, type ExportDeps, type ExportFormat, type ExportOutcome } from '../exporter'
import { exportPlan, flatten } from '../exporter/plan'
import { isMobile } from '../platform'
import { useDialog } from '../dialogs'

interface Props {
  /** Lo que se exporta: una página (con sus subpáginas) o todo el proyecto */
  roots: PageNode[]
  /** Nombre visible y del archivo */
  name: string
  /** Todo el proyecto: siempre con subpáginas */
  project?: boolean
  deps: ExportDeps
  onDone: (outcome: ExportOutcome) => void
  onClose: () => void
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

const FORMATS: { id: ExportFormat; icon: LucideIcon; label: I18nKey; desc: I18nKey }[] = [
  { id: 'markdown', icon: FileText, label: 'export.markdown', desc: 'export.markdownDesc' },
  { id: 'html', icon: FileCode2, label: 'export.html', desc: 'export.htmlDesc' },
  { id: 'pdf', icon: FileType2, label: 'export.pdf', desc: 'export.pdfDesc' },
]

const FORMAT_KEY = 'onyx.export.format'
const SUBPAGES_KEY = 'onyx.export.subpages'

function remembered<T extends string>(key: string, fallback: T, valid: readonly string[]): T {
  try {
    const v = localStorage.getItem(key)
    return v && valid.includes(v) ? (v as T) : fallback
  } catch {
    return fallback
  }
}

function remember(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  } catch {
    // sin almacenamiento: la próxima vez empieza con lo de siempre
  }
}

/** «Exportar» (como el de Notion): formato, subpáginas y adónde se guarda. */
export function ExportDialog({ roots, name, project, deps, onDone, onClose, tr }: Props) {
  const mobile = isMobile()
  const [format, setFormat] = useState<ExportFormat>(() => {
    const f = remembered<ExportFormat>(FORMAT_KEY, 'markdown', ['markdown', 'html', 'pdf'])
    return f === 'pdf' && mobile ? 'markdown' : f
  })
  const [subpages, setSubpages] = useState(() => project || remembered(SUBPAGES_KEY, 'true', ['true', 'false']) === 'true')
  const [busy, setBusy] = useState<[number, number] | null>(null)
  const [error, setError] = useState<string | null>(null)

  const childCount = useMemo(() => flatten(exportPlan(roots, true)).length - roots.length, [roots])
  const withChildren = project || (subpages && childCount > 0)
  const total = withChildren ? childCount + roots.length : roots.length

  const summary = (() => {
    if (format === 'pdf') return tr(directPdf() ? 'export.toPdf' : 'export.toPrint', { n: total })
    if (total > 1) return tr('export.toZip', { n: total })
    return tr(format === 'html' ? 'export.toHtml' : 'export.toMd')
  })()

  const run = async () => {
    remember(FORMAT_KEY, format)
    if (!project) remember(SUBPAGES_KEY, String(subpages))
    setError(null)
    setBusy([0, 1])
    try {
      const outcome = await runExport({ roots, name, format, subpages: withChildren }, deps, (done, all) => setBusy([done, all]))
      if (outcome !== 'cancelled') onDone(outcome)
      else setBusy(null)
    } catch (e) {
      setError(errorText(deps.lang, e))
      setBusy(null)
    }
  }

  const dialog = useDialog(busy ? null : onClose)
  return (
    <div ref={dialog} className="dialog-overlay" role="dialog" aria-modal="true" aria-label={project ? tr('export.projectTitle', { name }) : tr('export.title', { name })} onClick={busy ? undefined : onClose}>
      <div className="dialog export-dialog" onClick={(e) => e.stopPropagation()}>
        <h2>{project ? tr('export.projectTitle', { name }) : tr('export.title', { name })}</h2>
        <div className="export-formats" role="radiogroup" aria-label={tr('export.format')}>
          {FORMATS.map(({ id, icon: Icon, label, desc }) => {
            const disabled = id === 'pdf' && mobile
            return (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={format === id}
                className={`export-format ${format === id ? 'is-active' : ''}`}
                disabled={!!busy || disabled}
                title={disabled ? tr('export.pdfDesktopOnly') : undefined}
                onClick={() => setFormat(id)}
              >
                <Icon size={20} strokeWidth={1.7} />
                <span className="export-format-label">{tr(label)}</span>
                <span className="export-format-desc">{tr(desc)}</span>
              </button>
            )
          })}
        </div>
        {project ? null : (
          <label className={`export-option ${childCount ? '' : 'is-disabled'}`}>
            <span>
              <span className="export-option-label">{tr('export.includeSubpages')}</span>
              <span className="export-option-hint">
                {childCount ? tr('export.subpageCount', { n: childCount }) : tr('export.noSubpages')}
              </span>
            </span>
            <input
              type="checkbox"
              className="switch"
              checked={subpages && childCount > 0}
              disabled={!childCount || !!busy}
              onChange={(e) => setSubpages(e.target.checked)}
            />
          </label>
        )}
        <p className="export-summary">{busy ? tr('export.busy', { done: Math.min(busy[0], busy[1]), total: busy[1] }) : summary}</p>
        {error ? <p className="error-text">{error}</p> : null}
        <div className="dialog-actions">
          <button className="btn-ghost" onClick={onClose} disabled={!!busy}>
            {tr('close.cancel')}
          </button>
          <button className="btn-primary" onClick={() => void run()} disabled={!!busy}>
            {busy ? tr('export.working') : tr('export.run')}
          </button>
        </div>
      </div>
    </div>
  )
}
