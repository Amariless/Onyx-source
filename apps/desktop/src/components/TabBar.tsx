import { useState, type ReactNode } from 'react'
import { Plus, X } from 'lucide-react'
import type { I18nKey } from '@onyx/i18n'

export interface TabInfo {
  id: number
  label: string
  icon: ReactNode
  title?: string
}

interface Props {
  tabs: TabInfo[]
  active: number
  onSelect: (id: number) => void
  onClose: (id: number) => void
  onNew: () => void
  /** Arrastrar una pestaña sobre otra: va a su sitio */
  onMove: (id: number, toIndex: number) => void
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

/**
 * Pestañas de páginas abiertas (solo en el escritorio y solo con dos o más:
 * con una, la barra no aparece). Clic central o la X cierran.
 */
export function TabBar({ tabs, active, onSelect, onClose, onNew, onMove, tr }: Props) {
  const [dragging, setDragging] = useState<number | null>(null)
  const [over, setOver] = useState<number | null>(null)
  return (
    <div className="tab-bar" role="tablist" aria-label={tr('tabs.label')}>
      {tabs.map((t) => (
        <div
          key={t.id}
          role="tab"
          tabIndex={0}
          aria-selected={t.id === active}
          className={`tab ${t.id === active ? 'is-active' : ''} ${dragging === t.id ? 'is-dragging' : ''} ${over === t.id && dragging !== t.id ? 'is-drop' : ''}`}
          draggable
          onDragStart={(e) => {
            setDragging(t.id)
            e.dataTransfer.effectAllowed = 'move'
            e.dataTransfer.setData('application/x-onyx-tab', String(t.id))
          }}
          onDragOver={(e) => {
            if (dragging === null) return
            e.preventDefault()
            setOver(t.id)
          }}
          onDragLeave={() => setOver((o) => (o === t.id ? null : o))}
          onDrop={(e) => {
            e.preventDefault()
            if (dragging !== null && dragging !== t.id) onMove(dragging, tabs.findIndex((x) => x.id === t.id))
            setDragging(null)
            setOver(null)
          }}
          onDragEnd={() => {
            setDragging(null)
            setOver(null)
          }}
          title={t.title ?? t.label}
          onMouseDown={(e) => {
            // clic central: cerrar (sin el desplazamiento automático del navegador)
            if (e.button === 1) e.preventDefault()
          }}
          onAuxClick={(e) => {
            if (e.button === 1) onClose(t.id)
          }}
          onClick={() => onSelect(t.id)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault()
              onSelect(t.id)
            }
          }}
        >
          <span className="tab-icon">{t.icon}</span>
          <span className="tab-label">{t.label}</span>
          <button
            type="button"
            className="tab-close"
            aria-label={tr('tabs.close', { name: t.label })}
            onClick={(e) => {
              e.stopPropagation()
              onClose(t.id)
            }}
          >
            <X size={13} />
          </button>
        </div>
      ))}
      <button type="button" className="tab-new" aria-label={tr('tabs.new')} title={`${tr('tabs.new')} (Ctrl+T)`} onClick={onNew}>
        <Plus size={15} />
      </button>
    </div>
  )
}
