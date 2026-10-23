import { useEffect, useState } from 'react'
import type { PluginInfo } from '@onyx/format'
import type { I18nKey, Lang } from '@onyx/i18n'
import { api, errorText } from '../api'
import { usePlugins } from '../plugins/host'

interface Props {
  lang: Lang
  /** Activar o desactivar recarga los plugins en la app */
  onChanged: () => void
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

const PERMISSION_LABEL: Record<string, I18nKey> = {
  'vault:read': 'plugins.perm.read',
  'vault:write': 'plugins.perm.write',
}

/** Plugins del vault (`.onyx/plugins/<id>/`): activar con sus permisos a la vista. */
export function PluginsSettings({ lang, onChanged, tr }: Props) {
  const [list, setList] = useState<PluginInfo[] | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const { errors } = usePlugins()
  useEffect(() => {
    api
      .listPlugins()
      .then(setList)
      .catch(() => setList([]))
  }, [])

  const toggle = async (p: PluginInfo) => {
    if (!p.enabled) {
      const perms = p.permissions.map((x) => tr(PERMISSION_LABEL[x] ?? 'plugins.perm.unknown', { perm: x }))
      const ok = window.confirm(
        tr('plugins.confirm', { name: p.name }) + (perms.length ? `\n\n• ${perms.join('\n• ')}` : `\n\n${tr('plugins.noPerms')}`),
      )
      if (!ok) return
    }
    try {
      setList(await api.setPluginEnabled(p.id, !p.enabled))
      onChanged()
    } catch (e) {
      setMsg(errorText(lang, e))
    }
  }

  return (
    <div className="plugins-settings">
      <p className="settings-hint">{tr('plugins.desc')}</p>
      {list === null ? <div className="q-loading" /> : null}
      {list?.length === 0 ? <p className="settings-hint">{tr('plugins.empty')}</p> : null}
      <ul className="plugins-list">
        {list?.map((p) => (
          <li key={p.id} className="plugin-row">
            <label className="settings-check">
              <input type="checkbox" checked={p.enabled} disabled={!!p.error} onChange={() => void toggle(p)} />
              <span>
                <b>{p.name}</b> {p.version ? <span className="settings-hint">v{p.version}</span> : null}
                {p.description ? <span className="plugin-desc">{p.description}</span> : null}
              </span>
            </label>
            {p.error || errors[p.id] ? <span className="error-text">{p.error ?? errors[p.id]}</span> : null}
          </li>
        ))}
      </ul>
      {msg ? <p className="error-text">{msg}</p> : null}
    </div>
  )
}
