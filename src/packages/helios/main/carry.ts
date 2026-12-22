// The earlier server settings, lent to the package's page once (`../../../main/integration-host/host-offer.ts` is the door). A profile of an earlier version holds the servers the person chose for
// Ethereum as three settings of the browser, the same three for Gnosis Chain, and the on/off switches of the light clients; the package keeps its servers in its own page's storage and its switch is its row.
// What is offered here is the six settings, with each address the package's declaration reaches, and the browser forgets its copy only once the page says it holds them. An address the declaration cannot reach (a server
// on a home network) is not offered: it is named in the offer by its masked form, so the page can say so, and a choice left with no server to ask waits for the person (`pending`) and never falls
// back to Orivon's. The switch is carried as a row that is added off. No Electron: the settings, the log and the report are given. Nothing is sealed: these are server addresses the settings
// file already holds in plain text, and the offer is answered only to the host page's own same-origin fetch, so no browser secret is needed and the offer is never "not ready".
// Until the page confirms, and after a carry that failed, the addresses stay in the settings file, so each one with a key in it is noted for the log and report scrub (`noteEarlierServers`) before anything prints it.
import { importedAll } from '../../../integrations/host-offer-wire.js'
import { lendHostOffer } from '../../../main/integration-host/host-offer-hook.js'
import type { HostOffer, OfferMaker } from '../../../main/integration-host/host-offer.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { displayEndpoint, isWholeAddress, MASK, secretParts } from '../../../protocols/servers/endpoint-mask.js'
import { GNOSIS_VALUE, SETTINGS_VALUE } from '../integration/carry.js'
import { HELIOS_DECLARATION_ID } from '../integration/declaration.js'
import { isReached, linesOf } from '../integration/server-checks.js'
import type { PendingField } from '../integration/servers.js'
import { noteCarry } from './report-section.js'

/** The browser's settings an earlier version kept for Helios. They stay in its schema as long as this carry reads them. */
export type EarlierKey = 'web3.ethServers' | 'web3.ethRpcs' | 'web3.ethBeacon' | 'web3.gnosisServers' | 'web3.gnosisRpcs' | 'web3.gnosisBeacon' | 'web3.lightClient' | 'web3.nodeLightClient' | 'web3.lightClientCarried'

export interface EarlierSettings {
  readonly get: (key: EarlierKey) => string | boolean
  /** Puts the setting back to its default: how the browser forgets its copy. */
  readonly reset: (key: EarlierKey) => void
  /** Records that a switch was carried, in the setting kept for that. */
  readonly set: (key: EarlierKey, value: boolean) => void
  /** Whether the settings file has been read: before that every setting reads as its default, so the switch is not carried. */
  readonly loaded: () => boolean
  /** Whether this process is held to the value of a setting for its whole life, as a private window held to a tunnel is held to Orivon's servers. A process that holds nothing leaves it out. */
  readonly held?: (key: EarlierKey) => boolean
  /** Tells `listener` the key of each setting that changes from now on, whichever it is. */
  readonly onChange: (listener: (key: string) => void) => void
}

/** Tells the log and report scrub a string that would give away a key, and what shows in its place. */
export type NoteSecret = (secret: string, shown: string) => void

export interface CarryDeps {
  readonly settings: EarlierSettings
  /** The origin the package's packet is installed under: the page's principal is made of it. */
  readonly origin: string
  /** One line for the log: counts and states, never an address. */
  readonly say: (line: string) => void
  /** A carry that did not finish cleanly, for the report: a short reason in `why` (lowercase letters, digits and hyphens). */
  readonly refuse: (why: string) => void
  /** Notes an address's secret parts for the log and report scrub, as the person's earlier servers are read. */
  readonly note: NoteSecret
}

/** The six servers settings of an earlier version, forgotten together. */
const SERVER_KEYS: readonly EarlierKey[] = ['web3.ethServers', 'web3.ethRpcs', 'web3.ethBeacon', 'web3.gnosisServers', 'web3.gnosisRpcs', 'web3.gnosisBeacon']

/** The three settings of one chain's servers. */
export const KEYS_OF = {
  ethereum: ['web3.ethServers', 'web3.ethRpcs', 'web3.ethBeacon'],
  gnosis: ['web3.gnosisServers', 'web3.gnosisRpcs', 'web3.gnosisBeacon']
} as const

