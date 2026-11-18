// 'Set up': the button that opens an installed Account's own page, shown on the Account's page when main offers it.
import type { EntrySection } from '../../types.js'
import { SETUP_LINE } from '../../wallet-words.js'
import { setupButton } from '../account-setup.js'
import { frame, line } from './frame.js'

export const setupSection: EntrySection = {
  id: 'setup',
  title: 'Set up',
  column: 'side',
  order: 36,
  render: (rows, ctx) => {
    const first = rows[0]
    const button = first === undefined ? null : setupButton(first, ctx)
    return button === null ? null : frame('setup', 'Set up', line(SETUP_LINE), button)
  }
}
