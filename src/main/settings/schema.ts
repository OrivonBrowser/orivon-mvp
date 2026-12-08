// Every setting, in one place: its default, and what a value must be to be
// accepted. The store validates against this and the Settings page is told
// this, so the page cannot offer a value the store would refuse and a file
// edited by hand cannot make one up.
import { isAddressList, isEmptyOrAddress, MAX_LISTED_ADDRESSES } from './address-checks.js'
import { isHostList, isIdList, MAX_LISTED_HOSTS, MAX_LISTED_ID_LENGTH, MAX_LISTED_IDS } from './list-checks.js'
import { isEmptyOrBeaconUrl, isRpcList, MAX_RPCS } from './rpc-checks.js'
import { MAX_ADDRESS_LENGTH } from '../../protocols/servers/server-address.js'
import { isEmptyOrProxyAddress } from './proxy-checks.js'
import { MAX_RELAY_ADDRESS, isEmptyOrRelayAddress } from '../../protocols/ipfs-node/relay.js'
import { isEmptyOrAbsolutePath } from './path-checks.js'
import { DEFAULT_SEARCH_MODE, MAX_ENGINE_ID_LENGTH, SEARCH_MODES, isEngineChoice, isValidSearchTemplate } from '../browsing/search-engines.js'

export type SettingSpec =
  /** `labels` names options that are data, such as a search engine's own name; wording about an option is the page's. */
  | { readonly kind: 'enum', readonly options: readonly string[], readonly default: string, readonly labels?: Readonly<Record<string, string>> }
  | { readonly kind: 'bool', readonly default: boolean }
  | { readonly kind: 'int', readonly default: number, readonly min: number, readonly max: number }
  | { readonly kind: 'text', readonly default: string, readonly maxLength: number, readonly check?: (value: string) => boolean }

/** Room for the most entries at their longest, plus the separators between them. */
const HOST_LIST_LENGTH = MAX_LISTED_HOSTS * 254
const ID_LIST_LENGTH = MAX_LISTED_IDS * (MAX_LISTED_ID_LENGTH + 1)

