// Builds the publisher the process runs, over the verifier requests, the check before publishing, the question panel, the Swarm node and the
// secret store, and hands the report the reader of what it did. Tied to Electron through the panel's tab, `safeStorage` and the profile folder.

import { join } from 'node:path'
import { net, safeStorage } from 'electron'
import { nodeUnreadyWords } from '../../../../protocols/swarm-node/protocol.js'
import { MAX_UPLOAD_SECONDS } from '../../../../protocols/swarm-node/upload-clock.js'
import { createLocalRpcFetch } from '../../../../protocols/verifier-host/local-rpc-fetch.js'
import { exposeSwarmPublisherForTests, testClockSkewMs } from '../../../../main/dev/dev-swarm-publisher.js'
import { setSwarmPublishReader } from '../../../../main/diagnostics/swarm-publish-hook.js'
import { SESSION_ONLY_STORAGE } from '../../../../main/keyring/seed-store.js'
import { devPasswordStorage } from '../../../../main/passwords/dev-password-storage.js'
import { watchDefaultSession } from '../../../../main/route/install-hosted-roads.js'
import { ownFetch } from '../../../../main/route/own-requests.js'
import { setOwnNodePlace } from '../../../../main/sessions/own-node-place.js'
import type { YesBook } from '../../../../main/announce/yes-book.js'
import type { PreviewOpener } from '../../../../main/preview/preview-ports.js'
import { askInTab } from '../../../../main/publish-scan/ask-in-tab.js'
import { checkBeforePublish } from '../../../../main/publish-scan/check-before-publish.js'
import { hostScanSource } from '../../../../main/publish-scan/host-source.js'
import type { ScanVerifier } from '../../../../main/publish-scan/host-source.js'
import { createCredentialVault } from '../../../../main/standards/model-providers/credential-vault.js'
import { notifySwarmStorageChanged, swarmPublishNode } from '../../../../main/verifier/swarm-node-subsystem.js'
import { createFeedKeys } from '../../publisher/feed-keys.js'
import { createNodeApi } from '../../publisher/node-api.js'
import { createOwnNode } from './own-node/service.js'
import type { Roads } from './own-node/node-fetch.js'
import { createOwnNodeStore } from './own-node/store.js'
import { setInstalledPublisher } from './installed.js'
import type { InstalledPublisher } from './installed.js'
import type { PublisherDeps } from '../../publisher/ports.js'
import { createSwarmPublisher } from '../../publisher/publisher.js'
import { useErrorMakers } from '../../publisher/words.js'
import { fail } from '../../../../broker/errors.js'
import { createConfirm } from './confirm.js'
import type { ConfirmDeps } from './confirm.js'
import { createNotifier } from './notifier.js'
import { SwarmPublishStats } from '../../publisher/stats.js'
import { UploadJobs } from '../../publisher/uploads.js'

/** The longest a node may stay silent when it answers an ordinary request, and when it answers an upload (once every chunk is taken). */
const REQUEST_IDLE_MS = 330_000
const UPLOAD_IDLE_MS = (MAX_UPLOAD_SECONDS + 60) * 1000

export interface PublisherInputs {
  readonly verifier: ScanVerifier
  /** Whether a caller keeps a folder, asked of the store the folder was kept in. A store that cannot say rejects `unavailable`, never "not kept". */
  readonly keeps: PublisherDeps['keeps']
  /** The yes answers of the announcer: one book, so a Delete of a site that retires its partitions retires every yes it gave. */
  readonly yes: YesBook
  /** Opens the sealed preview a sheet's link names; without it the sheet has no link. */
  readonly previews?: PreviewOpener | undefined
  /** How many times a partition of a caller has been retired, as a Delete of the site does. */
  readonly retirementsOf?: (caller: string) => number
  /** Whether the person's mode answers one of the two sheets for a caller with its yes; none does when absent. */
  readonly answeredByMode?: ConfirmDeps['answeredByMode']
  /** The folder of the profile, where the feed keys are sealed. */
  readonly folder: string
  /** A private session seals no key: a feed's key lives for the run, like the rest of the session. */
  readonly privateSession: boolean
  readonly log?: (line: string) => void
}

/** Builds the process's publisher, in place of any built before. The check before publishing must be installed first. */
export function installSwarmPublisher ({ verifier, keeps, yes, previews, retirementsOf, answeredByMode, folder, privateSession, log = (line) => { console.log(line) } }: PublisherInputs): InstalledPublisher {
  useErrorMakers({ refusal: (reason) => fail('invalid', reason), unavailable: (words) => fail('unavailable', words), denied: (words) => fail('denied', words) })
  const sealing = privateSession ? SESSION_ONLY_STORAGE : devPasswordStorage() ?? safeStorage
  const vault = createCredentialVault({ path: join(folder, 'swarm-feed-keys.json'), storage: sealing })
  const feeds = createFeedKeys(vault)
  const { endpoint, fetch: loopbackFetch, uploadFetch } = swarmPublishNode
  const ownStore = createOwnNodeStore(privateSession ? undefined : join(folder, 'swarm-own-node.json'))
  const stats = new SwarmPublishStats(log, () => ownStore.read().chosen)
  // A node of the person's on this computer or a home network is asked at its address and nowhere else, never through a tunnel; any other goes by the person's route.
  const hosted = ownFetch(async (url, init) => await net.fetch(url, init))
  // The address each answer by a name came from is read from the session's report of it, and only while such a request is in flight.
  const watch = watchDefaultSession()
  const roadsFor = (idleTimeoutMs: number): Roads => ({
    local: createLocalRpcFetch({ idleTimeoutMs }),
    route: hosted,
    fence: watch.fence,
    connections: { ledger: watch.ledger, road: watch.road }
  })
  const ownNode = createOwnNode({
    store: ownStore,
    vault: createCredentialVault({ path: join(folder, 'swarm-own-node-token.json'), storage: sealing }),
    roads: roadsFor(REQUEST_IDLE_MS),
    uploadRoads: roadsFor(UPLOAD_IDLE_MS),
    stats,
    placed: setOwnNodePlace
  })
  const now = (): number => Date.now() + testClockSkewMs()
  const jobs = new UploadJobs({ now, changed: notifySwarmStorageChanged })
  const confirm = createConfirm({ check: checkBeforePublish, ask: askInTab, previews, yes, stats, ...(retirementsOf !== undefined && { retirementsOf }), ...(answeredByMode !== undefined && { answeredByMode }) })
  const publisher = createSwarmPublisher({
    node: createNodeApi({ endpoint, fetch: loopbackFetch, uploadFetch }),
    nodeReady: async () => nodeUnreadyWords(await swarmPublishNode.ensure()),
    chosen: () => ownNode.chosen(),
    own: () => ownNode.handle(),
    keeps,
    readKeptFolder: async (address, call) => ({ ok: true, source: hostScanSource(verifier, call.caller, address, { origin: call.origin, sender: call.sender }) }),
    ...confirm,
    notify: createNotifier({ ask: askInTab, now, stats }),
    feeds, jobs, stats,
    now
  })
  setSwarmPublishReader(() => stats.reading())
  exposeSwarmPublisherForTests({ stats, jobs, feeds })
  const built = { publisher, jobs, feeds, ownNode }
  setInstalledPublisher(built)
  return built
}
