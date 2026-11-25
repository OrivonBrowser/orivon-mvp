// 'Updates': which version is installed and since when, the declaration the person accepted, and why a newer version is not applied when it is not.
import { heldBackWords, updateLines } from '../../entry-words.js'
import type { EntrySection } from '../../types.js'
import { frame, line } from './frame.js'

export const updatesSection: EntrySection = {
  id: 'updates',
  title: 'Updates',
  column: 'side',
  order: 70,
  render: (_rows, _ctx, entry) => {
    const held = heldBackWords(entry.update)
    return frame('updates', 'Updates', ...updateLines(entry.update).map((words) => line(words)), held === undefined ? null : line(held, 'entry-line entry-held-back'))
  }
}