const SPECS = {
  'appearance.theme': { kind: 'enum', options: ['system', 'light', 'dark'], default: 'system' },
  // 'auto' shows the bar when there is a bookmark to put in it.
  'appearance.bookmarksBar': { kind: 'enum', options: ['auto', 'always', 'never'], default: 'auto' },
  // Percent, as text: a choice among the zoom levels, and the level a site with none of its own gets.
  'appearance.defaultZoom': {
    kind: 'enum',
    options: ['75', '80', '90', '100', '110', '125', '150', '175', '200'],
    default: '100',
    labels: { 75: '75%', 80: '80%', 90: '90%', 100: '100%', 110: '110%', 125: '125%', 150: '150%', 175: '175%', 200: '200%' }
  },
  // What the new-tab page shows behind its search box. 'custom' needs the picture copied into the profile (src/main/newtab/background-store.ts); without it the page shows the Orivon one. It is the last option on purpose: arrowing through a drop-down fires a change at each step, and passing 'custom' asks for a file.
  'appearance.newTabBackground': { kind: 'enum', options: ['orivon', 'none', 'custom'], default: 'orivon', labels: { orivon: 'The Orivon picture', none: 'No picture', custom: 'Your own picture' } },
  // How bright the new-tab picture is drawn, in percent: 100 is the picture as it is, less is darker, more is brighter, and it starts at 80. It dims the picture alone, never the page's text, and applies to the Orivon picture and the person's own alike.
  'appearance.newTabBrightness': { kind: 'int', default: 80, min: 20, max: 180 },
  'sidePanel.side': { kind: 'enum', options: ['right', 'left'], default: 'right' },
  // Which list an address-bar search goes to. The Web3 engine and the Web2 engine are kept apart, so switching modes loses neither choice.
  'search.mode': { kind: 'enum', options: SEARCH_MODES, default: DEFAULT_SEARCH_MODE, labels: { web3: 'Web3', web2: 'Web2' } },
  // The engine each mode searches with: the id of one of the engines open in the registry (the browser's own and the ones a site added), so the options are the registry's and not this table's. An id that is not open reads as the first engine open, and the Web2 setting also takes `custom`, for the address below.
  'search.web3Engine': { kind: 'text', default: '', maxLength: MAX_ENGINE_ID_LENGTH, check: (value) => isEngineChoice('web3', value) },
  'search.engine': { kind: 'text', default: '', maxLength: MAX_ENGINE_ID_LENGTH, check: (value) => isEngineChoice('web2', value) },
  'search.customUrl': { kind: 'text', default: '', maxLength: 2048, check: (value) => value === '' || isValidSearchTemplate(value) },
  // Whether the address bar finishes what is typed from pages already visited, and whether it keeps the whole address visible.
  'addressBar.autocomplete': { kind: 'bool', default: true },
  'addressBar.showFullUrl': { kind: 'bool', default: false },
  // Whether what is typed is also sent to the search engine for suggestions: off, since it tells the engine what is being typed.
  'search.suggestions': { kind: 'bool', default: false },
  // Where downloads go: empty is the operating system's Downloads folder. With askWhere off a file is saved there without a dialog.
  'downloads.folder': { kind: 'text', default: '', maxLength: 4096, check: isEmptyOrAbsolutePath },
  'downloads.askWhere': { kind: 'bool', default: false },
  // Whether starting a download opens the list under the toolbar button.
  'downloads.showBubble': { kind: 'bool', default: true },
  // Whether pages are written down, and for how long. 90 days is provisional: what a person expects a browser to remember is not yet measured.
  'history.remember': { kind: 'bool', default: true },
  'history.retentionDays': { kind: 'enum', options: ['7', '30', '90', 'forever'], default: '90', labels: { 7: '7 days', 30: '30 days', 90: '90 days', forever: 'Forever' } },
  // Network privacy: what Orivon tells sites and how it connects. Permissive until the person chooses, except the Global Privacy Control signal, which is on.
  'privacy.cookies': { kind: 'enum', options: ['all', 'blockThirdParty'], default: 'all' },
  'privacy.globalPrivacyControl': { kind: 'bool', default: true },
  'privacy.doNotTrack': { kind: 'bool', default: false },
  'privacy.httpsOnly': { kind: 'bool', default: false },
  // Quad9 with this computer's own DNS as the fallback is the default: names are looked up over HTTPS, and a network that blocks Quad9 (a captive portal, say) still works. Cloudflare and Quad9 alone have no fallback.
  'privacy.secureDns': { kind: 'enum', options: ['quad9Fallback', 'off', 'automatic', 'cloudflare', 'quad9'], default: 'quad9Fallback' },
  // Behind a proxy the system sets, whether Orivon looks each site's address up itself, through that proxy with the Secure DNS provider, instead of the proxy looking it up (src/main/route/name-relay/). Off: the proxy looks names up, as it always has. Applied at once.
  'privacy.resolveBehindProxy': { kind: 'bool', default: false },
  // Where a routed app's traffic leaves: Nym, built in, or the SOCKS5 address below. Settings files from before this choice existed keep their address as the choice (settings-file.ts).
  // 'integration' is the active tunnel integration. It is in the table so that a saved choice is kept whatever the registry says when the file is read; it is offered, and accepted when set, only while one is active (`useChoiceCheck`), and is read as Nym when none is (`../route/route-service.ts`).
  'network.route.kind': { kind: 'enum', options: ['nym', 'socks5', 'integration'], default: 'nym', labels: { nym: 'Nym (built in)', socks5: 'Your own SOCKS5 address', integration: 'A tunnel you installed' } },
  // How much decoy traffic Nym's tunnels send. Balanced is the default: it costs a fraction of the processor time per open tunnel that strongest does (the host's README.md has the figures), and shows an observer of the connection roughly when the person is active (docs/architecture/security-model.md T85). Applied to tunnels started after a change.
  'network.nym.privacy': { kind: 'enum', options: ['balanced', 'strongest'], default: 'balanced', labels: { balanced: 'Balanced', strongest: 'Strongest' } },
  // Whether the Nym tunnel built into Orivon may run. Off stops it and refuses every app, website and browser-wide route that uses it (they are stopped, never sent direct); it matters only while the tunnel kind above is Nym. Applied at once.
  'network.nym.enabled': { kind: 'bool', default: true },
  // The one SOCKS5 proxy (host:port, such as Tor on 127.0.0.1:9050) an installed app can be routed through when the choice above is a SOCKS5 address; empty is none. Which apps use it is route-store's.
  'network.route.proxy': { kind: 'text', default: '', maxLength: 300, check: isEmptyOrProxyAddress },
  // Whether everything Orivon sends goes through that proxy unless a site or app is set to off: the state an origin with no entry of its own follows (route-store's `on` and `off` entries override it).
  'network.tunnel.everywhere': { kind: 'bool', default: false },
  // Whether the IPFS and Swarm nodes Orivon runs go through the tunnel too while the whole browser does. Off: they connect directly, so IPFS and Swarm pages load at a normal speed, and the networks they ask see this computer's address (docs/architecture/security-model.md T86). Applied at once.
  'network.tunnel.nodes': { kind: 'bool', default: false },
  // Whether a site in a tunnel profile has sign-ins of its own. On: the profiles' cookies are apart from the default session's. Off: they are kept in step (route/cookie-mirror/), and turning it back on clears the profiles' cookies. Applied at once.
  'network.tunnel.separateSignIns': { kind: 'bool', default: true },
  // What a site may do without being asked about it, one default per kind (site-settings/kinds.ts lists them). A site's own answer overrides.
  'sites.camera': { kind: 'enum', options: ['ask', 'block'], default: 'ask' },
  'sites.microphone': { kind: 'enum', options: ['ask', 'block'], default: 'ask' },
  'sites.location': { kind: 'enum', options: ['ask', 'block'], default: 'ask' },
  'sites.clipboardRead': { kind: 'enum', options: ['ask', 'block'], default: 'ask' },
  'sites.midi': { kind: 'enum', options: ['ask', 'block'], default: 'ask' },
  'sites.idle': { kind: 'enum', options: ['ask', 'block'], default: 'ask' },
  'sites.windowManagement': { kind: 'enum', options: ['ask', 'block'], default: 'ask' },
  'sites.notifications': { kind: 'enum', options: ['ask', 'block'], default: 'ask' },
  'sites.webgpu': { kind: 'enum', options: ['ask', 'block'], default: 'ask' },
  'sites.devices': { kind: 'enum', options: ['ask', 'block'], default: 'ask' },
  'sites.screenShare': { kind: 'enum', options: ['ask', 'block'], default: 'ask' },
  'sites.autoDownloads': { kind: 'enum', options: ['ask', 'block'], default: 'ask' },
  'sites.popups': { kind: 'enum', options: ['block', 'allow'], default: 'block' },
  'sites.javascript': { kind: 'enum', options: ['allow', 'block'], default: 'allow' },
  'sites.images': { kind: 'enum', options: ['allow', 'block'], default: 'allow' },
  'sites.sound': { kind: 'enum', options: ['allow', 'block'], default: 'allow' },
  // Whether an AI agent may run at all. Off until the person turns it on, or adds an agent from a site and answers that this turns agents on; turning it off ends what the agent is doing. Applied at once.
  'ai.agent': { kind: 'bool', default: false },
  // Whether Orivon offers to keep a login a person types, and to fill one they saved.
  'passwords.offerToSave': { kind: 'bool', default: true },
  'passwords.autofill': { kind: 'bool', default: true },
  // Whether Orivon asks GitHub, once a day, if a newer release exists. It never installs anything. On by default; a person can turn it off.
  'updates.check': { kind: 'bool', default: true },
  // An earlier version's switch of every light client. Nothing writes it now: the consumers that took the clients over carry an "off" of it once, each under a carried flag of its own (below, and the one beside the package's rows), and it stays as the person had it until the last has.
  'web3.lightClient': { kind: 'bool', default: true },
  // Whether the earlier switch above was carried into the rows of the packages that took over the light clients' other half: set once their rows were switched off, so a row the person turns on later is not switched off at the next start.
  'web3.lightClientCarried': { kind: 'bool', default: false },
  // Whether the light client of the node Orivon still runs for the person is on: the switch of its row, which is the only thing that writes it. Applied at once.
  'web3.nodeLightClient': { kind: 'bool', default: true },
  // Whether the earlier switch was carried into that row: set once the row took an "off", so a row the person turns on later is not switched off at the next start. Apart from the flag above, so neither carry settles the other.
  'web3.nodeLightClientCarried': { kind: 'bool', default: false },
  // Whether the light client asks Orivon's servers, or the ones named below: those replace Orivon's for the field they fill and are never added to them, and Orivon's are not asked when they fail. Applied at once.
  'web3.ethServers': { kind: 'enum', options: ['orivon', 'custom'], default: 'orivon', labels: { orivon: "Orivon's servers", custom: 'Your own servers' } },
  // The person's Ethereum servers, one address a line, asked in order, read only while the choice above is 'custom'; empty keeps Orivon's. An address may hold a key: the value is never logged or reported, and is shown masked.
  'web3.ethRpcs': { kind: 'text', default: '', maxLength: MAX_RPCS * (MAX_ADDRESS_LENGTH + 1), check: isRpcList },
  // The person's beacon server, read only while the choice above is 'custom'; empty keeps Orivon's. Same care as above.
  'web3.ethBeacon': { kind: 'text', default: '', maxLength: MAX_ADDRESS_LENGTH, check: isEmptyOrBeaconUrl },
  // The same three for Gnosis Chain's light client, which asks Orivon's servers or these, by the same rules and with the same care. The addresses are checked as an Ethereum server's are.
  'web3.gnosisServers': { kind: 'enum', options: ['orivon', 'custom'], default: 'orivon', labels: { orivon: "Orivon's servers", custom: 'Your own servers' } },
  'web3.gnosisRpcs': { kind: 'text', default: '', maxLength: MAX_RPCS * (MAX_ADDRESS_LENGTH + 1), check: isRpcList },
  'web3.gnosisBeacon': { kind: 'text', default: '', maxLength: MAX_ADDRESS_LENGTH, check: isEmptyOrBeaconUrl },
  // An earlier version's setting that the IPFS package holds now. Nothing reads it but the package's carry, which moves a value the person set once at the first start and puts it back to its default; it stays in the table only so that carry can read it.
  'web3.ipfsLookupService': { kind: 'bool', default: true },
  // An earlier version's setting that the IPFS package holds now. Nothing reads it but the package's carry, which moves a value the person set once at the first start and puts it back to its default; it stays in the table only so that carry can read it.
  'web3.ipfsPublishRelay': { kind: 'text', default: '', maxLength: MAX_RELAY_ADDRESS, check: isEmptyOrRelayAddress },
  // Whether the router is asked to forward one TCP port to this computer while a site is published, so visitors can dial the IPFS node directly. On by default, because publishing is already the person's yes; off, only a relay they name can reach the site. The router's mapping is removed when publishing stops and when Orivon quits. Applied at once.
  'web3.ipfsOpenPort': { kind: 'bool', default: true },
  // An earlier version's setting that the IPFS package holds now. Nothing reads it but the package's carry, which moves a value the person set once at the first start and puts it back to its default; it stays in the table only so that carry can read it.
  'web3.ipfsKeepAnnounced': { kind: 'bool', default: true },
  // Whether the IPFS node keeps findable the IPNS names a page read through IPFS_0_3 (the signed record it checked, put to the network again every twelve hours while the node runs), so a name does not vanish after its publisher's computer went off. Off lets go of every one. Applied at once.
  'web3.ipfsKeepReadNames': { kind: 'bool', default: true },
  // Whether the Web3 Score providers that are on are all asked, and a level is shown from the first that judged the page. Off asks only the first (docs/architecture/web3-score-provider.md section Several providers). Applied at once.
  'web3.scoreMix': { kind: 'bool', default: true },
  // The Web3 Score providers whose block list is not used, by the id of their row in Integrations, one per line. A provider that publishes a list has it used unless it is named here (docs/architecture/web3-score-provider.md section Block lists). Applied at once.
  'web3.scoreFilterOff': { kind: 'text', default: '', maxLength: ID_LIST_LENGTH, check: isIdList },
  // Whether an address under a gateway in force opens as the name it stands for instead. Applied at once.
  'web3.ethGatewayRedirect': { kind: 'bool', default: true },
  // Whether a site its first Web3 Score provider rates Level 4, with no provider warning about it, has its high-risk requests shown in amber instead of red. Severe requests never change, and neither does what the site may do. Applied at once.
  'consent.softenForLevel4': { kind: 'bool', default: true },
  // Whether a site its first Web3 Score provider rates Level 4, with no provider warning about it, is connected to the wallet's Ethereum, Bitcoin and Nostr codes without a question. Off asks every site. A value-moving request is asked either way. Applied at once.
  'wallet.connectAtLevel4': { kind: 'bool', default: true },
  // Whether a call whose plan-paid language model could not answer may go on to one the person pays for request by request. Off: an answer is never paid for in a way the person did not choose (src/main/standards/who-pays.ts). Applied at once.
  'models.fallbackToPerRequest': { kind: 'bool', default: false },
  // Every tab's page can be inspected unless the person turns it off; where the tools open is theirs too.
  'developer.tools': { kind: 'bool', default: true },
  'developer.dock': { kind: 'enum', options: ['right', 'bottom', 'undocked'], default: 'right' },
  // Whether the Sepolia and Hoodi test networks can be read: each starts a light client of its own at its first use, which costs memory. Applied at once.
  'developer.ethTestnets': { kind: 'bool', default: false },
  // Load an integration from a folder on this computer, and the Integrations page's Unpacked view: off until the person turns it on, and while off no command of it answers.
  'developer.unpackedIntegrations': { kind: 'bool', default: false },
  // What a launch opens: the new-tab page, the last session, or a list of pages (one address per line, at most eight).
  'startup.mode': { kind: 'enum', options: ['newTab', 'continue', 'pages'], default: 'newTab' },
  // Room for the most addresses at their longest (2048 each), one per line.
  'startup.pages': { kind: 'text', default: '', maxLength: MAX_LISTED_ADDRESSES * 2049, check: isAddressList },
  // Empty means the new-tab page.
  'home.url': { kind: 'text', default: '', maxLength: 2048, check: isEmptyOrAddress },
  'toolbar.home': { kind: 'bool', default: false },
  // 'auto' shows the button while a download is under way or was recent.
  'toolbar.downloads': { kind: 'enum', options: ['auto', 'always', 'never'], default: 'auto' },
  // 'auto' shows the Extensions button while at least one extension is installed; 'always' is the default, so a new profile has the button before anything is installed.
  'toolbar.extensions': { kind: 'enum', options: ['auto', 'always', 'never'], default: 'always' },
  'spellcheck.enabled': { kind: 'bool', default: true },
  // The reader view's own text settings; the size is in pixels, as text.
  'reader.font': { kind: 'enum', options: ['sans', 'serif'], default: 'sans' },
  'reader.size': { kind: 'enum', options: ['14', '16', '18', '20', '24', '28'], default: '18' },
  'reader.width': { kind: 'enum', options: ['narrow', 'medium', 'wide'], default: 'medium' },
  'reader.theme': { kind: 'enum', options: ['auto', 'light', 'sepia', 'dark'], default: 'auto' },
  // Caret browsing is off until asked for, and asks before it turns on.
  'accessibility.caretBrowsing': { kind: 'bool', default: false },
  'accessibility.caretAsk': { kind: 'bool', default: true },
  'tabs.lastTabClosed': { kind: 'enum', options: ['closeWindow', 'newTab'], default: 'closeWindow' },
  // Tabs that have not been used for a while go to sleep and wake when opened. 30 minutes is provisional: what a person expects a browser to do with an idle tab is not yet measured.
  'performance.memorySaver': { kind: 'bool', default: true },
  'performance.sleepAfter': { kind: 'enum', options: ['15m', '30m', '1h', '2h', '4h'], default: '30m', labels: { '15m': '15 minutes', '30m': '30 minutes', '1h': '1 hour', '2h': '2 hours', '4h': '4 hours' } },
  // Sites that never go to sleep, one per line.
  'performance.keepAwake': { kind: 'text', default: '', maxLength: HOST_LIST_LENGTH, check: isHostList },
  'performance.energySaver': { kind: 'enum', options: ['off', 'battery'], default: 'off' },
  // Whether an X11 session draws through Vulkan, which is what gives pages WebGPU there. Off: Chromium turns WebGPU off on X11 for every graphics card (src/main/graphics/README.md). Read when Orivon starts.
  'graphics.webgpuOnX11': { kind: 'bool', default: false },
  // Load unpacked, Reload for an unpacked extension: off until the person turns it on.
  'extensions.developerMode': { kind: 'bool', default: false },
  // Whether an extension installed from now on gets a place on the toolbar.
  'extensions.pinInstalled': { kind: 'bool', default: false },
  // Read only for an extension with no recorded pin (one whose install predates `extensions.pinInstalled`): settings keep non-default values only, so flipping this default would move every such extension that was never chosen for.
  'extensions.pinNew': { kind: 'bool', default: true }
} as const satisfies Record<string, SettingSpec>