/**
 * Notes, for the log and report scrub, every string of the addresses one chain's earlier settings hold that would give a key away, with what shows in its place: the address becomes its masked form, any other
 * part `••••`. Read whatever the choice is, so an address typed before the person went back to Orivon's servers stays out of the log too. A trailing slash was never part of a beacon address: the light client
 * appends its paths.
 */
function noteChain (settings: Pick<EarlierSettings, 'get'>, chain: keyof typeof KEYS_OF, note: NoteSecret): void {
  const [, rpcsKey, beaconKey] = KEYS_OF[chain]
  const rpcs = settings.get(rpcsKey)
  const beacon = settings.get(beaconKey)
  if (typeof rpcs !== 'string' || typeof beacon !== 'string') return
  const single = beacon.trim().replace(/\/+$/, '')
  for (const url of [...linesOf(rpcs), ...(single === '' ? [] : [single])]) {
    for (const part of secretParts(url)) note(part, isWholeAddress(part, url) ? displayEndpoint(url) : MASK)
  }
}

/** Notes the secrets of the servers both chains' earlier settings hold, as they stand now. Noting again is harmless: a secret is remembered for the run. */
export function noteEarlierServers (settings: Pick<EarlierSettings, 'get'>, note: NoteSecret): void {
  for (const chain of Object.keys(KEYS_OF) as Array<keyof typeof KEYS_OF>) noteChain(settings, chain, note)
}

/** Notes the earlier servers now and again at each change of one of the six settings, so a key is out of the log from the moment it is read until the run ends, whatever the carry did. */
export function watchEarlierServers (settings: Pick<EarlierSettings, 'get' | 'onChange'>, note: NoteSecret): void {
  noteEarlierServers(settings, note)
  settings.onChange((key) => {
    // The exact keys: `web3.ethGatewayRedirect` starts with the same letters and has nothing to do with the servers.
    if ((SERVER_KEYS as readonly string[]).includes(key)) noteEarlierServers(settings, note)
  })
}

export interface Classified {
  /** The addresses the declaration reaches, one a line. */
  readonly rpcs: string
  readonly beacon: string
  readonly pending: readonly PendingField[]
  /** The addresses it does not reach, as the logs and the page name them: masked, never whole. */
  readonly skipped: readonly string[]
  /** How many addresses are carried. */
  readonly carried: number
}

/** Which of the person's addresses the package reaches. A field the person filled that ends empty is `pending` when they chose their own servers. */
export function classify (choice: 'orivon' | 'custom', rpcs: string, beacon: string): Classified {
  const lines = linesOf(rpcs)
  const reached = lines.filter(isReached)
  const single = beacon.trim()
  const beaconReached = single !== '' && isReached(single)
  const pending: PendingField[] = [
    ...(choice === 'custom' && lines.length > 0 && reached.length === 0 ? ['execution' as const] : []),
    ...(choice === 'custom' && single !== '' && !beaconReached ? ['beacon' as const] : [])
  ]
  return {
    rpcs: reached.join('\n'),
    beacon: beaconReached ? single : '',
    pending,
    skipped: [...lines.filter((line) => !isReached(line)), ...(single !== '' && !beaconReached ? [single] : [])].map(displayEndpoint),
    carried: reached.length + (beaconReached ? 1 : 0)
  }
}

/** One chain's three settings as the browser holds them, classified; undefined while they are at their defaults or are not settings of that shape. */
function earlierChoice (deps: CarryDeps, chain: keyof typeof KEYS_OF): { readonly choice: 'orivon' | 'custom', readonly found: Classified } | undefined {
  const [serversKey, rpcsKey, beaconKey] = KEYS_OF[chain]
  const chosen = deps.settings.get(serversKey)
  const rpcs = deps.settings.get(rpcsKey)
  const beacon = deps.settings.get(beaconKey)
  if (typeof rpcs !== 'string' || typeof beacon !== 'string' || (chosen !== 'orivon' && chosen !== 'custom')) return undefined
  if (chosen === 'orivon' && rpcs === '' && beacon === '') return undefined
  return { choice: chosen, found: classify(chosen, rpcs, beacon) }
}

const textOf = ({ choice, found }: { readonly choice: 'orivon' | 'custom', readonly found: Classified }, skipped: readonly string[] | undefined): string =>
  JSON.stringify({ choice, rpcs: found.rpcs, beacon: found.beacon, pending: found.pending, ...(skipped === undefined ? {} : { skipped }) })

