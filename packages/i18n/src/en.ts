import type { es } from './es'

export const en: Record<keyof typeof es, string> = {
  'app.name': 'Onyx',
  'app.tagline': 'Your notes, plain text, no noise.',

  'welcome.title': 'Welcome to Onyx',
  'welcome.desc':
    'Choose a folder for your vault: your notes will live as Markdown files that will always be yours, inside and outside this app.',
  'welcome.choose': 'Choose vault folder',

  'sidebar.search': 'Search notes…',
  'sidebar.notes': 'Notes',
  'sidebar.new': 'New note',
  'sidebar.empty': 'No notes yet. Create the first one.',
  'sidebar.results': '{count} notes',

  'toolbar.bold': 'Bold',
  'toolbar.italic': 'Italic',
  'toolbar.strike': 'Strikethrough',
  'toolbar.code': 'Code',
  'toolbar.h1': 'Heading 1',
  'toolbar.h2': 'Heading 2',
  'toolbar.h3': 'Heading 3',
  'toolbar.bullet': 'Bulleted list',
  'toolbar.ordered': 'Numbered list',
  'toolbar.quote': 'Quote',
  'toolbar.hr': 'Divider',

  'editor.placeholder': 'Start writing…',

  'status.saving': 'Saving…',
  'status.saved': 'Saved',
  'status.dirty': 'Unsaved',
  'status.reloaded': 'Reloaded after external changes',
  'status.notes': '{count} notes',

  'theme.light': 'Light',
  'theme.dark': 'Dark',
  'theme.toggle': 'Toggle theme',

  'lang.toggle': 'ES/EN',

  'note.newDefault': 'Untitled',

  'error.vaultOpen': 'Could not open the vault: {msg}',
  'error.generic': 'Error: {msg}',
}
