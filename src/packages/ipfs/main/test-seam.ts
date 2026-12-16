// Test builds only: the stand-in a suite names for the IPFS node (`ORIVON_TEST_IPFS_NODE`), a server that answers as the node does with nothing installed. A test build reads IPFS from it as from the
// real node, always ready, with no process started; one that names none serves IPFS from the endpoints its fixtures give. Read only in a build that has the test seam's fixtures
// (`../../../main/verifier/test-seam.ts`) and is compiled with the same flag, so an ordinary build carries none of it. The wait before a block the node could not give is asked for again, and how long
// the node's reach takes to count, are the pages' own: the test launch lends them to the package's pages (`../integration/test-seam.ts`). Tied to Electron through nothing: plain TypeScript.

import { ethTestSeam } from '../../../main/verifier/test-seam.js'

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

/** A server a suite stands in for the IPFS node: where it answers, and how long a suite asked the node's reach to take to count. */
export interface IpfsNodeStandIn {
  readonly endpoint: string
  readonly settleMs?: number
}

/** What `env` names as the stand-in: `ORIVON_TEST_IPFS_NODE` is its endpoint, and `ORIVON_TEST_IPFS_SETTLE_MS` a whole number of milliseconds that is left out when it is not one. Undefined when no endpoint is named. */
export function parseIpfsNodeStandIn (env: Readonly<Record<string, string | undefined>>): IpfsNodeStandIn | undefined {
  const endpoint = env['ORIVON_TEST_IPFS_NODE']?.trim()
  if (endpoint === undefined || endpoint === '') return undefined
  const settle = Number(env['ORIVON_TEST_IPFS_SETTLE_MS'])
  return { endpoint, ...(Number.isFinite(settle) && settle >= 0 && env['ORIVON_TEST_IPFS_SETTLE_MS'] !== undefined && { settleMs: settle }) }
}

/** The stand-in this run names for the node, only in a test build that has the seam's fixtures; undefined in an ordinary build. */
export function ipfsNodeStandIn (): IpfsNodeStandIn | undefined {
  if (!SEAM_ENABLED || ethTestSeam() === undefined) return undefined
  return parseIpfsNodeStandIn(process.env)
}
