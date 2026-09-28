import type { Editor } from '@tiptap/react'
import type { I18nKey } from '@onyx/i18n'

interface Props {
  editor: Editor | null
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string
}

export function Toolbar({ editor, tr }: Props) {
  const btn = (
    label: string,
    active: boolean,
    onClick: () => void,
    content: string,
  ) => (
    <button
      type="button"
      className={`tb-btn ${active ? 'is-active' : ''}`}
      title={label}
      aria-label={label}
      disabled={!editor}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
    >
      {content}
    </button>
  )

  return (
    <div className="toolbar" role="toolbar">
      {btn(tr('toolbar.h1'), editor?.isActive('heading', { level: 1 }) ?? false, () => editor!.chain().focus().toggleHeading({ level: 1 }).run(), 'H1')}
      {btn(tr('toolbar.h2'), editor?.isActive('heading', { level: 2 }) ?? false, () => editor!.chain().focus().toggleHeading({ level: 2 }).run(), 'H2')}
      {btn(tr('toolbar.h3'), editor?.isActive('heading', { level: 3 }) ?? false, () => editor!.chain().focus().toggleHeading({ level: 3 }).run(), 'H3')}
      <span className="tb-sep" />
      {btn(tr('toolbar.bold'), editor?.isActive('bold') ?? false, () => editor!.chain().focus().toggleBold().run(), 'B')}
      {btn(tr('toolbar.italic'), editor?.isActive('italic') ?? false, () => editor!.chain().focus().toggleItalic().run(), 'I')}
      {btn(tr('toolbar.strike'), editor?.isActive('strike') ?? false, () => editor!.chain().focus().toggleStrike().run(), 'S')}
      {btn(tr('toolbar.code'), editor?.isActive('code') ?? false, () => editor!.chain().focus().toggleCode().run(), '</>')}
      <span className="tb-sep" />
      {btn(tr('toolbar.bullet'), editor?.isActive('bulletList') ?? false, () => editor!.chain().focus().toggleBulletList().run(), '•')}
      {btn(tr('toolbar.ordered'), editor?.isActive('orderedList') ?? false, () => editor!.chain().focus().toggleOrderedList().run(), '1.')}
      {btn(tr('toolbar.quote'), editor?.isActive('blockquote') ?? false, () => editor!.chain().focus().toggleBlockquote().run(), '❝')}
      {btn(tr('toolbar.hr'), false, () => editor!.chain().focus().setHorizontalRule().run(), '—')}
    </div>
  )
}
