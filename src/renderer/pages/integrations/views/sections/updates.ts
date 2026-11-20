// 'Updates': which version is installed and since when, and why a newer one is not applied when it is not.
import { heldBackWords, updateWords } from '../../entry-words.js'
import type { EntrySection } from '../../types.js'
import { frame, line } from './frame.js'

export const updatesSection: EntrySection = {
  id: 'updates',
  title: 'Updates',
  column: 'side',
  order: 70,
  render: (_rows, _ctx, entry) => {
    const held = heldBackWords(entry.update)
    return frame('updates', 'Updates', line(updateWords(entry.update)), held === undefined ? null : line(held, 'entry-line entry-held-back'))
  }
}
