import type { Row } from '../../model.js'

/** The Spelling group of Appearance. */
export const spellingRows: readonly Row[] = [
  {
    id: 'spellcheck',
    group: 'Spelling',
    label: 'Check spelling as I type',
    help: 'Misspelt words in a text box are underlined, and the right-click menu offers corrections. Words are checked on this computer. Dictionaries are downloaded once per language.',
    keywords: ['spell', 'spelling', 'dictionary', 'typo', 'autocorrect', 'red underline'],
    control: { type: 'toggle', key: 'spellcheck.enabled' }
  }
]
