import { useEffect, useState } from 'react'

export interface ConfirmRequest {
  title: string
  body?: string
  confirm: string
  cancel: string
  danger?: boolean
  /**
   * Para lo que no se puede deshacer: hay que escribir este texto tal cual
   * (p. ej. el nombre del proyecto) para poder confirmar.
   */
  typeToConfirm?: { text: string; label: string }
  onConfirm: () => void
  /** Otra salida además de confirmar (p. ej. «Solo esta página») */
  alternative?: { label: string; run: () => void }
}

/** Confirmación propia (Intro acepta, Esc cancela): sin el diálogo nativo del webview. */
export function ConfirmDialog({ req, onClose }: { req: ConfirmRequest; onClose: () => void }) {
  const [typed, setTyped] = useState('')
  const ok = !req.typeToConfirm || typed === req.typeToConfirm.text
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      } else if (e.key === 'Enter' && ok) {
        e.preventDefault()
        onClose()
        req.onConfirm()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [req, onClose, ok])
  return (
    <div className="dialog-overlay" role="alertdialog" aria-modal="true" onMouseDown={onClose}>
      <div className="dialog confirm-dialog" onMouseDown={(e) => e.stopPropagation()}>
        <h2>{req.title}</h2>
        {req.body ? <p className="dialog-msg">{req.body}</p> : null}
        {req.typeToConfirm ? (
          <div className="dialog-label confirm-type">
            <span>
              {req.typeToConfirm.label} <strong className="confirm-type-text">{req.typeToConfirm.text}</strong>
            </span>
            <input
              autoFocus
              type="text"
              value={typed}
              spellCheck={false}
              autoComplete="off"
              onChange={(e) => setTyped(e.target.value)}
            />
          </div>
        ) : null}
        <div className="dialog-actions">
          <button type="button" className="btn-ghost" onClick={onClose}>
            {req.cancel}
          </button>
          {req.alternative ? (
            <button
              type="button"
              className="btn-secondary"
              onClick={() => {
                onClose()
                req.alternative!.run()
              }}
            >
              {req.alternative.label}
            </button>
          ) : null}
          <button
            type="button"
            autoFocus={!req.typeToConfirm}
            disabled={!ok}
            className={req.danger ? 'btn-danger' : 'btn-primary'}
            onClick={() => {
              onClose()
              req.onConfirm()
            }}
          >
            {req.confirm}
          </button>
        </div>
      </div>
    </div>
  )
}
