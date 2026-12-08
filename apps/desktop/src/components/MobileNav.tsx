import { useEffect, useState, type ReactNode } from 'react'
import { House, ListChecks, PanelLeft, Plus, Search } from 'lucide-react'
import type { I18nKey } from '@onyx/i18n'

interface Props {
  /** Qué está a la vista, para marcar su botón */
  active: 'home' | 'pages' | 'tasks' | null
  onHome: () => void
  onPages: () => void
  onNew: () => void
  onSearch: () => void
  onTasks: () => void
  tr: (key: I18nKey) => string
}

/** ¿Tiene el foco algo en lo que se escribe? (entonces está el teclado) */
function typing() {
  const el = document.activeElement as HTMLElement | null
  if (!el) return false
  return el.isContentEditable || el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !['checkbox', 'radio', 'button'].includes((el as HTMLInputElement).type))
}

/**
 * Barra de abajo del móvil: lo que en el escritorio está siempre a la vista
 * en la barra lateral, al alcance del pulgar. Mientras se escribe se aparta
 * (el teclado y la barra de edición ocupan ese sitio).
 */
export function MobileNav({ active, onHome, onPages, onNew, onSearch, onTasks, tr }: Props) {
  const [hidden, setHidden] = useState(typing)
  useEffect(() => {
    // focusout llega antes de que el foco pase a otro campo: se mira después
    const check = () => window.setTimeout(() => setHidden(typing()), 0)
    document.addEventListener('focusin', check)
    document.addEventListener('focusout', check)
    return () => {
      document.removeEventListener('focusin', check)
      document.removeEventListener('focusout', check)
    }
  }, [])
  useEffect(() => {
    document.documentElement.classList.toggle('has-mobile-nav', !hidden)
    return () => document.documentElement.classList.remove('has-mobile-nav')
  }, [hidden])

  const item = (icon: ReactNode, label: string, run: () => void, on = false, cls = '') => (
    <button type="button" className={`mnav-item ${on ? 'is-active' : ''} ${cls}`} onClick={run} aria-current={on ? 'page' : undefined}>
      <span className="mnav-icon">{icon}</span>
      <span className="mnav-label">{label}</span>
    </button>
  )
  if (hidden) return null
  return (
    <nav className="mobile-nav" aria-label={tr('nav.mobile')}>
      {item(<House size={21} />, tr('nav.home'), onHome, active === 'home')}
      {item(<PanelLeft size={21} />, tr('sidebar.pages'), onPages, active === 'pages')}
      {item(<Plus size={22} />, tr('nav.new'), onNew, false, 'is-new')}
      {item(<Search size={21} />, tr('sidebar.search'), onSearch)}
      {item(<ListChecks size={21} />, tr('nav.tasks'), onTasks, active === 'tasks')}
    </nav>
  )
}
