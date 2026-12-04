import { useLayoutEffect, useRef, type ComponentProps, type RefObject } from 'react'

type Props = Omit<ComponentProps<'textarea'>, 'value' | 'onChange'> & {
  value: string
  onText: (text: string) => void
  fieldRef?: RefObject<HTMLTextAreaElement | null>
}

/** Título de página: una línea de texto que ocupa las que necesite en pantalla. */
export function TitleField({ value, onText, fieldRef, className = '', ...rest }: Props) {
  const own = useRef<HTMLTextAreaElement>(null)
  const ref = fieldRef ?? own
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const fit = () => {
      el.style.height = '0'
      el.style.height = `${el.scrollHeight}px`
    }
    fit()
    // otro ancho (ventana, panel) u otra letra: otras líneas
    let width = el.clientWidth
    const ro = new ResizeObserver(() => {
      if (el.clientWidth === width) return
      width = el.clientWidth
      fit()
    })
    ro.observe(el)
    void document.fonts?.ready.then(fit)
    return () => ro.disconnect()
  }, [value, ref])
  return (
    <textarea
      {...rest}
      ref={ref}
      rows={1}
      className={`note-title-input ${className}`}
      value={value}
      onChange={(e) => onText(e.target.value.replace(/\s*\n\s*/g, ' '))}
    />
  )
}
