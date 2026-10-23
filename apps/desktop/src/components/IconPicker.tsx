import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Search } from 'lucide-react'
import type { I18nKey } from '@onyx/i18n'
import { allIconNames, iconValue, kebabName, lucideName, useIconSet, type PageIconData } from '../icons'

/** Los que se ven sin buscar: los temas habituales de una página. */
const POPULAR = [
  'FileText', 'BookOpen', 'Notebook', 'NotebookPen', 'Lightbulb', 'Star', 'Heart', 'Flag', 'Bookmark', 'Target',
  'Rocket', 'Briefcase', 'GraduationCap', 'FlaskConical', 'Code', 'Terminal', 'Bug', 'Database', 'Server', 'Cpu',
  'Calendar', 'CalendarDays', 'Clock', 'AlarmClock', 'ListChecks', 'ListTodo', 'CheckSquare', 'ClipboardList', 'Kanban', 'Table2',
  'Folder', 'Archive', 'Inbox', 'Mail', 'MessageCircle', 'Users', 'User', 'Contact', 'Phone', 'Globe',
  'House', 'Building2', 'MapPin', 'Plane', 'Car', 'Bike', 'Mountain', 'Trees', 'Sun', 'Moon',
  'Music', 'Headphones', 'Camera', 'Image', 'Film', 'Palette', 'PenTool', 'Brush', 'Gamepad2', 'Trophy',
  'ShoppingCart', 'Wallet', 'PiggyBank', 'Receipt', 'TrendingUp', 'ChartBar', 'ChartPie', 'Coffee', 'UtensilsCrossed', 'Apple',
  'Dumbbell', 'HeartPulse', 'Pill', 'Brain', 'Sparkles', 'Zap', 'Flame', 'Shield', 'Lock', 'Key',
]

const COLORS = ['', '#8b7cf6', '#4c8bf5', '#19b6c9', '#46a758', '#e8b339', '#f5763b', '#e5484d', '#d6409f', '#8a8a96']

interface Props {
  anchor: DOMRect
  current: PageIconData | null
  onPick: (icon: PageIconData | null) => void
  onClose: () => void
  tr: (key: I18nKey) => string
}

/** Selector de icono de página: iconos de Lucide con un color opcional. */
export function IconPicker({ anchor, current, onPick, onClose, tr }: Props) {
  const set = useIconSet()
  const [query, setQuery] = useState('')
  const [color, setColor] = useState(current?.color ?? '')
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ left: anchor.left, top: anchor.bottom + 6 })

  // dentro de la ventana aunque el ancla esté cerca del borde
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const r = el.getBoundingClientRect()
    const left = Math.max(8, Math.min(anchor.left, window.innerWidth - r.width - 8))
    const below = anchor.bottom + 6
    const top = below + r.height > window.innerHeight - 8 ? Math.max(8, anchor.top - r.height - 6) : below
    setPos({ left, top })
  }, [anchor])

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose()
    }
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('mousedown', close)
    window.addEventListener('keydown', esc, true)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('keydown', esc, true)
    }
  }, [onClose])

  const names = useMemo(() => {
    if (!set) return []
    const q = query.trim().toLowerCase().replace(/\s+/g, '-')
    if (!q) return POPULAR.filter((n) => set[n])
    return allIconNames()
      .filter((n) => kebabName(n).includes(q))
      .slice(0, 240)
  }, [set, query])

  const currentName = current ? lucideName(current.icon) : null
  return (
    <div className="icon-picker" ref={ref} style={pos} role="dialog" aria-label={tr('icon.change')}>
      <div className="icon-picker-head">
        <div className="icon-picker-search">
          <Search size={14} />
          <input autoFocus value={query} placeholder={tr('icon.search')} onChange={(e) => setQuery(e.target.value)} />
        </div>
        {current ? (
          <button type="button" className="btn-ghost btn-small" onClick={() => onPick(null)}>
            {tr('icon.remove')}
          </button>
        ) : null}
      </div>
      <div className="icon-picker-colors">
        {COLORS.map((c) => (
          <button
            key={c || 'auto'}
            type="button"
            className={`icon-color ${color === c ? 'is-active' : ''} ${c ? '' : 'is-auto'}`}
            style={c ? { background: c } : undefined}
            title={c || tr('icon.defaultColor')}
            onClick={() => {
              setColor(c)
              if (current) onPick({ icon: current.icon, color: c || null })
            }}
          />
        ))}
      </div>
      {!query ? <div className="menu-label">{tr('icon.popular')}</div> : null}
      <div className="icon-grid">
        {!set ? <p className="icon-empty">…</p> : null}
        {set && names.length === 0 ? <p className="icon-empty">{tr('icon.none')}</p> : null}
        {names.map((n) => {
          const Icon = set![n]
          return (
            <button
              key={n}
              type="button"
              className={`icon-cell ${n === currentName ? 'is-active' : ''}`}
              title={kebabName(n)}
              onClick={() => onPick({ icon: iconValue(n), color: color || null })}
            >
              <Icon size={20} style={color ? { color } : undefined} />
            </button>
          )
        })}
      </div>
    </div>
  )
}
