import { useEffect, useState } from 'react'
import { Check } from 'lucide-react'
import type { AiSettings as Settings } from '@onyx/format'
import type { I18nKey, Lang } from '@onyx/i18n'
import { api, errorText } from '../api'

interface Props {
  lang: Lang
  onSaved: (s: Settings) => void
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

const PROVIDERS = ['none', 'anthropic', 'ollama', 'openai'] as const
const MODEL_HINT: Record<string, string> = {
  anthropic: 'claude-opus-5-5',
  ollama: 'llama3.2',
  openai: 'gpt-4o-mini',
}
const URL_HINT: Record<string, string> = {
  anthropic: 'https://api.anthropic.com',
  ollama: 'http://localhost:11434',
  openai: 'https://api.openai.com',
}

/** Proveedor de IA: Claude, Ollama (local) o compatible con OpenAI. */
export function AiSettings({ lang, onSaved, tr }: Props) {
  const [s, setS] = useState<Settings | null>(null)
  const [key, setKey] = useState('')
  const [msg, setMsg] = useState<string | null>(null)
  useEffect(() => {
    api.aiSettings().then(setS).catch(() => setS({ provider: 'none', model: '', base_url: '', has_key: false }))
  }, [])
  if (!s) return <div className="q-loading" />

  const save = async (next: Settings, newKey?: string) => {
    try {
      const saved = await api.aiSaveSettings(next, newKey)
      setS(saved)
      setKey('')
      onSaved(saved)
      setMsg(tr('ai.saved'))
      window.setTimeout(() => setMsg(null), 2000)
    } catch (e) {
      setMsg(errorText(lang, e))
    }
  }
  const needsKey = s.provider === 'anthropic' || s.provider === 'openai'
  return (
    <div className="ai-settings">
      <div className="settings-options">
        {PROVIDERS.map((p) => (
          <button
            key={p}
            className={`settings-chip ${s.provider === p ? 'is-active' : ''}`}
            onClick={() => void save({ ...s, provider: p, model: '', base_url: '' })}
          >
            {tr(`ai.provider.${p}` as I18nKey)}
          </button>
        ))}
      </div>
      {s.provider !== 'none' ? (
        <>
          <p className="settings-hint">{tr(s.provider === 'ollama' ? 'ai.privacyLocal' : 'ai.privacyCloud')}</p>
          <label className="settings-field">
            <span className="settings-label">{tr('ai.model')}</span>
            <input
              value={s.model}
              placeholder={MODEL_HINT[s.provider]}
              spellCheck={false}
              onChange={(e) => setS({ ...s, model: e.target.value })}
              onBlur={() => void save(s)}
            />
          </label>
          {s.provider !== 'anthropic' ? (
            <label className="settings-field">
              <span className="settings-label">{tr('ai.url')}</span>
              <input
                value={s.base_url}
                placeholder={URL_HINT[s.provider]}
                spellCheck={false}
                onChange={(e) => setS({ ...s, base_url: e.target.value })}
                onBlur={() => void save(s)}
              />
            </label>
          ) : null}
          {needsKey || s.provider === 'ollama' ? (
            <div className="settings-field">
              <span className="settings-label">
                {tr('ai.key')} {s.has_key ? <span className="settings-badge">
                    <Check size={12} /> {tr('ai.keySaved')}
                  </span> : null}
              </span>
              <div className="sync-inline">
                <input
                  type="password"
                  value={key}
                  placeholder={s.has_key ? '••••••••' : s.provider === 'anthropic' ? 'sk-ant-…' : tr('ai.keyOptional')}
                  autoComplete="off"
                  onChange={(e) => setKey(e.target.value)}
                />
                <button className="btn-primary btn-small" disabled={!key.trim()} onClick={() => void save(s, key)}>
                  {tr('ai.saveKey')}
                </button>
                {s.has_key ? (
                  <button className="btn-ghost btn-small" onClick={() => void save(s, '')}>
                    {tr('ai.removeKey')}
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}
        </>
      ) : null}
      {msg ? <p className="settings-hint">{msg}</p> : null}
    </div>
  )
}
