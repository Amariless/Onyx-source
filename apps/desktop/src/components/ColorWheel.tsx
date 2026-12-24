import { useEffect, useRef, useState } from 'react'
import { uiText } from '../uiText'

/**
 * Rueda de color propia (no el diálogo del sistema): tono y saturación en
 * el círculo, brillo en la barra, y el valor en HEX o RGB para escribirlo.
 */
interface Props {
  value: string
  onChange: (hex: string) => void
}

type Hsv = { h: number; s: number; v: number }

export function hexToRgb(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return null
  const full = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1]
  const n = parseInt(full, 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

const toHex = (r: number, g: number, b: number) =>
  `#${[r, g, b].map((x) => Math.round(Math.min(255, Math.max(0, x))).toString(16).padStart(2, '0')).join('')}`

function rgbToHsv(r: number, g: number, b: number): Hsv {
  const [R, G, B] = [r / 255, g / 255, b / 255]
  const max = Math.max(R, G, B)
  const d = max - Math.min(R, G, B)
  let h = 0
  if (d) {
    if (max === R) h = ((G - B) / d) % 6
    else if (max === G) h = (B - R) / d + 2
    else h = (R - G) / d + 4
  }
  return { h: (h * 60 + 360) % 360, s: max ? d / max : 0, v: max }
}

function hsvToRgb({ h, s, v }: Hsv): [number, number, number] {
  const c = v * s
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
  const m = v - c
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x]
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255]
}

export function ColorWheel({ value, onChange }: Props) {
  const [hsv, setHsv] = useState<Hsv>(() => {
    const rgb = hexToRgb(value) ?? [139, 124, 246]
    return rgbToHsv(...rgb)
  })
  const [hexText, setHexText] = useState(value || '#8b7cf6')
  const wheelRef = useRef<HTMLDivElement>(null)
  const rgb = hsvToRgb(hsv)
  const hex = toHex(...rgb)

  // un valor que llega de fuera (otra muestra elegida) mueve la rueda
  const last = useRef(hex)
  useEffect(() => {
    const parsed = hexToRgb(value)
    if (!parsed || value.toLowerCase() === last.current.toLowerCase()) return
    setHsv(rgbToHsv(...parsed))
    setHexText(value)
  }, [value])

  const commit = (next: Hsv) => {
    setHsv(next)
    const h = toHex(...hsvToRgb(next))
    last.current = h
    setHexText(h)
    onChange(h)
  }

  const pickAt = (clientX: number, clientY: number) => {
    const box = wheelRef.current?.getBoundingClientRect()
    if (!box) return
    const r = box.width / 2
    const dx = clientX - (box.left + r)
    const dy = clientY - (box.top + r)
    const angle = (Math.atan2(dy, dx) * 180) / Math.PI
    commit({ h: (angle + 90 + 360) % 360, s: Math.min(1, Math.hypot(dx, dy) / r), v: hsv.v || 1 })
  }

  const drag = (e: React.PointerEvent) => {
    e.preventDefault()
    pickAt(e.clientX, e.clientY)
    const move = (ev: PointerEvent) => pickAt(ev.clientX, ev.clientY)
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const knobAngle = ((hsv.h - 90) * Math.PI) / 180
  const knob = { left: `${50 + Math.cos(knobAngle) * hsv.s * 50}%`, top: `${50 + Math.sin(knobAngle) * hsv.s * 50}%` }

  return (
    <div className="color-wheel">
      <div ref={wheelRef} className="color-wheel-disc" onPointerDown={drag}>
        <span className="color-wheel-shade" style={{ opacity: 1 - hsv.v }} />
        <span className="color-wheel-knob" style={{ ...knob, background: hex }} />
      </div>
      <input
        className="color-wheel-value"
        type="range"
        min={0}
        max={100}
        value={Math.round(hsv.v * 100)}
        style={{ background: `linear-gradient(to right, #000, ${toHex(...hsvToRgb({ ...hsv, v: 1 }))})` }}
        onChange={(e) => commit({ ...hsv, v: Number(e.target.value) / 100 })}
        aria-label={uiText('color.brightness')}
      />
      <div className="color-wheel-fields">
        <span className="color-wheel-preview" style={{ background: hex }} />
        <label>
          HEX
          <input
            value={hexText}
            spellCheck={false}
            onChange={(e) => {
              setHexText(e.target.value)
              const parsed = hexToRgb(e.target.value)
              if (parsed) {
                const next = rgbToHsv(...parsed)
                setHsv(next)
                last.current = toHex(...parsed)
                onChange(toHex(...parsed))
              }
            }}
          />
        </label>
        {(['R', 'G', 'B'] as const).map((ch, i) => (
          <label key={ch} className="is-num">
            {ch}
            <input
              type="number"
              min={0}
              max={255}
              value={Math.round(rgb[i])}
              onChange={(e) => {
                const next = [...rgb] as [number, number, number]
                next[i] = Number(e.target.value) || 0
                commit(rgbToHsv(...next))
              }}
            />
          </label>
        ))}
      </div>
    </div>
  )
}
