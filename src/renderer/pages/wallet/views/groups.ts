// The address groups: the main one, and one for each site that was given an address of its own. A group's name can be changed
// here; which group a site is in is changed in the Connections view.
import { h } from '../../shared/dom.js'
import type { PageContext } from '../types.js'
import { SITE_REASONS, refusalWords } from '../words.js'

export interface GroupRow {
  readonly id: string
  readonly label: string
  readonly main: boolean
  readonly count: number
  readonly sites: readonly string[]
}

let renaming: { id: string, label: string } | null = null

/** Drops a rename that was open. */
export function cancelGroupRename (): void {
  renaming = null
}

async function save (ctx: PageContext): Promise<void> {
  if (renaming === null) return
  const reply = await ctx.request<unknown>('groups.rename', { id: renaming.id, label: renaming.label.trim() })
  const failure = refusalWords(reply, SITE_REASONS)
  if (failure !== null) {
    ctx.say(failure === '' ? null : failure)
    return
  }
  renaming = null
  ctx.say(null)
  ctx.announce('Group renamed')
  ctx.repaint()
}

function usedBy (group: GroupRow): string {
  if (group.main) return 'Every site that has not been given an address of its own.'
  if (group.count === 0) return 'No connected site uses it now. Its addresses stay reserved.'
  const names = group.sites.join(', ')
  return group.count > group.sites.length ? `Used by ${names} and ${String(group.count - group.sites.length)} more.` : `Used by ${names}.`
}

function nameLine (group: GroupRow, ctx: PageContext): HTMLElement {
  if (renaming?.id !== group.id) return h('span', { className: 'group-name', textContent: group.label })
  const input = h('input', { className: 'text', type: 'text', value: renaming.label, maxLength: 100, autocomplete: 'off' })
  input.setAttribute('aria-label', 'Group name')
  input.dataset['focus'] = `group-name:${group.id}`
  input.addEventListener('input', () => { if (renaming !== null) renaming.label = input.value })
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') { event.preventDefault(); void save(ctx) }
    if (event.key === 'Escape') { renaming = null; ctx.repaint() }
  })
  return h('span', { className: 'group-rename' }, input,
    h('button', { className: 'btn primary', type: 'button', textContent: 'Save', onclick: () => { void save(ctx) } }),
    h('button', { className: 'btn', type: 'button', textContent: 'Cancel', onclick: () => { renaming = null; ctx.repaint() } }))
}

export function groupsList (groups: readonly GroupRow[], ctx: PageContext): HTMLElement {
  return h('section', { className: 'groups-section' },
    h('h3', { textContent: 'Address groups' }),
    h('p', { className: 'muted', textContent: 'Sites in a group share its addresses. A site with an address of its own has a group of its own, and no other site is given those addresses.' }),
    h('ul', { className: 'groups' }, ...groups.map((group) => {
      const rename = h('button', { className: 'btn', type: 'button', textContent: 'Rename', onclick: () => { renaming = { id: group.id, label: group.label }; ctx.repaint() } })
      rename.dataset['focus'] = `group-rename:${group.id}`
      rename.setAttribute('aria-label', `Rename ${group.label}`)
      return h('li', { className: 'group' },
        h('div', { className: 'group-head' }, nameLine(group, ctx), renaming?.id === group.id ? null : rename),
        h('p', { className: 'muted', textContent: usedBy(group) }))
    })))
}
