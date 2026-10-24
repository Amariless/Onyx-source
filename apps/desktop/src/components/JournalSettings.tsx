import { useMemo, useState } from 'react'
import {
  DATE_LANGS,
  DEFAULT_LAYOUT,
  journalFormat,
  journalMoves,
  journalPath,
  parseJournalFormat,
  type DailyConfig,
  type DateLang,
  type JournalLayout,
  type NoteSummary,
  type ResolvedConfig,
} from '@onyx/format'
import type { I18nKey, Lang } from '@onyx/i18n'

export interface JournalSave {
  enabled: boolean
  calendar: boolean
  daily: DailyConfig
  /** Mover las notas que ya existen al nuevo formato */
  moves: [string, string][]
}

interface Props {
  config: ResolvedConfig
  notes: NoteSummary[]
  templates: NoteSummary[]
  /** Carpetas del proyecto (para elegir una existente) */
  folders: string[]
  lang: Lang
  onSave: (j: JournalSave) => void
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

const LANG_NAMES: Record<DateLang, string> = { es: 'Español', en: 'English', pt: 'Português', fr: 'Français', de: 'Deutsch', it: 'Italiano' }

function Seg<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="seg seg-inline" role="radiogroup">
      {options.map(([v, label]) => (
        <button key={v} type="button" role="radio" aria-checked={v === value} className={v === value ? 'is-active' : ''} onClick={() => onChange(v)}>
          {label}
        </button>
      ))}
    </div>
  )
}

/**
 * Diario: activarlo, dónde guardarlo, cómo se organiza (todo junto, por mes
 * agrupando al acabar el año, o por año y mes) y cómo se llama cada nota. Se
 * puede cambiar cuando se quiera: las notas que ya hay se mueven al formato nuevo.
 */
