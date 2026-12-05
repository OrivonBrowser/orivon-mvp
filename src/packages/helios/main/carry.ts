// The earlier server settings, lent to the package's page once (`../../../main/integration-host/host-offer.ts` is the door). A profile of an earlier version holds the servers the person chose for
// Ethereum as three settings of the browser, and Helios's on/off switch as a fourth; the package keeps its servers in its own page's storage and its switch is its row. What is offered here is the
// three settings, with each address the package's declaration reaches, and the browser forgets its copy only once the page says it holds them. An address the declaration cannot reach (a server
// on a home network) is not offered: it is named in the offer by its masked form, so the page can say so, and a choice left with no server to ask waits for the person (`pending`) and never falls
// back to Orivon's. The switch is carried as a row that is added off. No Electron: the settings, the log and the report are given. Nothing is sealed: these are server addresses the settings
// file already holds in plain text, and the offer is answered only to the host page's own same-origin fetch, so no browser secret is needed and the offer is never "not ready".
import { importedAll } from '../../../integrations/host-offer-wire.js'
import { lendHostOffer } from '../../../main/integration-host/host-offer-hook.js'
import type { HostOffer, OfferMaker } from '../../../main/integration-host/host-offer.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { displayEndpoint } from '../../../protocols/servers/endpoint-mask.js'
import { SETTINGS_VALUE } from '../integration/carry.js'
import { HELIOS_DECLARATION_ID } from '../integration/declaration.js'
import { isReached, linesOf } from '../integration/server-checks.js'
import type { PendingField } from '../integration/servers.js'

/** The browser's settings an earlier version kept for Helios. They stay in its schema as long as this carry reads them. */
export type EarlierKey = 'web3.ethServers' | 'web3.ethRpcs' | 'web3.ethBeacon' | 'web3.lightClient' | 'web3.lightClientCarried'

export interface EarlierSettings {
  readonly get: (key: EarlierKey) => string | boolean
  /** Puts the setting back to its default: how the browser forgets its copy. */
  readonly reset: (key: EarlierKey) => void
  /** Records that a switch was carried, in the setting kept for that. */
  readonly set: (key: EarlierKey, value: boolean) => void
  /** Whether the settings file has been read: before that every setting reads as its default, so the switch is not carried. */
  readonly loaded: () => boolean
}

export interface CarryDeps {
  readonly settings: EarlierSettings
  /** The origin the package's packet is installed under: the page's principal is made of it. */
  readonly origin: string
  /** One line for the log: counts and states, never an address. */
  readonly say: (line: string) => void
  /** A carry that did not finish cleanly, for the report: a short reason in `why` (lowercase letters, digits and hyphens). */
  readonly refuse: (why: string) => void
}

/** The three servers settings of an earlier version, forgotten together. */
const SERVER_KEYS: readonly EarlierKey[] = ['web3.ethServers', 'web3.ethRpcs', 'web3.ethBeacon']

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

/** The offer for the package's page, made at each of its starts: nothing while the three settings are at their defaults (before the carry, and after it), else the settings. */
export function earlierSettingsOffer (deps: CarryDeps): OfferMaker {
  const { settings } = deps
  return async () => {
    const chosen = settings.get('web3.ethServers')
    const rpcs = settings.get('web3.ethRpcs')
    const beacon = settings.get('web3.ethBeacon')
    if (typeof rpcs !== 'string' || typeof beacon !== 'string' || (chosen !== 'orivon' && chosen !== 'custom')) return undefined
    if (chosen === 'orivon' && rpcs === '' && beacon === '') return undefined
    const found = classify(chosen, rpcs, beacon)
    const offer: HostOffer = {
      offered: { files: [], values: { [SETTINGS_VALUE]: JSON.stringify({ choice: chosen, rpcs: found.rpcs, beacon: found.beacon, pending: found.pending, skipped: found.skipped }) } },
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
        if (found.pending.length > 0 || found.skipped.length > 0) deps.refuse('carry-partial')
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
 * Carries the earlier switch: Helios was switched off, so its rows are. The earlier setting is not reset and nothing else writes it: core's own node row carries the same "off" once, under a flag
 * of its own, and may do it after this carry or before, so it stays as the person had it. That the carry happened is recorded apart, once every row of the package is off, which is what makes it happen once (a row the person turns on later is never switched off again);
 * a profile whose packet is not added yet records nothing, and the next start carries it. Before the settings file is read every setting reads as its default (the light client on), so nothing
 * is carried and nothing recorded until it is: a carry that ran earlier would leave the rows on for a person who had them off.
 */
export function carryEarlierSwitch (deps: SwitchDeps): void {
  if (!deps.settings.loaded() || deps.settings.get('web3.lightClient') !== false || deps.settings.get('web3.lightClientCarried') === true) return
  const rows = deps.rows().filter((row) => row.origin === deps.origin && !row.builtIn)
  if (rows.length === 0 || !rows.every((row) => deps.switchOff(row))) return
  deps.settings.set('web3.lightClientCarried', true)
  deps.say('[orivon][helios] the earlier switch was carried: the package starts off')
}