export type SettingKey = keyof typeof SPECS

type ValueOf<S extends SettingSpec> =
  S extends { readonly kind: 'enum', readonly options: readonly (infer O)[] } ? O
    : S extends { readonly kind: 'bool' } ? boolean
      : S extends { readonly kind: 'int' } ? number
        : string

export type SettingsValues = { readonly [K in SettingKey]: ValueOf<(typeof SPECS)[K]> }
export type SettingValue = string | number | boolean

export const SETTINGS: Readonly<Record<SettingKey, SettingSpec>> = SPECS

export function isSettingKey (key: unknown): key is SettingKey {
  return typeof key === 'string' && Object.hasOwn(SPECS, key)
}

/** The value if `value` is acceptable for `spec`, else undefined. */
export function validateSetting (spec: SettingSpec, value: unknown): SettingValue | undefined {
  switch (spec.kind) {
    case 'enum':
      return typeof value === 'string' && spec.options.includes(value) ? value : undefined
    case 'bool':
      return typeof value === 'boolean' ? value : undefined
    case 'int':
      return typeof value === 'number' && Number.isInteger(value) && value >= spec.min && value <= spec.max ? value : undefined
    case 'text':
      return typeof value === 'string' && value.length <= spec.maxLength && spec.check?.(value) !== false ? value : undefined
  }
}

