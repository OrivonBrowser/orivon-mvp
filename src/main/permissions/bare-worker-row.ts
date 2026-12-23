// The `bare.worker` row of the site's permissions, in the key popup and the Web3sites list of Settings. The kind is not one the
// ordinary rows can carry: no prompt or switch ever grants it (`../consent/bare-worker-consent.ts` decides it by the
// origin), so the row builders leave it out and this adds it:
//   - an origin whose key is on the allow-list shows it granted, with a note saying where the grant comes from, and a switch
//     that turns it off (kept in `../consent/bare-worker-off.ts`) and on again;
//   - a loopback page that said yes this session shows it from its ledger grant, which the ordinary switch revokes;
//   - any other origin shows nothing.
// Pure: no broker, no I/O.

import type { Grant, Manifest } from '../../contracts/index.js'
import { BARE_WORKER, BARE_WORKER_LISTED_NOTE, BARE_WORKER_LOST_NOTE, BARE_WORKER_OFF_NOTE, BARE_WORKER_PRIVATE_NOTE } from '../consent/bare-worker-words.js'
import type { BareWorkerListedState } from '../consent/bare-worker-consent.js'
import { summaryAtLevel } from '../consent/grant-level.js'
import { describeCapabilityGrant } from '../consent/grant-prompt-render.js'
import type { ScoreLevel } from '../../trust/website-level.js'
import type { SiteCapabilityRow, SiteInfo } from './site-info.js'

const OFF_NOTES = { person: BARE_WORKER_OFF_NOTE, lost: BARE_WORKER_LOST_NOTE, private: BARE_WORKER_PRIVATE_NOTE } as const
const noteOf = (listed: BareWorkerListedState): string => listed.on ? BARE_WORKER_LISTED_NOTE : OFF_NOTES[listed.off ?? 'person']

/** What the switches of the permissions ask of the consent; `BareWorkerConsent` satisfies it. */
export interface BareWorkerSwitches {
  /** The pre-grant row's state: undefined unless the origin's key is on the allow-list now. */
  listedState (origin: string): BareWorkerListedState | undefined
  /** Stores the off and tells the listeners; false when the origin holds no pre-grant. */
  turnOff (origin: string): boolean
  /** Clears the stored off; false unless the origin's key is on the allow-list now. */
  turnOn (origin: string): boolean
}

/** Where the permissions find the consent: a getter, since the consent is built after the windows that show the rows. */
export type BareWorkerSwitchesFor = () => BareWorkerSwitches | undefined

/**
 * `rows` with the `bare.worker` row `origin` shows, when its manifest declares the worker. `grants` are what the ledger holds,
 * so a loopback page's session grant shows as held. `level` (ADR-0037) never softens it: the row keeps its warning at Level 4.
 */
export function withBareWorkerRow (
  rows: readonly SiteCapabilityRow[],
  origin: string,
  manifest: Manifest,
  grants: readonly Grant[],
  switches: BareWorkerSwitches | undefined,
  level?: ScoreLevel
): readonly SiteCapabilityRow[] {
  if (manifest.capabilities.bare?.worker === undefined) return rows
  const listed = switches?.listedState(origin)
  const sessionGrant = grants.some((grant) => grant.capability === BARE_WORKER)
  if (listed === undefined && !sessionGrant) return rows.filter((row) => row.capability !== BARE_WORKER)
  const { warning, message } = summaryAtLevel(describeCapabilityGrant(BARE_WORKER, []), level)
  const row: SiteCapabilityRow = listed === undefined
    ? { capability: BARE_WORKER, on: true, canTurnOn: true, warning, message, patterns: [] }
    : { capability: BARE_WORKER, on: listed.on, canTurnOn: true, warning, message, patterns: [], note: noteOf(listed) }
  return [...rows.filter((existing) => existing.capability !== BARE_WORKER), row]
}

/** `info` with the `bare.worker` row among its rows (`withBareWorkerRow`): a site that shows nothing but that row has been asked too. */
export function withBareWorkerIn (info: SiteInfo, origin: string, manifest: Manifest, grants: readonly Grant[], switches: BareWorkerSwitches | undefined, level?: ScoreLevel): SiteInfo {
  const capabilityRows = withBareWorkerRow(info.capabilityRows, origin, manifest, grants, switches, level)
  return { ...info, capabilityRows, asked: info.asked || capabilityRows.length > 0 }
}
