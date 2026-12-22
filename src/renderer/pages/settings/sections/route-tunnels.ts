// The tunnels of Settings, one row each: its name and where it came from, its state, Test, Default and a link to its page.
import { h } from '../../shared/dom.js'
import { pathFor } from '../../integrations/router.js'
import type { RoutePart, Tunnel } from '../route-part.js'
import type { SettingsState } from '../state.js'
import { testControl } from './route-test-row.js'

export const DEFAULT_WORD = 'Default'
export const MAKE_DEFAULT = 'Make default'
export const EMPTY_TUNNELS = 'No tunnel is listed.'

const STATE_WORDS: Readonly<Record<Tunnel['state'], string>> = {
  idle: 'Ready to use', connecting: 'Connecting…', ready: 'Connected', failing: 'Failing', off: 'Off', missing: 'Not available', 'no-address': 'No address set'
}

export function stateWords (tunnel: Tunnel): string {
  const word = STATE_WORDS[tunnel.state]
  return tunnel.reason === undefined || tunnel.reason === '' ? word : `${word}: ${tunnel.reason}`
}

/** The address of the page of a tunnel's row in Integrations. */
export const pageOf = (row: string): string => `orivon://settings${pathFor({ view: 'entry', id: row })}`

/** The tunnels the list draws: each that is on, and the default one whatever its state. */
export const drawnTunnels = (tunnels: readonly Tunnel[]): readonly Tunnel[] => tunnels.filter((tunnel) => tunnel.state !== 'off' || tunnel.isDefault)

function rowOf (tunnel: Tunnel, part: RoutePart, state: SettingsState, makeDefault: (key: string) => void): HTMLElement {
  const own = tunnel.key === 'socks5'
  const address = String(state.value('network.route.proxy') ?? '')
  const unusable = tunnel.state === 'off' || tunnel.state === 'missing'
  const make = tunnel.isDefault
    ? h('span', { className: 'tunnel-default', textContent: DEFAULT_WORD })
    : h('button', { className: 'btn', type: 'button', textContent: MAKE_DEFAULT, disabled: unusable || state.isHeld('network.route.kind'), onclick: () => { makeDefault(tunnel.key) } })
  if (!tunnel.isDefault) {
    make.setAttribute('aria-label', `${MAKE_DEFAULT}: ${tunnel.name}`)
    make.dataset['focus'] = `tunnel:${tunnel.key}:default`
  }
  const row = h('div', { className: 'tunnel-list-row tunnel-row' },
    h('div', { className: 'tunnel-list-text' },
      h('span', { className: 'tunnel-list-origin', textContent: tunnel.name }),
      tunnel.from === undefined ? h('span') : h('p', { className: 'muted', textContent: `from ${tunnel.from}` }),
      h('p', { className: tunnel.state === 'failing' || tunnel.state === 'missing' ? 'problem' : 'muted', role: 'status', textContent: stateWords(tunnel) }),
      tunnel.row === undefined ? h('span') : h('a', { className: 'link-btn', href: pageOf(tunnel.row), textContent: 'Open its page' })),
    h('div', { className: 'tunnel-row-actions' },
      testControl(part, tunnel.key, own ? address : tunnel.key, unusable || (own && (address === '' || state.isHeld('network.route.proxy'))), tunnel.name, !tunnel.installed && !own),
      make))
  row.dataset['tunnel'] = tunnel.key
  return row
}

export function renderTunnels (state: SettingsState, makeDefault: (key: string) => void): HTMLElement {
  const part = state.part<RoutePart>('route')
  const tunnels = drawnTunnels(part.tunnels)
  return h('div', { className: 'tunnel-list' }, ...(tunnels.length === 0 ? [h('p', { className: 'muted', textContent: EMPTY_TUNNELS })] : tunnels.map((tunnel) => rowOf(tunnel, part, state, makeDefault))))
}
