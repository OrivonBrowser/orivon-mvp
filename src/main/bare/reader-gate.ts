// Whether the files of an app on the allow-list are its publisher's own. The list names a key; which bytes that key names is
// the word of the integration that read them, and a person may install one that serves `ipns` addresses with files of its own.
// Such files must never start a program with no question, so a listed app holds its pre-grant only for files a package the
// browser itself carries has read. Electron-free: `bare-lanes.ts` supplies the facts. Fails closed.
import { parsePinRecord } from '../../broker/policy/pin.js'
import type { BareRefusal } from '../../broker/bare-contracts.js'
import { claimedRows, claimedSchemes, idleRows } from '../../integrations/claimed-schemes.js'
import type { RevocationOf } from '../../integrations/claimed-schemes.js'
import type { IsOwn } from '../../integrations/claim-order.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { DialogCaller } from '../consent/request-grant.js'
import { IPNS_SCHEME } from './ipns-key.js'

export interface ReaderFacts {
  /** The integrations the browser holds now, and what turns one off for everybody. */
  readonly entries: () => readonly IntegrationEntry[]
  readonly revocationOf: RevocationOf
  /** Whether a row is of a package the browser itself carries (`ownRowsOf`). */
  readonly isOwn: IsOwn
  /** The handle of the integration that serves the pages of `origin` now; undefined when none does. */
  readonly servingNow: (origin: string) => string | undefined
}

export interface ReaderGateFacts extends ReaderFacts {
  /** The pin of the files kept for `origin`, as it is on disk. */
  readonly readPin: (origin: string) => Promise<unknown>
  /** The handle of the integration that served the document the calling tab shows at `origin`; undefined when it was served from the files kept here. */
  readonly servedLiveBy: (origin: string, caller: DialogCaller | undefined) => string | undefined
}

/** The handle of the integration that serves `origin` now, when it is one the browser itself carries; else undefined. */
export function ownReaderOf (facts: ReaderFacts, origin: string): string | undefined {
  const entries = facts.entries()
  const claim = claimedSchemes(entries, facts.revocationOf).find(({ scheme }) => scheme === IPNS_SCHEME)
  const reader = claim === undefined ? undefined : entries.find((entry) => entry.id === claim.row && entry.key === claim.scheme)
  return reader !== undefined && facts.isOwn(reader) ? facts.servingNow(origin) : undefined
}

/**
 * Whether the row a pin names as its reader is one a package the browser carries declared and reads itself, whether that
 * package is on now or not: what matters is who read the files, which are here already. A row another integration brought,
 * for the browser's own reader to read a server through, is not one: which integration read it then is not on the pin.
 */
function isOwnRow (facts: ReaderFacts, row: string): boolean {
  const entries = facts.entries()
  const kept: RevocationOf = () => undefined
  const found = [...claimedRows(entries, kept), ...idleRows(entries, kept)].find((each) => each.row === row)
  return found !== undefined && found.endpoint === undefined && facts.isOwn(found.reader)
}

/** Why the listed app at `origin` may not run a worker, or undefined when its files and its page are what its key names. */
export async function readerRefusal (facts: ReaderGateFacts, origin: string, caller: DialogCaller | undefined): Promise<Pick<BareRefusal, 'code' | 'message'> | undefined> {
  const pin = parsePinRecord(await facts.readPin(origin))
  if (pin === null) return { code: 'unavailable', message: 'the app\'s files are not kept on this computer yet, and a worker is started from them' }
  if (pin.content?.via !== 'key' || pin.content.reader === undefined || !isOwnRow(facts, pin.content.reader.row)) {
    return { code: 'denied', message: 'the files kept for this app were not read by Orivon\'s own reader of its address, so nothing shows they are its publisher\'s: delete the app and open it again' }
  }
  const live = facts.servedLiveBy(origin, caller)
  if (live !== undefined && live !== ownReaderOf(facts, origin)) {
    return { code: 'denied', message: 'this page was not read by Orivon\'s own reader of its address: load it again' }
  }
  return undefined
}
