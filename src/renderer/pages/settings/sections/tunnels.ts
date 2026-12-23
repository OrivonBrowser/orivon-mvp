import type { SettingKey } from '../../../../main/settings/schema.js'
import type { ChoiceOptions, Row, Section } from '../model.js'
import type { SettingsState } from '../state.js'
import { h } from '../../shared/dom.js'
import { ownRequestsWords } from '../../shared/tunnel-words.js'
import type { RoutePart, Tunnel } from '../route-part.js'
import { renderTunnelList } from './route-list-row.js'
import { renderProxyTest } from './route-test-row.js'
import { renderTunnels } from './route-tunnels.js'

const TUNNEL = 'Defaults'
const EACH = 'Your tunnels'
const OWN = 'Your proxy'
const SITES = 'Sites'

/** A setting this window is held to is shown as it is, fixed. */
const held = (key: SettingKey) => (state: SettingsState): boolean => state.isHeld(key)

/** The line under a row of a private window that always goes through one tunnel. */
export const HELD_LINE = 'This private window always goes through one tunnel, so this is fixed here.'
export const heldNote = (state: SettingsState): string | null => state.profiles?.tunnel !== undefined ? HELD_LINE : null
const heldLine = (state: SettingsState): HTMLElement | null => {
  const note = heldNote(state)
  return note === null ? null : h('p', { className: 'muted', role: 'status', textContent: note })
}

const KIND = 'network.route.kind'
const part = (state: SettingsState): RoutePart => state.part<RoutePart>('route')
const defaultOf = (state: SettingsState): Tunnel | undefined => part(state).tunnels.find((tunnel) => tunnel.isDefault)

const labelOf = (tunnel: Tunnel): string => tunnel.from === undefined ? tunnel.name : `${tunnel.name} · from ${tunnel.from}`

/** The choices of the default tunnel: each tunnel that is there and on, and the one the setting names, so the choice shows what is set. */
export function defaultTunnelChoices (state: SettingsState): ChoiceOptions {
  const current = String(state.value(KIND))
  return part(state).tunnels
    .filter((tunnel) => tunnel.isDefault || (tunnel.row !== undefined && tunnel.state !== 'off' && tunnel.state !== 'missing'))
    .map((tunnel) => ({ value: tunnel.isDefault ? current : tunnel.key, label: labelOf(tunnel) }))
}

/** Choosing an installed tunnel asks first what that makes Orivon's own requests depend on; every other choice is saved as it is made. */
async function askBeforeInstalled (value: string, state: SettingsState): Promise<boolean> {
  if (part(state).tunnels.find((tunnel) => tunnel.key === value)?.installed !== true) return false
  part(state).askInstalled(value)
  return true
}

/** Make default on a tunnel's row: the same question first, then the setting the choice above writes. */
const makeDefault = (state: SettingsState) => (key: string): void => {
  void askBeforeInstalled(key, state).then((asked) => { if (!asked) void state.set(KIND, key) })
}

/** The question before the whole browser's default tunnel is an installed one. */
export function installedTunnelNote (state: SettingsState): HTMLElement | null {
  const key = part(state).confirming
  const tunnel = part(state).tunnels.find((each) => each.key === key)
  if (tunnel === undefined) return null
  const answer = (use: boolean) => () => {
    part(state).answerInstalled()
    if (use) void state.set(KIND, tunnel.key)
  }
  return h('div', { className: 'route-confirm', role: 'group', ariaLabel: `Use ${tunnel.name} as the default tunnel?` },
    h('p', { className: 'muted', textContent: ownRequestsWords(tunnel.name) }),
    h('div', { className: 'route-confirm-buttons' },
      h('button', { className: 'btn', type: 'button', id: 'route-installed-cancel', textContent: 'Cancel', onclick: answer(false) }),
      h('button', { className: 'btn', type: 'button', id: 'route-installed-use', textContent: `Use ${tunnel.name}`, onclick: answer(true) })))
}

/** The default tunnel cannot carry anything: which it is and why, and that nothing goes another way until the person picks one. */
export function defaultTunnelProblem (state: SettingsState): string | null {
  const tunnel = defaultOf(state)
  if (tunnel === undefined) return null
  const stopped = 'Nothing that goes through your default tunnel connects, and nothing goes another way.'
  if (tunnel.state === 'failing') return `${tunnel.name} is failing${tunnel.reason === undefined ? '' : `: ${tunnel.reason}`}. Connections that go through it do not open until it carries one again.`
  if (tunnel.state === 'off') return `${tunnel.name} is switched off. ${stopped} Choose another tunnel here, or turn it on in Integrations.`
  if (tunnel.state === 'missing') return `${tunnel.name} is not available. ${stopped} Choose another tunnel here.`
  return null
}

