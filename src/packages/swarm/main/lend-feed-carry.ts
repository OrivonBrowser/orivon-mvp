// Lends the Swarm node's page the feeds an earlier version made (`./feed-carry.ts` makes the offer): the browser opens the credential file with the system's secret store and seals each record for the page's
// principal with its own `secrets`. A private session moves nothing. It also hears of the Delete of a site and of the removal of an integration, and drops what the earlier file holds for the principals they ended. Tied to Electron through `safeStorage`.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { safeStorage } from 'electron'
import type { Broker } from '../../../broker/broker-contracts.js'
import { noteProblem } from '../../../main/diagnostics/problem-hook.js'
import { noteSecret } from '../../../main/diagnostics/secret-scrub.js'
import { CARRY_AREA, NotReady } from '../../../main/integration-host/carry-offer.js'
import { lendHostOffer } from '../../../main/integration-host/host-offer-hook.js'
import { hostIdOf } from '../../../main/integration-host/host-pool.js'
import { devPasswordStorage } from '../../../main/passwords/dev-password-storage.js'
import { createCredentialVault } from '../../../main/standards/model-providers/credential-vault.js'
import type { CredentialVault } from '../../../main/standards/model-providers/credential-vault.js'
import { lendSiteDeleted } from '../../../main/web3site-data/site-deleted-hook.js'
import { FEED_RECORDS_FILE } from '../integration/declaration.js'
import { feedCarryOffer, forgetEarlierFeeds, FEEDS_NOT_FORGOTTEN_WORDS, FEEDS_NOT_MOVED_WORDS } from './feed-carry.js'
import type { FeedOwners } from './feed-carry.js'

export interface LendFeedCarry extends FeedOwners {
  readonly folder: string
  /** The principal of the node's page. */
  readonly principal: string
  /** The broker, read at each use: it is published after the packages register. */
  readonly broker: () => Pick<Broker, 'secrets'> | undefined
}

/** The earlier file, opened once for the run: the move and a Delete's drop share one copy of what it holds, so neither writes back a record the other removed. */
const earlierFiles = new Map<string, CredentialVault>()
function earlierFile (folder: string, file: string): CredentialVault {
  const path = join(folder, file)
  let vault = earlierFiles.get(path)
  if (vault === undefined) {
    vault = createCredentialVault({ path, storage: devPasswordStorage() ?? safeStorage })
    earlierFiles.set(path, vault)
  }
  return vault
}

export function lendFeedCarry ({ folder, principal, broker, principals, siteIdOf }: LendFeedCarry): void {
  const secrets = (): Broker['secrets'] => {
    const live = broker()
    if (live === undefined) throw new NotReady()
    return live.secrets
  }
  // The ids are handed to the node's own host: a Delete of a site that ends one tells that page, so it drops the feeds it holds under it.
  const host = hostIdOf(principal)
  lendHostOffer(principal, feedCarryOffer({
    folder, principals, siteIdOf: (site) => siteIdOf(site, host),
    vault: (file) => earlierFile(folder, file),
    seal: async (plain) => await secrets().encrypt(principal, plain),
    open: async (sealed) => await secrets().decrypt(principal, sealed),
    notReady: (error) => error instanceof NotReady,
    note: (secret) => { noteSecret(secret) },
    say: (line) => { console.log(line) },
    refuse: (why) => { noteProblem({ area: CARRY_AREA, code: why, summary: FEEDS_NOT_MOVED_WORDS }) }
  }))
}

export interface LendFeedForget {
  readonly folder: string
  /** The principal of the node's page: the browser's door for a Delete or a removal is lent under it. */
  readonly principal: string
  /** What the report counts: the records a Delete or a removal dropped, and the ones that could not drop them all. */
  readonly counted: (what: 'dropped' | 'failed', by: number) => void
}

/**
 * Lends the door a Delete or a removal tells the principals it ended: the records of those the earlier file still holds go, whether the move ran or not (a site deleted before it ran leaves its records there, and the
 * browser no longer knows the principal, so the move would never offer them). A file that is not there is not opened. A failure is counted and noted, and never reaches the Delete or the removal.
 */
export function lendFeedForget ({ folder, principal, counted }: LendFeedForget): void {
  lendSiteDeleted(principal, async (ended) => {
    if (!existsSync(join(folder, FEED_RECORDS_FILE))) return
    try {
      counted('dropped', await forgetEarlierFeeds(earlierFile(folder, FEED_RECORDS_FILE), folder, ended))
    } catch {
      counted('failed', 1)
      noteProblem({ area: CARRY_AREA, code: 'feeds-not-forgotten', summary: FEEDS_NOT_FORGOTTEN_WORDS })
    }
  })
}
