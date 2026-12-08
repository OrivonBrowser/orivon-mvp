// Puts the person's pinning service into this process: the sealed connection in the profile's credential file, the three acts over it and the setup the
// package page asks. Every request goes the way the browser sends its own: a hosted service through the person's route and only to a public address
// (`../route/hosted-road.ts`), one on this computer or a home network straight to its address, each held to the origin it was saved with. Tied to Electron
// through `safeStorage`, and through the hosted road.

import { join } from 'node:path'
import { safeStorage } from 'electron'
import { setPinningReader } from '../../../../main/diagnostics/pinning-hook.js'
import { devPasswordStorage } from '../../../../main/passwords/dev-password-storage.js'
import { SESSION_ONLY_STORAGE } from '../../../../main/keyring/seed-store.js'
import { installHostedRoads } from '../../../../main/route/install-hosted-roads.js'
import { createCredentialVault } from '../../../../main/standards/model-providers/credential-vault.js'
import { guardedFetch } from '../../../../main/standards/model-providers/guarded-fetch.js'
import { createLocalRpcFetch } from '../../../../protocols/verifier-host/local-rpc-fetch.js'
import type { Fetch } from './pin-wire.js'
import { createPinningConnection } from './pinning-connection.js'
import type { PinningService } from '../../../../main/announce/pin-port.js'
import { createPinningService } from './pinning-service.js'
import { createPinningSetup } from './pinning-setup.js'
import type { PinningSetup } from './pinning-setup.js'
import { PinningStats } from './pinning-stats.js'

/** The longest a server of this computer may stay silent while it fetches a folder for a pin. */
const LOCAL_IDLE_MS = 60_000

export interface PinningInputs {
  /** The profile's folder, where the sealed connection is kept; without it, and in a private session, the connection lasts for the run. */
  readonly folder: string | undefined
  readonly isPrivate: boolean
  /** The browser's earlier setting of opening a port on the router, lent once to the node's page; on when absent. */
  readonly earlierOpenPort?: () => boolean
  readonly log?: (line: string) => void
}

export interface InstalledPinning {
  readonly service: PinningService
  readonly setup: PinningSetup
  readonly stats: PinningStats
}

export function installPinning ({ folder, isPrivate, log = (line) => { console.log(line) } }: PinningInputs): InstalledPinning {
  const hosted = installHostedRoads()('pinning')
  const local = createLocalRpcFetch({ idleTimeoutMs: LOCAL_IDLE_MS, deletes: true })
  const sessionOnly = isPrivate || folder === undefined
  const vault = createCredentialVault({ path: join(folder ?? '', 'pinning-credentials.json'), storage: sessionOnly ? SESSION_ONLY_STORAGE : devPasswordStorage() ?? safeStorage })
  const connection = createPinningConnection({ vault })
  let pinningSet = false
  const stats = new PinningStats(log, () => pinningSet)
  const fetchFor = (url: string, isLocal: boolean): Fetch => guardedFetch(isLocal ? local : hosted, url).fetch
  const service = createPinningService({ connection, fetchFor, stats, now: Date.now })
  const setup = createPinningSetup({ connection, fetchFor, stats })
  // The report's reading is synchronous and the keyring is asked once; until it has answered, no service is set.
  const refresh = (): void => { void connection.view().then((view) => { pinningSet = view.set }, () => undefined) }
  refresh()
  setPinningReader(() => stats.reading())
  return {
    service,
    stats,
    setup: {
      ...setup,
      connect: async (input, signal) => { const answer = await setup.connect(input, signal); refresh(); return answer },
      forget: async () => { const answer = await setup.forget(); refresh(); return answer }
    }
  }
}
