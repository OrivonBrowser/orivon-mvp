// 'What it does': one sentence by the integration's type.
import type { EntrySection } from '../../types.js'
import { frame, line } from './frame.js'

export const aboutSection: EntrySection = {
  id: 'about',
  title: 'What it does',
  column: 'main',
  order: 10,
  render: (_rows, _ctx, entry) => frame('about', 'What it does', line(entry.about))
}
