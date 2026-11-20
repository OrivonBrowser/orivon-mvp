// 'Private windows': whether it runs in a private window. The switch is the person's and is set in a normal window; in a
// private window the answer is only read.
import { h } from '../../../shared/dom.js'
import type { EntrySection } from '../../types.js'
import { command } from '../command.js'
import { frame, line } from './frame.js'

const CHANGE_ELSEWHERE = 'Change this in a normal window.'

export const privateWindowsSection: EntrySection = {
  id: 'private-windows',
  title: 'Private windows',
  column: 'side',
  order: 80,
  render: (_rows, ctx, entry) => {
    const { settable, allowed, words } = entry.privateWindows
    if (!settable) return frame('private-windows', 'Private windows', line(words))
    if (entry.turnedOffByOrivon !== undefined) return null
    if (ctx.isPrivate) {
      return frame('private-windows', 'Private windows',
        line(allowed ? 'Allowed in private windows' : 'Not allowed in private windows', 'entry-line private-state'),
        line(words, 'muted'),
        line(CHANGE_ELSEWHERE, 'muted change-elsewhere'))
    }
    const input = h('input', {
      type: 'checkbox',
      checked: allowed,
      onchange: () => { command(ctx, 'setPrivateWindows', { id: entry.id, allowed: input.checked }) }
    })
    input.dataset['focus'] = `${entry.id}:private`
    return frame('private-windows', 'Private windows',
      h('label', { className: 'check private-switch' }, input, h('span', { textContent: 'Allow in private windows' })),
      line(words, 'muted'))
  }
}
