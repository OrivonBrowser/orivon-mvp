// Builds the publisher the process runs, over the verifier requests, the check before publishing, the question panel, the Swarm node and the
// secret store, and hands the report the reader of what it did. Tied to Electron through the panel's tab, `safeStorage` and the profile folder.

import { join } from 'node:path'
import { net, safeStorage, session } from 'electron'
import { electronResolveHost } from '../../loader/electron/resolve.js'
import { nodeUnreadyWords } from '../../protocols/swarm-node/protocol.js'
import { MAX_UPLOAD_SECONDS } from '../../protocols/swarm-node/upload-clock.js'
import { createLocalRpcFetch } from '../../protocols/verifier-host/local-rpc-fetch.js'
import { exposeSwarmPublisherForTests, testClockSkewMs } from '../dev/dev-swarm-publisher.js'
import { fixtureAddress, fixtureConnects } from '../dev/dev-web-fetch.js'
import { setSwarmPublishReader } from '../diagnostics/swarm-publish-hook.js'
import { SESSION_ONLY_STORAGE } from '../keyring/seed-store.js'
import { devPasswordStorage } from '../passwords/dev-password-storage.js'
import { ownFetch, ownRouteFor } from '../route/own-requests.js'
import { setOwnNodePlace } from '../sessions/own-node-place.js'
import { webRequestOwnerFor } from '../sessions/web-request-owner.js'
import type { YesBook } from '../announce/yes-book.js'
import type { PreviewOpener } from '../preview/preview-ports.js'
import { askInTab } from '../publish-scan/ask-in-tab.js'
import { checkBeforePublish } from '../publish-scan/check-before-publish.js'
import { hostScanSource } from '../publish-scan/host-source.js'
import type { ScanVerifier } from '../publish-scan/host-source.js'
import { createCredentialVault } from '../standards/model-providers/credential-vault.js'
import { createConnectLedger } from '../standards/web-fetch/connection-watch.js'
import { roadOf } from '../standards/web-fetch/proxy-road.js'
import type { ReadRoad } from '../standards/web-fetch/proxy-road.js'
import type { VerifierRequests } from '../verifier/verifier-requests.js'
import { notifySwarmStorageChanged, swarmPublishNode } from '../verifier/swarm-node-subsystem.js'
import { createFeedKeys } from './feed-keys.js'
import { createNodeApi } from './node-api.js'
import { createOwnNode } from './own-node/service.js'
import type { Roads } from './own-node/node-fetch.js'
import { createOwnNodeStore } from './own-node/store.js'
import { setInstalledPublisher } from './installed.js'
import type { InstalledPublisher } from './installed.js'
import type { PublishCall } from './ports.js'
import { createSwarmPublisher } from './publisher.js'
import { SwarmPublishStats } from './stats.js'
import { UploadJobs } from './uploads.js'
import { fail } from '../../broker/errors.js'

/** The longest a node may stay silent when it answers an ordinary request, and when it answers an upload (once every chunk is taken). */
const REQUEST_IDLE_MS = 330_000
const UPLOAD_IDLE_MS = (MAX_UPLOAD_SECONDS + 60) * 1000
const WEB_URLS = { urls: ['https://*/*'] }

export interface PublisherInputs {
  readonly verifier: ScanVerifier & Pick<VerifierRequests, 'verifierIpfsPins'>
  /** The yes answers of the announcer: one book, so a Delete of a site that retires its partitions retires every yes it gave. */
  readonly yes: YesBook
  /** Opens the sealed preview a sheet's link names; without it the sheet has no link. */
  readonly previews?: PreviewOpener | undefined
  /** How many times a partition of a caller has been retired, as a Delete of the site does. */
  readonly retirementsOf?: (caller: string) => number
  /** The folder of the profile, where the feed keys are sealed. */
  readonly folder: string
  /** A private session seals no key: a feed's key lives for the run, like the rest of the session. */
  readonly privateSession: boolean
  readonly log?: (line: string) => void
}

