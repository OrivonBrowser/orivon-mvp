// Builds the publisher the process runs for the older codes' feeds, over the question panel, the Swarm node and the secret store, and hands the report the reader of what it
// did. Tied to Electron through the panel's tab, `safeStorage` and the profile folder.

import { join } from 'node:path'
import { safeStorage } from 'electron'
import { nodeUnreadyWords } from '../../../../protocols/swarm-node/protocol.js'
import { exposeSwarmPublisherForTests, testClockSkewMs } from '../../../../main/dev/dev-swarm-publisher.js'
import { setSwarmPublishReader } from '../../../../main/diagnostics/swarm-publish-hook.js'
import { SESSION_ONLY_STORAGE } from '../../../../main/keyring/seed-store.js'
import { devPasswordStorage } from '../../../../main/passwords/dev-password-storage.js'
import { askInTab } from '../../../../main/publish-scan/ask-in-tab.js'
import { createCredentialVault } from '../../../../main/standards/model-providers/credential-vault.js'
import { swarmPublishNode } from '../../../../main/verifier/swarm-node-subsystem.js'
import { createFeedKeys } from '../../publisher/feed-keys.js'
import { createNodeApi } from '../../publisher/node-api.js'
import { sharedOwnNodeRelay } from '../own-node-relay.js'
import { setInstalledPublisher } from './installed.js'
import type { InstalledPublisher } from './installed.js'
import { createSwarmPublisher } from '../../publisher/publisher.js'
import { useErrorMakers } from '../../publisher/words.js'
import { fail } from '../../../../broker/errors.js'
import { createNotifier } from './notifier.js'
import { SwarmPublishStats } from '../../publisher/stats.js'

export interface PublisherInputs {
  /** The folder of the profile, where the feed keys are sealed. */
  readonly folder: string
  /** A private session seals no key: a feed's key lives for the run, like the rest of the session. */
  readonly privateSession: boolean
  readonly log?: (line: string) => void
}

/** Builds the process's publisher, in place of any built before. */
export function installSwarmPublisher ({ folder, privateSession, log = (line) => { console.log(line) } }: PublisherInputs): InstalledPublisher {
  useErrorMakers({ refusal: (reason) => fail('invalid', reason), unavailable: (words) => fail('unavailable', words) })
  const sealing = privateSession ? SESSION_ONLY_STORAGE : devPasswordStorage() ?? safeStorage
  const vault = createCredentialVault({ path: join(folder, 'swarm-feed-keys.json'), storage: sealing })
  const feeds = createFeedKeys(vault)
  const { endpoint, fetch: loopbackFetch, uploadFetch } = swarmPublishNode
  const stats = new SwarmPublishStats(log, () => sharedOwnNodeRelay().chosen(), () => sharedOwnNodeRelay().counts())
  const now = (): number => Date.now() + testClockSkewMs()
  const publisher = createSwarmPublisher({
    node: createNodeApi({ endpoint, fetch: loopbackFetch, uploadFetch }),
    nodeReady: async () => nodeUnreadyWords(await swarmPublishNode.ensure()),
    // A person who chose a node of their own is not sent to the browser's: the older codes' feeds, which still run here, answer that no node is named, and the node's page keeps theirs. Until that page has reported, the choice is the one remembered from the last run.
    chosen: () => sharedOwnNodeRelay().chosen(),
    notify: createNotifier({ ask: askInTab, now, stats }),
    feeds, stats,
    now
  })
  setSwarmPublishReader(() => stats.reading())
  exposeSwarmPublisherForTests({ stats, feeds })
  const built = { publisher, feeds }
  setInstalledPublisher(built)
  return built
}
