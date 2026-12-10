// What the providers of the integrations that run in a host of their own are wired from, for the part of the browser that asks for them first: the standards' start, or the install of the packages a
// build carries, which tests each node in a host before the rest of the start has wired the standards (`hostedProvidersOf`). Both build it here, so the providers are the same whichever ask comes first.
// Durable: no Electron.
import { join } from 'node:path'
import { hostedPartitionOf, hostedSiteIdOf } from './hosted-partition.js'
import type { PartitionStamp, SiteIdHand } from './hosted-partition.js'
import type { EndedIds } from '../integration-host/forget-ids.js'
import type { HostedWiring } from './hosted-providers.js'

/** The file in the profile that holds which spaces the hosted integrations were handed, so a Delete or a clear later in another run still reaches them (`../integration-host/forget-ledger.ts`). */
export const HANDED_SPACES_FILE = 'handed-spaces.json'

export interface HostedWiringDeps {
  /** Names the space a call is kept in (the verifier's `verifierCodePartition`). */
  readonly stamp: PartitionStamp
  /** Names and records the id of a site for the host a call is handed to (the verifier's `verifierSiteId`); none: no call is handed one. */
  readonly siteId?: SiteIdHand
  /** The ids a Delete ended, told by the sender of every retirement beside the stamps; none: none is told. */
  readonly siteIds?: EndedIds
  /** The profile's folder; none, or a private session, keeps nothing between runs. */
  readonly profileFolder: string | undefined
  readonly privateSession: boolean
  /** Replaces the salt every stamp is made with, for a start that finds a clear a quit cut short. */
  readonly replaceSalt: (() => void) | undefined
}

export function hostedWiringOf ({ stamp, siteId, siteIds, profileFolder, privateSession, replaceSalt }: HostedWiringDeps): HostedWiring {
  return {
    partitionOf: hostedPartitionOf(stamp, (line) => { console.warn(line) }),
    ...(siteId === undefined ? {} : { siteIdFor: hostedSiteIdOf(siteId, (line) => { console.warn(line) }) }),
    ...(siteIds === undefined ? {} : { siteIds }),
    ...(profileFolder === undefined || privateSession ? {} : { spacesFile: join(profileFolder, HANDED_SPACES_FILE) }),
    ...(replaceSalt === undefined ? {} : { replaceSalt })
  }
}
