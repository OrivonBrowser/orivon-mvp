// The list of sites that have a tunnel setting or storage of their own, under the tunnel's address: each with
// what its setting does and, for a website that keeps storage of its own, the button that clears it.
import { h } from '../../shared/dom.js'
import { profileName, tunnelRowWords } from '../route-part.js'
import type { RoutePart, TunnelRowView } from '../route-part.js'
import type { SettingsState } from '../state.js'

export const EMPTY_TUNNEL_LIST = 'No site has its own tunnel setting yet. Keep one for a website with Always use for this site in the tunnel button in the address bar, or for a site kept offline under Web3sites.'
export const REMOVE_STORAGE = 'Remove its separate storage'

function rowOf (row: TunnelRowView, part: RoutePart): HTMLElement {
  const clearing = part.clearing.has(row.origin)
  return h('div', { className: 'tunnel-list-row' },
    h('div', { className: 'tunnel-list-text' },
      h('span', { className: 'tunnel-list-origin', textContent: row.origin }),
      h('p', { className: 'muted', textContent: tunnelRowWords(row, part.tunnels) }),
      part.refused.has(row.origin) ? h('p', { className: 'problem', role: 'alert', textContent: 'Its storage could not be removed.' }) : h('span')),
    row.kind === 'site' && row.apart
      ? h('button', { className: 'btn', type: 'button', textContent: clearing ? 'Removing…' : REMOVE_STORAGE, disabled: clearing, onclick: () => { void part.removeStorage(row.origin) } })
      : h('span'))
}

/** The heading a row is listed under: websites by the profile they live in or keep storage in, sites kept offline together. */
export function groupOf (row: TunnelRowView): string {
  if (row.kind === 'app') return 'apps'
  return row.profile ?? row.apartIn[0] ?? 'direct'
}

export function groupTitle (group: string, part: Pick<RoutePart, 'tunnels'>): string {
  if (group === 'apps') return 'Kept offline'
  const name = profileName(group, part.tunnels)
  return `${name.charAt(0).toUpperCase()}${name.slice(1)} profile`
}

export function renderTunnelList (state: SettingsState): HTMLElement {
  const part = state.part<RoutePart>('route')
  if (part.rows === null) return h('div', { className: 'tunnel-list' }, h('p', { className: 'muted', textContent: 'Loading…' }))
  if (part.rows.length === 0) return h('div', { className: 'tunnel-list' }, h('p', { className: 'muted', textContent: EMPTY_TUNNEL_LIST }))
  const sorted = [...part.rows].sort((a, b) => a.origin.localeCompare(b.origin))
  // The tunnels in the page's own order, then any profile no row names, then the direct one and the sites kept offline.
  const order = [...new Set([...part.tunnels.map((tunnel) => tunnel.key), ...sorted.map(groupOf).filter((group) => group !== 'direct' && group !== 'apps'), 'direct', 'apps'])]
  const groups = order.flatMap((group) => {
    const rows = sorted.filter((row) => groupOf(row) === group)
    return rows.length === 0 ? [] : [h('h4', { className: 'tunnel-list-group', textContent: groupTitle(group, part) }), ...rows.map((row) => rowOf(row, part))]
  })
  return h('div', { className: 'tunnel-list' }, ...groups)
}
