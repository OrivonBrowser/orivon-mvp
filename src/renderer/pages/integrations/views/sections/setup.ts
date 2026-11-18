// 'Set up': the button that opens an installed Account's own page, shown on the Account's page when main offers it.
import type { EntrySection } from '../../types.js'
import { SETUP_LINE } from '../../wallet-words.js'
import { askSetupAgain, setupButton } from '../account-setup.js'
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
  },
  // The count the button follows is not in the registry: accounts added in the Account's own sheet change it with no mark in it.
  remark: (rows, ctx) => {
    const first = rows[0]
    if (first !== undefined) askSetupAgain(first, ctx)
  }
}
