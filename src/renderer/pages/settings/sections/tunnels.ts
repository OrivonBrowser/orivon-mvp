import type { SettingKey } from '../../../../main/settings/schema.js'
import type { ChoiceOptions, Row, Section } from '../model.js'
import type { SettingsState } from '../state.js'
import { h } from '../../shared/dom.js'
import { nymReason, nymStatusWords } from '../../shared/nym-words.js'
import { failingTunnelWords, installedTunnelLabel, ownRequestsWords, removedTunnelWords, switchedOnTunnelWords } from '../../shared/tunnel-words.js'
import type { RoutePart } from '../route-part.js'
import { renderTunnelList } from './route-list-row.js'
import { renderTunnelTest } from './route-test-row.js'

const TUNNEL = 'Defaults'
const NYM = 'Nym'
const OWN = 'Your proxy'
const SITES = 'Sites'

/** A setting this window is held to is shown as it is, fixed. */
const held = (key: SettingKey) => (state: SettingsState): boolean => state.isHeld(key)

/** The line under a row of a private window that always goes through Nym. */
export const HELD_LINE = 'This private window always goes through Nym, so this is fixed here.'
export const heldNote = (state: SettingsState): string | null => state.profiles?.tunnel === 'nym' ? HELD_LINE : null
const heldLine = (state: SettingsState): HTMLElement | null => {
  const note = heldNote(state)
  return note === null ? null : h('p', { className: 'muted', role: 'status', textContent: note })
}

const KIND = 'network.route.kind'
const part = (state: SettingsState): RoutePart => state.part<RoutePart>('route')

/** The choices of the default tunnel: the two Orivon provides, and the tunnel integration the person made active while there is one, named as it named itself. */
export function defaultTunnelChoices (state: SettingsState): ChoiceOptions {
  const described = state.description(KIND)
  const own = described?.kind === 'enum' ? described.options.filter((value) => value !== 'integration').map((value) => ({ value, label: described.labels[value] ?? value })) : []
  const installed = part(state).thirdParty
  return installed === null ? own : [...own, { value: 'integration', label: installedTunnelLabel(installed) }]
}

/** Choosing the installed tunnel asks first what that makes Orivon's own requests depend on; every other choice is saved as it is made. */
async function askBeforeInstalled (value: string, state: SettingsState): Promise<boolean> {
  if (value !== 'integration' || part(state).thirdParty === null) return false
  part(state).askThirdParty()
  return true
}

/** The question before the whole browser's default tunnel is an installed one, and what is said after one went away. */
export function installedTunnelNote (state: SettingsState): HTMLElement | null {
  const { thirdParty, removed, confirming } = part(state)
  if (confirming && thirdParty !== null) {
    const answer = (use: boolean) => () => {
      part(state).answerThirdParty()
      if (use) void state.set(KIND, 'integration')
    }
    return h('div', { className: 'route-confirm', role: 'group', ariaLabel: `Use ${thirdParty.name} as the default tunnel?` },
      h('p', { className: 'muted', textContent: ownRequestsWords(thirdParty.name) }),
      h('div', { className: 'route-confirm-buttons' },
        h('button', { className: 'btn', type: 'button', id: 'route-installed-cancel', textContent: 'Cancel', onclick: answer(false) }),
        h('button', { className: 'btn', type: 'button', id: 'route-installed-use', textContent: `Use ${thirdParty.name}`, onclick: answer(true) })))
  }
  // The notice stays while something still chose the tunnel that went away: the default, or a site of the list.
  const chosen = state.value(KIND) === 'integration' || (part(state).rows ?? []).some((row) => row.entry === 'integration')
  return removed !== null && thirdParty === null && chosen ? h('p', { className: 'muted', role: 'status', textContent: removedTunnelWords(removed) }) : null
}

/** The tunnel integration that is active cannot open the connections it is given: its name and why, where the error page of a tab that went through it sends the person. */
export function failingTunnelNote (state: SettingsState): HTMLElement | null {
  const { thirdParty, thirdPartyFailing } = part(state)
  return thirdParty === null || thirdPartyFailing === null ? null : h('p', { className: 'problem', role: 'status', id: 'route-installed-failing', textContent: failingTunnelWords(thirdParty.name, thirdPartyFailing) })
}