/** Whether `cid` is a root `call.caller` keeps. A host that cannot say is `unavailable`, never "not kept". */
async function keeps (verifier: PublisherInputs['verifier'], call: PublishCall, cid: string): Promise<boolean> {
  const reply = await verifier.verifierIpfsPins(call.caller, call.ms, call.origin, call.signal, call.sender)
  if (reply.ok) return reply.pins.some((pin) => pin.cid === cid)
  if (reply.failure === 'refused' || reply.failure === 'not-found') return false
  throw fail('unavailable', 'no provider can answer this call now')
}

/** Builds the process's publisher, in place of any built before. The check before publishing must be installed first. */
export function installSwarmPublisher ({ verifier, yes, previews, retirementsOf, folder, privateSession, log = (line) => { console.log(line) } }: PublisherInputs): InstalledPublisher {
  const sealing = privateSession ? SESSION_ONLY_STORAGE : devPasswordStorage() ?? safeStorage
  const vault = createCredentialVault({ path: join(folder, 'swarm-feed-keys.json'), storage: sealing })
  const feeds = createFeedKeys(vault)
  const { endpoint, fetch: loopbackFetch, uploadFetch } = swarmPublishNode
  const ownStore = createOwnNodeStore(privateSession ? undefined : join(folder, 'swarm-own-node.json'))
  const stats = new SwarmPublishStats(log, () => ownStore.read().chosen)
  // A node of the person's on this computer or a home network is asked at its address and nowhere else, never through a tunnel; any other goes by the person's route.
  const hosted = ownFetch(async (url, init) => await net.fetch(url, init))
  // The address each answer by a name came from is read from the session's report of it, and only while such a request is in flight, since the listener sees every request of every page.
  const connections = createConnectLedger({
    attach: () => {
      const owner = webRequestOwnerFor(session.defaultSession)
      const taken = [
        owner.onResponseStarted(WEB_URLS, (url) => connections.watching(url), (details) => { connections.reached(details.url, (details as { ip?: string }).ip) }),
        owner.onBeforeRedirect(WEB_URLS, (url) => connections.watching(url), (details) => { connections.reached(details.url, details.ip) })
      ]
      return () => { for (const handle of taken) handle.remove() }
    },
    standsFor: (url) => fixtureConnects(url)
  })
  /** Through a tunnel the far end resolves the name and the front is what connected; otherwise a proxy for the address, if the session has one, is told apart (`proxy-road.ts`). */
  const roadOfRequest = async (url: string): Promise<ReadRoad> => {
    if (ownRouteFor() === 'tunnel') return 'unjudged'
    let answer: string | undefined
    try {
      answer = await session.defaultSession.resolveProxy(url)
    } catch {
      answer = undefined
    }
    return await roadOf(answer, electronResolveHost)
  }
  const roadsFor = (idleTimeoutMs: number): Roads => ({
    local: createLocalRpcFetch({ idleTimeoutMs }),
    route: hosted,
    fence: () => ({ resolveHost: async (name) => fixtureAddress(name) ?? await electronResolveHost(name), farEnd: ownRouteFor() === 'tunnel' }),
    connections: { ledger: connections, road: roadOfRequest }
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
  const publisher = createSwarmPublisher({
    node: createNodeApi({ endpoint, fetch: loopbackFetch, uploadFetch }),
    nodeReady: async () => nodeUnreadyWords(await swarmPublishNode.ensure()),
    chosen: () => ownNode.chosen(),
    own: () => ownNode.handle(),
    keeps: async (call, cid) => await keeps(verifier, call, cid),
    sourceOf: (call, cid) => hostScanSource(verifier, call.caller, cid, { origin: call.origin, sender: call.sender }),
    check: checkBeforePublish,
    ask: askInTab,
    previews,
    feeds, jobs, yes, stats,
    ...(retirementsOf !== undefined && { retirementsOf }),
    now
  })
  setSwarmPublishReader(() => stats.reading())
  exposeSwarmPublisherForTests({ stats, jobs, feeds })
  const built = { publisher, jobs, feeds, ownNode }
  setInstalledPublisher(built)
  return built
}
