import { detectLang, langNames, langs, type I18nKey, type Lang } from '@onyx/i18n'

/** Idioma elegido: uno concreto o el del sistema («auto», el de fábrica). */
export type LangPref = Lang | 'auto'

interface Props {
  pref: LangPref
  onPick: (pref: LangPref) => void
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
  labelledBy?: string
  className?: string
}

/**
 * «Automático (Español)» primero, con el idioma que de verdad se usará, y
 * luego cada idioma por su nombre en ese idioma.
 */
export function LangPicker({ pref, onPick, tr, labelledBy, className = 'seg' }: Props) {
  const options: { id: LangPref; label: string; lang?: Lang }[] = [
    { id: 'auto', label: tr('settings.languageAuto', { lang: langNames[detectLang()] }) },
    ...langs.map((l) => ({ id: l, label: langNames[l], lang: l })),
  ]
  return (
    <div className={className} role="group" aria-labelledby={labelledBy}>
      {options.map((o) => (
        <button key={o.id} type="button" lang={o.lang} aria-pressed={pref === o.id} className={pref === o.id ? 'is-active' : ''} onClick={() => onPick(o.id)}>
          {o.label}
        </button>
      ))}
    </div>
  )
}
