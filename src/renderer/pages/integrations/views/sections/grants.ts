// 'What it may do': the grants it was given when it was installed. One it cannot do without is labelled Required; one it
// can is a switch.
import { h } from '../../../shared/dom.js'
import type { DetailGrant, EntrySection } from '../../types.js'
import { command } from '../command.js'
import { frame } from './frame.js'

export const grantsSection: EntrySection = {
  id: 'grants',
  title: 'What it may do',
  order: 40,
  render: (_rows, ctx, entry) => {
    if (entry.grants.length === 0) return null
    const switchable = entry.turnedOffByOrivon === undefined
    const grantInput = (grant: DetailGrant): HTMLInputElement => {
      const input = h('input', {
        type: 'checkbox',
        checked: grant.on,
        onchange: () => { command(ctx, 'setGrant', { id: entry.id, grant: grant.id, on: input.checked }) }
      })
      input.setAttribute('aria-label', `${grant.words} is ${grant.on ? 'on' : 'off'}`)
      input.dataset['focus'] = `${entry.id}:grant:${grant.id}`
      return input
    }
    const row = (grant: DetailGrant): HTMLElement => {
      const control = grant.optional && switchable
        ? h('label', { className: 'switch' }, grantInput(grant), h('span', { className: 'track' }))
        : h('span', { className: 'badge', textContent: grant.optional ? (grant.on ? 'On' : 'Off') : 'Required' })
      const words = h('span', { className: 'entry-grant-words' }, grant.words, grant.detail === undefined ? null : h('span', { className: 'entry-grant-detail', textContent: grant.detail }))
      return h('li', { className: 'entry-grant' }, words, control)
    }
    return frame('grants', 'What it may do', h('ul', { className: 'entry-list' }, ...entry.grants.map(row)))
  }
}
