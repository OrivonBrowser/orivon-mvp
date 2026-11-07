// What a Web3site's panel says of the folders it published from this computer: each by its short content id, whether it is announced, and what the
// person's pinning service holds of it. Durable: the list of what the site published and the service come in, so a test hands it fakes. A site that
// published nothing, or whose folders cannot be listed without starting the node, has no such block.

import type { PinReading } from '../pinning/pinning-service.js'
import { shortCid } from '../preview/preview-rules.js'
import type { PublishedFolder, PublishedStatus } from './web3site-data-domain.js'

/** The most folders a panel lists; the rest are not read. */
export const MAX_PANEL_FOLDERS = 32

export interface PublishedSource {
  /** The folders `origin` published and whether each is announced; undefined when they cannot be listed now. Never starts the node. */
  readonly folders: (origin: string) => Promise<ReadonlyArray<{ readonly cid: string, readonly announced: 'no' | 'pending' | 'yes' }> | undefined>
  /** The host of the pinning service, or undefined when none is set. */
  readonly service: () => Promise<string | undefined>
  readonly states: (cids: readonly string[]) => Promise<ReadonlyMap<string, PinReading>>
}

export async function publishedStatus (origin: string, source: PublishedSource): Promise<PublishedStatus | undefined> {
  try {
    const listed = (await source.folders(origin))?.slice(0, MAX_PANEL_FOLDERS)
    if (listed === undefined || listed.length === 0) return undefined
    const service = await source.service()
    const states = service === undefined ? new Map<string, PinReading>() : await source.states(listed.map((folder) => folder.cid))
    const folders = listed.map((folder): PublishedFolder => {
      const reading = states.get(folder.cid)
      return { folder: shortCid(folder.cid), announced: folder.announced, pin: reading?.state ?? 'none', ...(reading?.reason !== undefined && { reason: reading.reason }) }
    })
    return { ...(service !== undefined && { service }), folders }
  } catch {
    return undefined
  }
}