const problemLine = (state: SettingsState): HTMLElement | null => {
  const words = defaultTunnelProblem(state)
  return words === null ? null : h('p', { className: 'problem', role: 'status', id: 'route-default-problem', textContent: words })
}

/** The default tunnel is an installed one and the whole browser is not on it yet: turning this on makes Orivon's own requests depend on it, said before the switch is pressed. */
function everywhereAsksFirst (state: SettingsState): HTMLElement | null {
  const tunnel = defaultOf(state)
  if (tunnel?.installed !== true || tunnel.state === 'missing' || state.value('network.tunnel.everywhere') === true) return null
  return h('p', { className: 'muted', role: 'status', id: 'route-everywhere-installed', textContent: ownRequestsWords(tunnel.name) })
}

/** The row ids are stable: a deep link (`orivon://settings/tunnels#route-everywhere`) and the specs name them. */
const rows: readonly Row[] = [
  {
    id: 'route-kind',
    label: 'Default tunnel',
    help: 'The tunnel for everything that has no choice of its own: what Orivon sends for itself and the whole browser when you send all of it through a tunnel, and the Ethereum and IPFS nodes Orivon runs when they follow it. Each site can use any of the tunnels whatever this says: you choose for a tab from the tunnel button in the address bar and keep it for a website with Always use for this site, and for a site kept offline under Web3sites; until you do, nothing goes through a tunnel. Your own proxy is a SOCKS5 address, such as Tor\'s. A tunnel you installed from a site is named with the site it came from.',
    keywords: ['tunnel', 'proxy', 'socks', 'socks5', 'tor', 'route', 'vpn', 'anonymous', 'network', 'apps', 'sites', 'websites', 'mixnet', 'installed', 'integration', 'third-party'],
    group: TUNNEL,
    below: (state) => heldLine(state) ?? installedTunnelNote(state) ?? problemLine(state),
    control: { type: 'choice', key: KIND, options: defaultTunnelChoices, intercept: askBeforeInstalled, locked: held(KIND) }
  },
  {
    id: 'route-everywhere',
    label: 'Send all of Orivon\'s traffic through the default tunnel',
    help: 'Every site follows this unless you set it to off or give it another tunnel (a website keeps it with Always use for this site in the tunnel button), and so does what Orivon sends for itself: update checks, usage statistics you agreed to, search suggestions and the Web3 names Orivon reads. Left outside the tunnel: this computer, the connection to the tunnel itself, and the sites you set to off. The IPFS and Swarm nodes Orivon can run connect to their peers themselves, and so do your AI models to the services behind them, so the switch under this one says whether they go through the tunnel too. Claude Code never does.',
    keywords: ['tunnel', 'proxy', 'tor', 'everything', 'all traffic', 'whole browser', 'everywhere', 'vpn', 'anonymous', 'default', 'enforce', 'browser-wide', 'browser wide'],
    group: TUNNEL,
    control: { type: 'toggle', key: 'network.tunnel.everywhere', locked: held('network.tunnel.everywhere'), // With your own address as the tunnel and no address set it cannot be turned on, but it can always be turned off.
      disabled: (state) => state.value('network.route.kind') === 'socks5' && String(state.value('network.route.proxy') ?? '').trim() === '' && state.value('network.tunnel.everywhere') !== true },
    below: (state) => heldLine(state) ?? (state.part<RoutePart>('route').heldOn && state.value('network.tunnel.everywhere') === true
      ? h('p', { className: 'problem', role: 'status', textContent: 'This is on because your settings file could not be read, so Orivon does not guess that you wanted your traffic outside the tunnel; turn it off here if you did.' })
      : everywhereAsksFirst(state))
  },
  {
    id: 'route-nodes',
    label: 'Use tunnel to run network nodes (such as IPFS and Swarm)',
    help: 'Off: the IPFS and Swarm nodes, and the Ethereum node that checks .eth names, connect directly, so pages load faster, but the networks they ask can see this computer\'s address and what is asked for: the content, the .eth names of the sites you open without a tunnel of their own, and the accounts and contracts a node reads for a page; the connections of the sites themselves still go through the tunnel. On: they go through the tunnel too, which is more private and much slower. Your AI models follow this switch too: off, checking a key, signing in and asking a service for its models go out directly, and a question a site or an AI agent on the tunnel asks a model is refused. Claude Code always connects directly. This applies while Orivon\'s traffic goes through the tunnel. A website you tunnel by itself is never served from a node that connects directly: its content is read through gateways over its own tunnel, or refused, and its .eth names and the chains it reads are asked on its own tunnel, whatever this says; the nodes serve it only when they run through that same tunnel. A change applies at once.',
    keywords: ['tunnel', 'nodes', 'node', 'ipfs', 'swarm', 'ethereum', 'light client', 'ens', 'network nodes', 'tor', 'direct', 'private', 'faster', 'slower', 'peers', 'ai', 'models', 'claude'],
    group: TUNNEL,
    control: { type: 'toggle', key: 'network.tunnel.nodes' }
  },
  {
    id: 'route-tunnels',
    label: 'Tunnels',
    help: 'Every tunnel you can pick. Each has a page of its own in Integrations, where its settings are.',
    keywords: ['tunnel', 'proxy', 'vpn', 'mixnet', 'status', 'test', 'default', 'installed', 'integration'],
    group: EACH,
    control: { type: 'custom', wide: true, render: (state) => renderTunnels(state, makeDefault(state)) }
  },
  {
    id: 'route-proxy',
    label: 'SOCKS5 address',
    help: 'Your own SOCKS5 server, such as Tor\'s 127.0.0.1:9050. Each site kept offline signs in with a user name of its own, so a server that separates circuits by it keeps them apart. A site uses it when you choose Your proxy for it, or when it is the default tunnel.',
    keywords: ['tunnel', 'proxy', 'socks', 'socks5', 'tor', 'route', 'anonymous', 'network', 'apps', 'host', 'port', 'address'],
    group: OWN,
    below: heldLine,
    control: { type: 'text', key: 'network.route.proxy', placeholder: '127.0.0.1:9050', problem: 'Enter an address as host:port, like 127.0.0.1:9050', locked: held('network.route.proxy') }
  },
  {
    id: 'route-proxy-test',
    label: 'Test your proxy',
    help: 'Checks that a SOCKS5 server answers at that address. It opens no connection through it.',
    keywords: ['tunnel', 'proxy', 'socks', 'tor', 'test', 'check', 'route'],
    group: OWN,
    below: heldLine,
    control: { type: 'custom', render: renderProxyTest }
  },
  {
    id: 'route-separate-sign-ins',
    label: 'Keep tunneled sites separate',
    help: 'Sites in a tunnel get their own sign-ins, so they can\'t link your tunneled visits to your accounts. Turn off to stay signed in to the same accounts in tunneled tabs: the cookies of each site you open in a tunnel are then kept the same as in normal browsing (not the ones of the trackers it loads), and turning it back on clears them from your tunnel profiles.',
    keywords: ['tunnel', 'separate', 'sign in', 'signed in', 'login', 'accounts', 'cookies', 'identity', 'same accounts', 'profile', 'link', 'tracking', 'share'],
    group: SITES,
    control: { type: 'toggle', key: 'network.tunnel.separateSignIns' }
  },
  {
    id: 'route-sites',
    label: 'Sites with their own tunnel setting',
    help: 'A website you keep on a tunnel lives in that tunnel\'s profile, one you keep on your proxy in your proxy profile, and one you keep off while everything else is on in your direct profile; a tab you send through a tunnel without keeping it for the site shows its sites from the same profiles while the tab lasts. Each profile keeps its cookies and storage apart from your normal browsing, unless you turn off Keep tunneled sites separate, which shares the cookies of the sites you open in a tunnel. Your extensions run in each profile, each with settings of its own, and the direct profile\'s run only while one of its sites is open. The storage stays when you give the setting up, until you remove it here.',
    keywords: ['tunnel', 'proxy', 'tor', 'sites', 'websites', 'apps', 'web3sites', 'storage', 'cookies', 'separate', 'remove', 'sign in'],
    group: SITES,
    control: { type: 'custom', wide: true, render: renderTunnelList }
  }
]

export const tunnels: Section = {
  id: 'tunnels',
  title: 'Tunnels',
  intro: 'A tunnel sends what a site does on the network through your own SOCKS5 proxy or a tunnel you installed, so the sites it reaches do not see this computer. Pick a tunnel for a tab from the tunnel button in the address bar and keep it for the website with Always use for this site, for a site kept offline under Web3sites, or send everything through the default one here.',
  rows
}