/** The offer for the package's page, made at each of its starts: nothing while the six settings are at their defaults (before the carry, and after it), else the settings of each chain that holds a choice. */
export function earlierSettingsOffer (deps: CarryDeps): OfferMaker {
  const { settings } = deps
  return async () => {
    // Whatever the offer is made of is noted first: a key never reaches a line the page or the host prints.
    noteEarlierServers(settings, deps.note)
    const ethereum = earlierChoice(deps, 'ethereum')
    const gnosis = earlierChoice(deps, 'gnosis')
    if (ethereum === undefined && gnosis === undefined) return undefined
    // A chain that holds no choice is offered as Orivon's servers, which the page does not write.
    const chains = [ethereum, gnosis].flatMap((each) => each === undefined ? [] : [each.found])
    const found: Classified = {
      rpcs: '', beacon: '', pending: [],
      skipped: chains.flatMap((each) => each.skipped),
      carried: chains.reduce((count, each) => count + each.carried, 0)
    }
    const offer: HostOffer = {
      offered: {
        files: [],
        values: {
          [SETTINGS_VALUE]: textOf(ethereum ?? { choice: 'orivon', found: { rpcs: '', beacon: '', pending: [], skipped: [], carried: 0 } }, found.skipped),
          ...(gnosis === undefined ? {} : { [GNOSIS_VALUE]: textOf(gnosis, undefined) })
        }
      },
      read: async () => undefined,
      imported: async (said) => {
        if (!said.ok) {
          deps.refuse('page-did-not-import')
          return
        }
        if (!importedAll([], said.files)) {
          deps.refuse('page-files-differ')
          throw new Error('the page holds files that were not offered')
        }
        for (const key of SERVER_KEYS) settings.reset(key)
        deps.say(`[orivon][helios] the earlier server settings were carried into the package's page (${String(found.carried)} servers, ${String(found.skipped.length)} not carried)`)
        if (chains.some((each) => each.pending.length > 0) || found.skipped.length > 0) deps.refuse('carry-partial')
      }
    }
    return offer
  }
}

/** Lends the page of the package at `deps.origin` the earlier settings. Called once, when the standards install. */
export function lendEarlierSettings (deps: CarryDeps): void {
  const principal = integrationPrincipal(deps.origin, HELIOS_DECLARATION_ID)
  if (principal === null) return
  lendHostOffer(principal, earlierSettingsOffer(deps))
}

/** A row of the registry, as far as the switch reads it. */
export interface SwitchRow {
  readonly id: string
  readonly key: string
  readonly origin?: string
  readonly builtIn: boolean
}

export interface SwitchDeps {
  readonly settings: EarlierSettings
  readonly origin: string
  readonly say: (line: string) => void
  /** The registry's rows. */
  readonly rows: () => readonly SwitchRow[]
  /** Turns a row off; false when the registry refused. */
  readonly switchOff: (row: SwitchRow) => boolean
}

/**
 * Carries the earlier switch: the light client was switched off, or Gnosis Chain's was, so the package's rows are. One row answers both chains, so either "off" switches it, and nothing a person did not
 * switch off is left running for them. The earlier settings are not reset and nothing writes them. That the carry happened is recorded apart, once every row of the package is off, which is what makes it happen once (a row the person turns on later is never switched off again);
 * a profile whose packet is not added yet records nothing, and the next start carries it. Before the settings file is read every setting reads as its default (the light client on), so nothing
 * is carried and nothing recorded until it is: a carry that ran earlier would leave the rows on for a person who had them off. What it found is told to the package's section of the report in one closed word
 * (`noteCarry`): `none` when no earlier "off" is known, `pending` when one is and the package has no row yet, `carried`, or `refused` when the registry would not switch a row off.
 */
export function carryEarlierSwitch (deps: SwitchDeps): void {
  noteCarry('none')
  if (!deps.settings.loaded()) return
  if (deps.settings.get('web3.lightClientCarried') === true) {
    noteCarry('carried')
    return
  }
  if (deps.settings.get('web3.lightClient') !== false && deps.settings.get('web3.nodeLightClient') !== false) return
  const rows = deps.rows().filter((row) => row.origin === deps.origin && !row.builtIn)
  if (rows.length === 0) {
    noteCarry('pending')
    return
  }
  if (!rows.every((row) => deps.switchOff(row))) {
    noteCarry('refused')
    return
  }
  deps.settings.set('web3.lightClientCarried', true)
  noteCarry('carried')
  deps.say('[orivon][helios] the earlier switch was carried: the package starts off')
}