const choiceChecks = new Map<SettingKey, (value: string) => boolean>()

/**
 * Registers the check of a choice that holds only while something is there: the active tunnel integration for `network.route.kind`.
 * It is asked when the person changes the setting and when the page is told the options, never when a saved file is read, because
 * before the registry is up nothing is active and a saved choice would be dropped, and the next save would lose it. A choice that
 * fails it at read time is read as the default by whoever uses it. Returns the removal.
 */
export function useChoiceCheck (key: SettingKey, check: (value: string) => boolean): () => void {
  choiceChecks.set(key, check)
  return () => { if (choiceChecks.get(key) === check) choiceChecks.delete(key) }
}

/** Whether `value` may be chosen for `key` now. Options with no registered check may always be; `network.route.kind`'s third-party tunnel may not until one is registered and answers yes. */
export function isChoosable (key: SettingKey, value: unknown): boolean {
  if (key === 'network.route.kind' && value === 'integration') return choiceChecks.get(key)?.(value) === true
  return typeof value !== 'string' || choiceChecks.get(key)?.(value) !== false
}

/** What the Settings page is told about one setting: no functions, so it can cross IPC. */
export type SettingDescription =
  | { readonly key: SettingKey, readonly kind: 'enum', readonly options: readonly string[], readonly default: string, readonly labels: Readonly<Record<string, string>> }
  | { readonly key: SettingKey, readonly kind: 'bool', readonly default: boolean }
  | { readonly key: SettingKey, readonly kind: 'int', readonly default: number, readonly min: number, readonly max: number }
  | { readonly key: SettingKey, readonly kind: 'text', readonly default: string, readonly maxLength: number }

export function describeSettings (): SettingDescription[] {
  return (Object.keys(SPECS) as SettingKey[]).map((key): SettingDescription => {
    const spec = SETTINGS[key]
    switch (spec.kind) {
      case 'enum': return { key, kind: 'enum', options: spec.options.filter((option) => isChoosable(key, option)), default: spec.default, labels: spec.labels ?? {} }
      case 'bool': return { key, kind: 'bool', default: spec.default }
      case 'int': return { key, kind: 'int', default: spec.default, min: spec.min, max: spec.max }
      case 'text': return { key, kind: 'text', default: spec.default, maxLength: spec.maxLength }
    }
  })
}
