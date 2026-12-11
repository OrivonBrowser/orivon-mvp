// Lends the Swarm node's page the feeds an earlier version made (`./feed-carry.ts` makes the offer): the browser opens the credential file with the system's secret store and seals each record for the page's
// principal with its own `secrets`. A private session moves nothing. Tied to Electron through `safeStorage`.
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
import { feedCarryOffer, FEEDS_NOT_MOVED_WORDS } from './feed-carry.js'
import type { FeedOwners } from './feed-carry.js'

export interface LendFeedCarry extends FeedOwners {
  readonly folder: string
  /** The principal of the node's page. */
  readonly principal: string
  /** The broker, read at each use: it is published after the packages register. */
  readonly broker: () => Pick<Broker, 'secrets'> | undefined
}

export function lendFeedCarry ({ folder, principal, broker, principals, siteIdsOf }: LendFeedCarry): void {
  const secrets = (): Broker['secrets'] => {
    const live = broker()
    if (live === undefined) throw new NotReady()
    return live.secrets
  }
  // The ids are handed to the node's own host: a Delete of a site that ends one tells that page, so it drops the feeds it holds under it, in whichever profile the site was used.
  const host = hostIdOf(principal)
  lendHostOffer(principal, feedCarryOffer({
    folder, principals, siteIdsOf: (sites) => siteIdsOf(sites, host),
    vault: (file) => createCredentialVault({ path: join(folder, file), storage: devPasswordStorage() ?? safeStorage }),
    seal: async (plain) => await secrets().encrypt(principal, plain),
    open: async (sealed) => await secrets().decrypt(principal, sealed),
    notReady: (error) => error instanceof NotReady,
    note: (secret) => { noteSecret(secret) },
    say: (line) => { console.log(line) },
    refuse: (why) => { noteProblem({ area: CARRY_AREA, code: why, summary: FEEDS_NOT_MOVED_WORDS }) }
  }))
}
