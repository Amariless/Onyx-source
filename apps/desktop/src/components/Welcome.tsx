import { useState } from 'react'
import type { I18nKey } from '@onyx/i18n'

interface Props {
  onChoose: () => void
  /** Clona un vault remoto (URL HTTPS; token solo para repos privados) */
  onClone: (url: string, token: string) => Promise<void>
  error: string | null
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

export function Welcome({ onChoose, onClone, error, tr }: Props) {
  const [cloning, setCloning] = useState(false)
  const [url, setUrl] = useState('')
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <div className="welcome">
      <div className="welcome-card">
        <div className="welcome-logo" aria-hidden="true">
          ◆
        </div>
        <h1>{tr('welcome.title')}</h1>
        <p className="welcome-tagline">{tr('app.tagline')}</p>
        <p className="welcome-desc">{tr('welcome.desc')}</p>
        <button className="btn-primary" onClick={onChoose}>
          {tr('welcome.choose')}
        </button>
        {cloning ? (
          <div className="welcome-clone">
            <p className="settings-hint">{tr('welcome.cloneDesc')}</p>
            <input
              value={url}
              placeholder="https://github.com/usuario/notas.git"
              onChange={(e) => setUrl(e.target.value)}
              spellCheck={false}
              autoFocus
            />
            <input
              type="password"
              value={token}
              placeholder={tr('welcome.cloneToken')}
              onChange={(e) => setToken(e.target.value)}
              spellCheck={false}
              autoComplete="off"
            />
            <button
              className="btn-primary"
              disabled={!url.trim() || busy}
              onClick={async () => {
                setBusy(true)
                await onClone(url.trim(), token)
                setBusy(false)
              }}
            >
              {busy ? tr('sync.busy') : tr('welcome.cloneGo')}
            </button>
          </div>
        ) : (
          <button className="link-button" onClick={() => setCloning(true)}>
            {tr('welcome.clone')}
          </button>
        )}
        {error ? <p className="error-text">{error}</p> : null}
      </div>
    </div>
  )
}
