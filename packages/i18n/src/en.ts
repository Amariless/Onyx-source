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

  'slash.h1': 'Heading 1',
  'slash.h1Desc': 'Large section heading',
  'slash.h2': 'Heading 2',
  'slash.h2Desc': 'Medium section heading',
  'slash.h3': 'Heading 3',
  'slash.h3Desc': 'Small section heading',
  'slash.bullet': 'Bulleted list',
  'slash.bulletDesc': 'Simple list of points',
  'slash.ordered': 'Numbered list',
  'slash.orderedDesc': 'Ordered list 1, 2, 3…',
  'slash.tasks': 'Task list',
  'slash.tasksDesc': 'Points with checkboxes',
  'slash.quote': 'Quote',
  'slash.quoteDesc': 'Block-quoted text',
  'slash.calloutInfo': 'Info box',
  'slash.calloutInfoDesc': 'Highlighted informational note',
  'slash.calloutWarning': 'Warning box',
  'slash.calloutWarningDesc': 'Highlighted precaution notice',
  'slash.codebox': 'Code box',
  'slash.codeboxDesc': 'Code with highlighting, title and copy',
  'slash.divider': 'Divider',
  'slash.dividerDesc': 'Horizontal divider line',
  'slash.image': 'Image',
  'slash.imageDesc': 'Upload an image to the vault and insert it',
  'slash.attach': 'Attach file',
  'slash.attachDesc': 'Audio, video, PDF or document to the vault',

  'toolbar.underline': 'Underline',
  'toolbar.highlight': 'Highlight',

  'rename.title': 'Rename file',
  'rename.label': 'New name',
  'rename.confirm': 'Rename',
  'rename.cancel': 'Cancel',
  'rename.done': 'File renamed ({n} note(s) updated)',
  'rename.error': 'Could not rename: {msg}',

  'error.vaultOpen': 'Could not open the vault: {msg}',
  'error.generic': 'Error: {msg}',
}
