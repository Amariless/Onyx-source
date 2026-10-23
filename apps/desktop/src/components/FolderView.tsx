import { FileText, Folder, FolderInput, Plus, Table2 } from 'lucide-react'
import type { IconChoice, PageNode } from '@onyx/format'
import type { I18nKey } from '@onyx/i18n'
import { PageGlyph, type PageIconData } from '../icons'

interface Props {
  folder: string
  /** Nodo de la carpeta en el árbol (con sus páginas) */
  node: PageNode | null
  icons: ReadonlyMap<string, PageIconData>
  folderIcons: Readonly<Record<string, IconChoice>>
  onOpen: (path: string) => void
  onOpenFolder: (folder: string) => void
  onNewHere: () => void
  /** Crea la página de la carpeta: desde entonces es una página con subpáginas */
  onMakePage: () => void
  onPickIcon: (anchor: DOMRect) => void
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

/**
 * Una carpeta abierta (desde la barra lateral o la ruta de arriba): su
 * contenido, como una página que solo lista sus subpáginas. Las carpetas
 * existen porque el proyecto son archivos normales (Obsidian las usa); con
 * «Convertir en página» pasa a tener su propia página, como en Notion.
 */
export function FolderView({ folder, node, icons, folderIcons, onOpen, onOpenFolder, onNewHere, onMakePage, onPickIcon, tr }: Props) {
  const name = folder.split('/').pop() ?? folder
  const children = node?.children ?? []
  return (
    <div className="view folder-view">
      <div className="folder-inner">
        <div className="folder-head">
          <button type="button" className="folder-icon" title={tr('icon.change')} onClick={(e) => onPickIcon(e.currentTarget.getBoundingClientRect())}>
            <PageGlyph icon={folderIcons[folder]} fallback={Folder} size={40} strokeWidth={1.5} />
          </button>
          <h1>{name}</h1>
        </div>
        <p className="folder-hint">{tr('folder.hint')}</p>
        <div className="folder-actions">
          <button type="button" className="btn-ghost" onClick={onNewHere}>
            <Plus size={15} /> {tr('folder.newHere')}
          </button>
          <button type="button" className="btn-ghost" onClick={onMakePage} title={tr('folder.makePageHint')}>
            <FolderInput size={15} /> {tr('folder.makePage')}
          </button>
        </div>
        <div className="home-list folder-list">
          {children.length === 0 ? <p className="home-hint">{tr('folder.empty')}</p> : null}
          {children.map((c) => (
            <button
              key={c.path ?? `dir:${c.folder}`}
              type="button"
              className="home-row"
              onClick={() => (c.path ? onOpen(c.path) : c.folder && onOpenFolder(c.folder))}
            >
              <span className="home-row-icon">
                <PageGlyph
                  icon={c.path ? icons.get(c.path) : c.folder ? folderIcons[c.folder] : undefined}
                  fallback={!c.path ? Folder : /\.base$/i.test(c.path) ? Table2 : FileText}
                  size={16}
                />
              </span>
              <span className="home-row-title">{c.name}</span>
              <span className="home-row-path">{c.children.length ? tr('folder.subpages', { n: c.children.length }) : ''}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
