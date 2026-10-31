// 'Updates': which version is installed and since when.
import { updateWords } from '../../entry-words.js'
import type { EntrySection } from '../../types.js'
import { frame, line } from './frame.js'

export const updatesSection: EntrySection = {
  id: 'updates',
  title: 'Updates',
  order: 70,
  render: (_rows, _ctx, entry) => frame('updates', 'Updates', line(updateWords(entry.update)))
}
