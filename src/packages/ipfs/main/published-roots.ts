// The addresses published for a site, asked of the IPFS codes' `keys` and `published` the way the site itself would ask them: the router takes the call as the caller's own, so the answer lists the names and folders of the space the node
// keeps for that site and no one else's, from whichever provider answers the publish group in the person's order. Only a root the node announces (`yes`, or `pending` while its first announce ends) is one; a folder kept and not
// announced is not. Plain TypeScript, no Electron.
import { writeContenthash } from '../../../standards/record-writing.js'
import type { UseRouter } from '../../../broker/use-contracts.js'

const CODE = 'IPFS_0_2'
const LIST = 'published'
/** The most roots one answer is read for, as the code's shape allows. */
const MOST_ROOTS = 256

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

/** Whom the addresses are listed for and how long the listing has: the site whose call the wallet's sheet serves, the origin whose route the reads follow and the tab whose tunnel they follow. */
export interface AddressAsk {
  readonly caller: string
  readonly origin?: string | undefined
  readonly sender?: number | undefined
  readonly ms: number
  readonly signal: AbortSignal
}

/**
 * The addresses published for a site, as the site would list them itself and spelled as a contenthash spells them (which is how a name call's new value is read; one that is no contenthash is left out): the IPNS name of each key it made (`keys`, which the code `IPFS_0_3` answers) and the folder each root it announces is (`published`). A listing that cannot be had
 * for one of the two says none for it, which a sheet that compares a new value with them reads as the careful side: not published here.
 */
export function publishedAddressesThrough (router: Pick<UseRouter, 'call'>, now: () => number = Date.now): (ask: AddressAsk) => Promise<readonly string[]> {
  const listed = async (ask: AddressAsk, code: string, fn: string): Promise<unknown> => await router.call({
    caller: ask.caller,
    ...(ask.origin === undefined ? {} : { onBehalfOf: ask.origin }),
    ...(ask.sender === undefined ? {} : { sender: ask.sender }),
    depth: 1,
    deadlineAt: now() + Math.max(1, ask.ms),
    code,
    fn,
    args: []
  }, ask.signal).catch(() => undefined)
  return async (ask) => {
    const [keys, published] = await Promise.all([listed(ask, 'IPFS_0_3', 'keys'), listed(ask, CODE, LIST)])
    const names = Array.isArray(keys) ? keys.slice(0, MOST_ROOTS).flatMap((key) => isRecord(key) && typeof key['name'] === 'string' ? [`ipns://${key['name']}`] : []) : []
    const sites = isRecord(published) && Array.isArray(published['sites']) ? published['sites'] as unknown[] : []
    const roots = sites.slice(0, MOST_ROOTS).flatMap((site) => isRecord(site) && typeof site['cid'] === 'string' && (site['announced'] === 'yes' || site['announced'] === 'pending') ? [`ipfs://${site['cid']}`] : [])
    return [...names, ...roots].flatMap((address) => { const encoded = writeContenthash(address, ['ipfs']); return encoded.ok ? [encoded.address] : [] })
  }
}
