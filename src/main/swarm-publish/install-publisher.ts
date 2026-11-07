// Builds the publisher the process runs, over the verifier requests, the check before publishing, the question panel, the Swarm node and the
// secret store, and hands the report the reader of what it did. Tied to Electron through the panel's tab, `safeStorage` and the profile folder.

import { join } from 'node:path'
import { safeStorage } from 'electron'
import { nodeUnreadyWords } from '../../protocols/swarm-node/protocol.js'
import { exposeSwarmPublisherForTests, testClockSkewMs } from '../dev/dev-swarm-publisher.js'
import { setSwarmPublishReader } from '../diagnostics/swarm-publish-hook.js'
import { SESSION_ONLY_STORAGE } from '../keyring/seed-store.js'
import { devPasswordStorage } from '../passwords/dev-password-storage.js'
import type { YesBook } from '../announce/yes-book.js'
import type { PreviewOpener } from '../preview/preview-ports.js'
import { askInTab } from '../publish-scan/ask-in-tab.js'
import { checkBeforePublish } from '../publish-scan/check-before-publish.js'
import { hostScanSource } from '../publish-scan/host-source.js'
import type { ScanVerifier } from '../publish-scan/host-source.js'
import { createCredentialVault } from '../standards/model-providers/credential-vault.js'
import type { VerifierRequests } from '../verifier/verifier-requests.js'
import { notifySwarmStorageChanged, swarmPublishNode } from '../verifier/swarm-node-subsystem.js'
import { createFeedKeys } from './feed-keys.js'
import { createNodeApi } from './node-api.js'
import { setInstalledPublisher } from './installed.js'
import type { InstalledPublisher } from './installed.js'
import type { PublishCall } from './ports.js'
import { createSwarmPublisher } from './publisher.js'
import { SwarmPublishStats } from './stats.js'
import { UploadJobs } from './uploads.js'
import { fail } from '../../broker/errors.js'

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
  const vault = createCredentialVault({ path: join(folder, 'swarm-feed-keys.json'), storage: privateSession ? SESSION_ONLY_STORAGE : devPasswordStorage() ?? safeStorage })
  const feeds = createFeedKeys(vault)
  const { endpoint, fetch: loopbackFetch, uploadFetch } = swarmPublishNode
  const stats = new SwarmPublishStats(log)
  const now = (): number => Date.now() + testClockSkewMs()
  const jobs = new UploadJobs({ now, changed: notifySwarmStorageChanged })
  const publisher = createSwarmPublisher({
    node: createNodeApi({ endpoint, fetch: loopbackFetch, uploadFetch }),
    nodeReady: async () => nodeUnreadyWords(await swarmPublishNode.ensure()),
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
  const built = { publisher, jobs, feeds }
  setInstalledPublisher(built)
  return built
}
