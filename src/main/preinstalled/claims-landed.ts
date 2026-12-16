// The one start that puts the build's own claims of an identity ahead of the ones a person added. A profile from before the person could order the schemes that share an identity keeps
// its install order, so a claim a person added first stands first, taken at its word, though the browser's own are what stays first until the person moves one. That start lands the claims of the packages the build
// lists (`landOwnClaims`) once, and a marker kept beside the registry's files says it ran: a later start leaves the order as the person has it, so a move is never undone. A private window changes nothing.
import { join } from 'node:path'
import { landOwnClaims } from '../../integrations/claim-order.js'
import type { IsOwn } from '../../integrations/claim-order.js'
import type { IntegrationsService } from '../integrations/integrations-service.js'
import { createOwedList } from '../integrations/releases-owed.js'
import type { OwedWords } from '../integrations/releases-owed.js'
import { INTEGRATIONS_DIR } from '../integrations/stored-file.js'
import type { Log } from '../integrations/stored-file.js'

export const CLAIMS_LANDED_FILE = 'claims-landed.json'

const WORDS: OwedWords = { store: 'claims-landed', what: 'Whether the build\'s own claims were landed', file: CLAIMS_LANDED_FILE, maxEntry: 16 }
const LANDED = 'landed'

export interface ClaimsLandedDeps {
  readonly integrations: Pick<IntegrationsService, 'change' | 'privateSession'>
  /** Whether a row is the browser's own: a built-in, or a row of a package the build lists. */
  readonly own: IsOwn
  /** The profile folder; absent, the marker is kept in memory only. */
  readonly userData: string | undefined
  readonly log?: Log
}

/**
 * What the start did: `landed` the claims were placed and the marker written, `kept` an earlier start did it (or the marker file cannot be read, so the order is left as it is), `unchanged` this is a private window or the
 * registry refused the change, which the next start tries again.
 */
export type ClaimsLanding = 'landed' | 'kept' | 'unchanged'

export function landClaimsOnce (deps: ClaimsLandedDeps): ClaimsLanding {
  const log = deps.log ?? ((message: string) => { console.warn(message) })
  if (deps.integrations.privateSession) return 'unchanged'
  const marker = createOwedList(deps.userData === undefined ? undefined : join(deps.userData, INTEGRATIONS_DIR, CLAIMS_LANDED_FILE), WORDS, log)
  // A marker that cannot be read may say it ran: the person's order is not put at risk for it.
  if (marker.unreadable() || marker.list().includes(LANDED)) return 'kept'
  const result = deps.integrations.change((entries) => ({ ok: true, entries: landOwnClaims(entries, deps.own) }))
  if (!result.ok) {
    log(`[preinstalled] the build's own claims were not placed ahead of the others: ${result.reason}`)
    return 'unchanged'
  }
  if (!marker.add(LANDED)) log('[preinstalled] that the build\'s own claims were placed could not be written down, so the next start places them again')
  return 'landed'
}
