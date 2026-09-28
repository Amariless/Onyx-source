import type { I18nKey } from '@onyx/i18n'

interface Props {
  onChoose: () => void
  error: string | null
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

export function Welcome({ onChoose, error, tr }: Props) {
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
        {error ? <p className="error-text">{error}</p> : null}
      </div>
    </div>
  )
}
