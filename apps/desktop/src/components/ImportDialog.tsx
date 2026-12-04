import { useState } from 'react'
import type { ImportReport } from '@onyx/format'
import type { I18nKey, Lang } from '@onyx/i18n'
import { api, errorText } from '../api'
import { useDialog } from '../dialogs'

interface Props {
  lang: Lang
  /** Tras importar: refrescar y abrir la carpeta nueva */
  onDone: (report: ImportReport) => void
  onClose: () => void
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

/** Importar desde Notion («Markdown y CSV» o «HTML»; .zip, .rar o carpeta). */
export function ImportDialog({ lang, onDone, onClose, tr }: Props) {
  const [folder, setFolder] = useState('Notion')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [report, setReport] = useState<ImportReport | null>(null)

  const run = async (pick: () => Promise<string | null>) => {
    const source = await pick()
    if (!source) return
    setBusy(true)
    setMsg(null)
    try {
      const r = await api.importNotion(source, folder.trim() || 'Notion')
      setReport(r)
      onDone(r)
    } catch (e) {
      setMsg(errorText(lang, e))
    } finally {
      setBusy(false)
    }
  }

  const dialog = useDialog(busy ? null : onClose)
  return (
    <div ref={dialog} className="dialog-overlay" role="dialog" aria-modal="true" aria-label={tr('import.title')} onClick={busy ? undefined : onClose}>
      <div className="dialog import-dialog" onClick={(e) => e.stopPropagation()}>
        <h2>{tr('import.title')}</h2>
        {report ? (
          <p className="dialog-msg">
            {tr('import.done', { notes: report.notes, bases: report.bases, files: report.files, folder: report.folder })}
          </p>
        ) : (
          <>
            <p className="dialog-msg">{tr('import.desc')}</p>
            <div className="dialog-label">
              {tr('import.folder')}
              <input value={folder} onChange={(e) => setFolder(e.target.value)} disabled={busy} />
            </div>
            <div className="import-actions">
              <button className="btn-primary" disabled={busy} onClick={() => void run(api.chooseArchive)}>
                {busy ? tr('import.busy') : tr('import.zip')}
              </button>
              <button className="btn-ghost" disabled={busy} onClick={() => void run(api.chooseVaultFolder)}>
                {tr('import.dir')}
              </button>
            </div>
          </>
        )}
        {msg ? <p className="error-text">{msg}</p> : null}
        <div className="dialog-actions">
          <button className="btn-ghost" onClick={onClose} disabled={busy}>
            {tr('sync.close')}
          </button>
        </div>
      </div>
    </div>
  )
}