/** The tunnel integration is switched on and is not the default tunnel: it is offered here and in the tunnel button, and carries only what is sent through it. */
export function switchedOnTunnelNote (state: SettingsState): HTMLElement | null {
  const { thirdParty } = part(state)
  return thirdParty === null || state.value(KIND) === 'integration' ? null : h('p', { className: 'muted', role: 'status', id: 'route-installed-switched-on', textContent: switchedOnTunnelWords(thirdParty.name) })
}

/** The default tunnel is the installed one and the whole browser is not on it yet: turning this on makes Orivon's own requests depend on it, said before the switch is pressed. */
function everywhereAsksFirst (state: SettingsState): HTMLElement | null {
  const { thirdParty } = part(state)
  if (thirdParty === null || state.value(KIND) !== 'integration' || state.value('network.tunnel.everywhere') === true) return null
  return h('p', { className: 'muted', role: 'status', id: 'route-everywhere-installed', textContent: ownRequestsWords(thirdParty.name) })
}

/** What stands under the default tunnel while an installed tunnel is switched on: that it is failing, when it is, and what it carries while it is not the default. */
function tunnelNotes (state: SettingsState): HTMLElement | null {
  const notes = [failingTunnelNote(state), switchedOnTunnelNote(state)].filter((note): note is HTMLElement => note !== null)
  return notes.length <= 1 ? notes[0] ?? null : h('div', { className: 'route-notes' }, ...notes)
}

