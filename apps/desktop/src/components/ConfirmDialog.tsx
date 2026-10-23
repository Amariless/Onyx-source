import { useEffect } from 'react'

export interface ConfirmRequest {
  title: string
  body?: string
  confirm: string
  cancel: string
  danger?: boolean
  onConfirm: () => void
}

/** Confirmación propia (Intro acepta, Esc cancela): sin el diálogo nativo del webview. */
export function ConfirmDialog({ req, onClose }: { req: ConfirmRequest; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      } else if (e.key === 'Enter') {
        e.preventDefault()
        onClose()
        req.onConfirm()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [req, onClose])
  return (
    <div className="dialog-overlay" role="alertdialog" aria-modal="true" onMouseDown={onClose}>
      <div className="dialog confirm-dialog" onMouseDown={(e) => e.stopPropagation()}>
        <h2>{req.title}</h2>
        {req.body ? <p className="dialog-msg">{req.body}</p> : null}
        <div className="dialog-actions">
          <button type="button" className="btn-ghost" onClick={onClose}>
            {req.cancel}
          </button>
          <button
            type="button"
            autoFocus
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