export function JournalSettings({ config, notes, templates, folders, lang, onSave, tr }: Props) {
  const d = config.daily
  const parsed = parseJournalFormat(d.format)
  const [enabled, setEnabled] = useState(config.sidebar.journal)
  const [calendar, setCalendar] = useState(config.sidebar.calendar)
  const ownFolder = !d.folder || !folders.includes(d.folder) || d.folder === 'Diario' || d.folder === 'Journal'
  const [folderMode, setFolderMode] = useState<'own' | 'existing'>(ownFolder ? 'own' : 'existing')
  const [folder, setFolder] = useState(d.folder || (lang === 'es' ? 'Diario' : 'Journal'))
  const [layout, setLayout] = useState<JournalLayout>(parsed ?? DEFAULT_LAYOUT)
  const [custom, setCustom] = useState(parsed ? '' : d.format)
  const [useCustom, setUseCustom] = useState(!parsed)
  const [archive, setArchive] = useState(d.archiveYears ?? true)
  const [dateLang, setDateLang] = useState<DateLang>(d.lang ?? lang)
  const [template, setTemplate] = useState(d.template)
  const [moveOld, setMoveOld] = useState(true)
  const set = (patch: Partial<JournalLayout>) => setLayout((l) => ({ ...l, ...patch }))

  const format = useCustom ? custom.trim() || 'YYYY-MM-DD' : journalFormat(layout)
  const next: DailyConfig = {
    folder: folder.trim().replace(/^\/+|\/+$/g, ''),
    format,
    template,
    lang: dateLang,
    archiveYears: !useCustom && layout.structure === 'month' ? archive : false,
  }
  const today = new Date()
  const lastYear = new Date(today.getFullYear() - 1, 11, 31)
  const moves = useMemo(
    () => journalMoves(notes.map((n) => n.path), d, next, lang),
    // los ajustes cambian a cada tecla: se recalcula con lo que hay en pantalla
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [notes, d, next.folder, next.format, next.lang, next.archiveYears, lang],
  )
  const changed =
    enabled !== config.sidebar.journal ||
    calendar !== config.sidebar.calendar ||
    next.folder !== d.folder ||
    next.format !== d.format ||
    next.template !== d.template ||
    next.lang !== (d.lang ?? lang) ||
    !!next.archiveYears !== !!d.archiveYears

  return (
    <div className="journal-settings">
      <label className="toggle-row">
        <span>
          <span className="toggle-title">{tr('journal.enable')}</span>
          <span className="field-hint">{tr('journal.enableHint')}</span>
        </span>
        <input type="checkbox" className="switch" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
      </label>

      {enabled ? (
        <>
          <div className="field">
            <span className="field-label">{tr('journal.folder')}</span>
            <Seg
              value={folderMode}
              options={[
                ['own', tr('journal.folderOwn')],
                ['existing', tr('journal.folderExisting')],
              ]}
              onChange={(m) => {
                setFolderMode(m)
                if (m === 'existing' && folders.length && !folders.includes(folder)) setFolder(folders[0])
                if (m === 'own' && folders.includes(folder)) setFolder(lang === 'es' ? 'Diario' : 'Journal')
              }}
            />
            {folderMode === 'own' ? (
              <input className="text-input" value={folder} onChange={(e) => setFolder(e.target.value)} spellCheck={false} />
            ) : (
              <select className="text-input" value={folder} onChange={(e) => setFolder(e.target.value)}>
                <option value="">{tr('settings.root')}</option>
                {folders.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
            )}
          </div>

          {!useCustom ? (
            <>
              <div className="field">
                <span className="field-label">{tr('journal.structure')}</span>
                <Seg
                  value={layout.structure}
                  options={[
                    ['flat', tr('journal.flat')],
                    ['month', tr('journal.month')],
                    ['year-month', tr('journal.yearMonth')],
                  ]}
                  onChange={(structure) => set({ structure })}
                />
                {layout.structure === 'month' ? (
                  <label className="check-row">
                    <input type="checkbox" checked={archive} onChange={(e) => setArchive(e.target.checked)} />
                    {tr('journal.archive')}
                  </label>
                ) : null}
                {layout.structure !== 'flat' ? (
                  <div className="field-inline">
                    <span className="field-hint">{tr('journal.monthFolder')}</span>
                    <Seg
                      value={layout.monthFolder}
                      options={[
                        ['number-name', tr('journal.mfNumberName')],
                        ['name', tr('journal.mfName')],
                        ['number', tr('journal.mfNumber')],
                      ]}
                      onChange={(monthFolder) => set({ monthFolder })}
                    />
                  </div>
                ) : null}
              </div>

              <div className="field">
                <span className="field-label">{tr('journal.name')}</span>
                <div className="field-grid">
                  <span className="field-hint">{tr('journal.order')}</span>
                  <Seg
                    value={layout.order}
                    options={[
                      ['dmy', tr('journal.dmy')],
                      ['mdy', tr('journal.mdy')],
                      ['ymd', tr('journal.ymd')],
                    ]}
                    onChange={(order) => set({ order })}
                  />
                  <span className="field-hint">{tr('journal.monthAs')}</span>
                  <Seg
                    value={layout.month}
                    options={[
                      ['number', tr('journal.mNumber')],
                      ['short', tr('journal.mShort')],
                      ['long', tr('journal.mLong')],
                    ]}
                    onChange={(month) => set({ month })}
                  />
                  <span className="field-hint">{tr('journal.separator')}</span>
                  <Seg
                    value={layout.separator}
                    options={[
                      ['-', '23-10'],
                      ['.', '23.10'],
                      ['_', '23_10'],
                      [' ', '23 10'],
                    ]}
                    onChange={(separator) => set({ separator })}
                  />
                  <span className="field-hint">{tr('journal.weekday')}</span>
                  <Seg
                    value={layout.weekday}
                    options={[
                      ['none', tr('journal.wNone')],
                      ['short', tr('journal.wShort')],
                      ['long', tr('journal.wLong')],
                    ]}
                    onChange={(weekday) => set({ weekday })}
                  />
                </div>
              </div>
            </>
          ) : (
            <div className="field">
              <span className="field-label">{tr('journal.customFormat')}</span>
              <input aria-label={tr('journal.customFormat')} className="text-input" value={custom} onChange={(e) => setCustom(e.target.value)} spellCheck={false} placeholder="YYYY/MM/DD-MM-YYYY" />
              <span className="field-hint">{tr('journal.customHint')}</span>
            </div>
          )}
          <label className="check-row">
            <input
              type="checkbox"
              checked={useCustom}
              onChange={(e) => {
                setUseCustom(e.target.checked)
                if (e.target.checked && !custom) setCustom(journalFormat(layout))
              }}
            />
            {tr('journal.useCustom')}
          </label>

          <div className="field">
            <span className="field-label">{tr('journal.lang')}</span>
            <select className="text-input" value={dateLang} onChange={(e) => setDateLang(e.target.value as DateLang)}>
              {DATE_LANGS.map((l) => (
                <option key={l} value={l}>
                  {LANG_NAMES[l]}
                </option>
              ))}
            </select>
          </div>

          <div className="journal-preview">
            <span className="field-label">{tr('journal.preview')}</span>
            <code>{journalPath(today, next, lang)}</code>
            {next.archiveYears ? <code className="is-dim">{journalPath(lastYear, next, lang)}</code> : null}
          </div>

          <div className="field">
            <span className="field-label">{tr('settings.dailyTemplate')}</span>
            <select className="text-input" value={template} onChange={(e) => setTemplate(e.target.value)}>
              <option value="">{tr('settings.none')}</option>
              {templates.map((t) => (
                <option key={t.path} value={t.path.replace(/\.md$/i, '')}>
                  {t.title}
                </option>
              ))}
              {template && !templates.some((t) => t.path.replace(/\.md$/i, '') === template) ? <option value={template}>{template}</option> : null}
            </select>
          </div>

          <label className="toggle-row">
            <span>
              <span className="toggle-title">{tr('journal.calendar')}</span>
              <span className="field-hint">{tr('journal.calendarHint')}</span>
            </span>
            <input type="checkbox" className="switch" checked={calendar} onChange={(e) => setCalendar(e.target.checked)} />
          </label>

          {moves.length > 0 ? (
            <label className="check-row journal-moves">
              <input type="checkbox" checked={moveOld} onChange={(e) => setMoveOld(e.target.checked)} />
              {moves.length === 1 ? tr('journal.moveExistingOne') : tr('journal.moveExisting', { n: moves.length })}
            </label>
          ) : null}
        </>
      ) : null}

      {changed || (enabled && moves.length > 0 && moveOld) ? (
        <div className="settings-save">
          <button
            type="button"
            className="btn-primary btn-small"
            onClick={() =>
              onSave({
                enabled,
                calendar,
                daily: enabled ? next : d,
                moves: enabled && moveOld ? moves.map((m) => [m.from, m.to]) : [],
              })
            }
          >
            {tr('settings.save')}
          </button>
        </div>
      ) : null}
    </div>
  )
}