/** The row ids are stable: a deep link (`orivon://settings/tunnels#route-everywhere`) and the specs name them. */
const rows: readonly Row[] = [
  {
    id: 'route-kind',
    label: 'Default tunnel',
    help: 'The tunnel for everything that has no choice of its own: what Orivon sends for itself and the whole browser when you send all of it through a tunnel, and the Ethereum and IPFS nodes Orivon runs when they follow it. Each site can use any of the tunnels whatever this says: you choose for a tab from the tunnel button in the address bar and keep it for a website with Always use for this site, and for a site kept offline under Web3sites; until you do, nothing goes through a tunnel. Nym is a mixnet built into Orivon: each site gets a tunnel of its own, and the sites it reaches see an exit address, not this computer. Your own proxy is a SOCKS5 address, such as Tor\'s. A tunnel you installed from a site is a third choice while it is the active one, named with the site it came from.',
    keywords: ['tunnel', 'proxy', 'socks', 'socks5', 'tor', 'route', 'vpn', 'anonymous', 'network', 'apps', 'sites', 'websites', 'nym', 'mixnet', 'built in', 'installed', 'integration', 'third-party'],
    group: TUNNEL,
    below: (state) => heldLine(state) ?? installedTunnelNote(state) ?? tunnelNotes(state),
    control: { type: 'choice', key: KIND, options: defaultTunnelChoices, intercept: askBeforeInstalled, locked: held(KIND) }
  },
  {
    id: 'route-everywhere',
    label: 'Send all of Orivon\'s traffic through the default tunnel',
    help: 'Every site follows this unless you set it to off or give it the other tunnel (a website keeps it with Always use for this site in the tunnel button), and so does what Orivon sends for itself: update checks, usage statistics you agreed to, search suggestions and the Web3 names Orivon reads. Left outside the tunnel: this computer, the connection to the tunnel itself, and the sites you set to off. The IPFS and Swarm nodes Orivon can run connect to their peers themselves, so the switch under this one says whether they go through the tunnel too.',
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
    help: 'Off: the IPFS and Swarm nodes, the Ethereum node that checks .eth names and the Gnosis Chain light client (the Helios package runs both) connect directly, so pages load faster, but the networks they ask can see this computer\'s address and what is asked for: the content, the .eth names of the sites you open without a tunnel of their own, and the accounts and contracts read on Gnosis Chain; the connections of the sites themselves still go through the tunnel. On: they go through the tunnel too, which is more private and much slower. This applies while Orivon\'s traffic goes through the tunnel. A website you tunnel by itself is never served from a node that connects directly: its content is read through gateways over its own tunnel, or refused, and its .eth names are asked on its own tunnel, and so are its reads of Gnosis Chain, whatever this says; the nodes serve it only when they run through that same tunnel. A change applies at once.',
    keywords: ['tunnel', 'nodes', 'node', 'ipfs', 'swarm', 'ethereum', 'gnosis', 'helios', 'light client', 'ens', 'network nodes', 'nym', 'tor', 'direct', 'private', 'faster', 'slower', 'peers'],
    group: TUNNEL,
    control: { type: 'toggle', key: 'network.tunnel.nodes' }
  },
  {
    id: 'route-nym-enabled',
    label: 'Let Nym run',
    help: 'Turn it off and Nym stops. Every site set to use the tunnel, and the whole browser if you chose that, is then stopped rather than sent directly, until you turn it on again. A change applies at once.',
    keywords: ['nym', 'mixnet', 'tunnel', 'off', 'stop', 'switch', 'network'],
    group: NYM,
    below: heldLine,
    control: { type: 'toggle', key: 'network.nym.enabled', locked: held('network.nym.enabled') }
  },
  {
    id: 'route-nym-status',
    label: 'Nym',
    help: 'Nym\'s gateways see this computer\'s address; what a site connects to sees only an exit address. It stops some minutes after the last site stops using it.',
    keywords: ['nym', 'mixnet', 'tunnel', 'status', 'gateway'],
    group: NYM,
    control: { type: 'info', text: (state) => nymStatusWords(state.part<RoutePart>('route').nym) },
    below: (state) => {
      const reason = nymReason(state.part<RoutePart>('route').nym)
      return reason === undefined || reason === '' ? null : h('p', { className: 'muted', textContent: reason })
    }
  },
  {
    id: 'route-nym-privacy',
    label: 'Nym privacy',
    help: 'Balanced: uses little power. Someone watching your connection can see roughly when you are active, not what you do. Strongest: Nym\'s full protection, a steady stream of decoy traffic that hides when you are active. It uses about a third of a processor core for each open tunnel. A tunnel that is open is replaced when its site has nothing open on it, so a site that always has a connection open keeps its old level.',
    keywords: ['nym', 'mixnet', 'privacy', 'cover traffic', 'decoy', 'power', 'battery', 'cpu', 'processor', 'balanced', 'strongest', 'tunnel'],
    group: NYM,
    control: {
      type: 'choice',
      key: 'network.nym.privacy',
      options: [
        { value: 'balanced', label: 'Balanced' },
        { value: 'strongest', label: 'Strongest' }
      ]
    }
  },
  {
    id: 'route-nym-test',
    label: 'Test Nym',
    help: 'Brings Nym up, looks a name up through it and says how long that took.',
    keywords: ['tunnel', 'nym', 'mixnet', 'test', 'check', 'route'],
    group: NYM,
    control: { type: 'custom', render: renderTunnelTest('nym') }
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
    control: { type: 'custom', render: renderTunnelTest('socks5') }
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
    help: 'A website you keep on Nym lives in your Nym profile, one you keep on your proxy in your proxy profile, and one you keep off while everything else is on in your direct profile; a tab you send through a tunnel without keeping it for the site shows its sites from the same profiles while the tab lasts. Each profile keeps its cookies and storage apart from your normal browsing, unless you turn off Keep tunneled sites separate, which shares the cookies of the sites you open in a tunnel. Your extensions run in each profile, each with settings of its own, and the direct profile\'s run only while one of its sites is open. The storage stays when you give the setting up, until you remove it here.',
    keywords: ['tunnel', 'proxy', 'tor', 'sites', 'websites', 'apps', 'web3sites', 'storage', 'cookies', 'separate', 'remove', 'sign in'],
    group: SITES,
    control: { type: 'custom', wide: true, render: renderTunnelList }
  }
]

export const tunnels: Section = {
  id: 'tunnels',
  title: 'Tunnels',
  intro: 'A tunnel sends what a site does on the network through Nym, your own SOCKS5 proxy or a tunnel you installed, so the sites it reaches do not see this computer. Pick a tunnel for a tab from the tunnel button in the address bar and keep it for the website with Always use for this site, for a site kept offline under Web3sites, or send everything through the default one here.',
  rows
}
