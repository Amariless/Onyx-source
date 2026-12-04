import type { Extensions } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { Highlight } from '@tiptap/extension-highlight'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { Placeholder } from '@tiptap/extensions'
import { t, type Lang } from '@onyx/i18n'
import {
  Callout,
  Embed,
  OnyxCode,
  OnyxCodeBlock,
  OnyxHardBreak,
  OnyxImage,
  OnyxTable,
  RawBlock,
  RawInline,
  TableCell,
  TableHeader,
  TableRow,
  Tag,
  WikiEmbed,
  Wikilink,
} from './extensions'
import { BlockShortcuts } from './blocks'
import { BlockBackground, TextColor } from './textColor'
import { HeadingFold } from './fold'
import { CodeEditing } from './codeEditing'
import { Bookmarks } from './bookmarks'
import { ClickActions, ClickBelowEnd } from './editorActions'
import { TasksFormat } from './taskExt'
import { LinkSuggest, MentionSuggest } from './linkSuggest'
import { OnyxBlockNode } from './onyxBlock'
import { FindReplace } from './findReplace'

/** Esquema del editor (compartido con los tests de fidelidad). */
export function editorExtensions(lang: Lang): Extensions {
  return [
    StarterKit.configure({
      heading: { levels: [1, 2, 3, 4, 5, 6] },
      codeBlock: false,
      code: false,
      hardBreak: false,
      link: { openOnClick: false, autolink: true },
    }),
    OnyxCode,
    OnyxHardBreak,
    Highlight,
    TextColor,
    BlockBackground,
    OnyxImage,
    TaskList,
    TaskItem.configure({ nested: true, a11y: { checkboxLabel: (node) => `${t(lang, 'mobile.task')}: ${node.firstChild?.textContent ?? ''}` } }),
    OnyxCodeBlock,
    CodeEditing,
    Callout,
    Embed,
    OnyxBlockNode,
    OnyxTable,
    TableRow,
    TableHeader,
    TableCell,
    Wikilink,
    WikiEmbed,
    Tag,
    RawInline,
    RawBlock,
    BlockShortcuts,
    HeadingFold.configure({ labels: { fold: t(lang, 'fold.fold'), unfold: t(lang, 'fold.unfold') } }),
    Bookmarks,
    TasksFormat,
    ClickActions,
    ClickBelowEnd,
    LinkSuggest,
    MentionSuggest,
    FindReplace,
    Placeholder.configure({ placeholder: t(lang, 'editor.placeholder') }),
  ]
}
