// The roots a principal announces, asked of the IPFS code's `published` the way the principal itself would ask it: the router takes the call as the caller's own, so the answer lists the folders of the space the node
// keeps for that principal and no one else's, from whichever provider answers the publish group in the person's order. Only a root the node announces (`yes`, or `pending` while its first announce ends) is one;
// a folder kept and not announced is not. Plain TypeScript, no Electron.
import { fail } from '../../../broker/errors.js'
import type { UseRouter } from '../../../broker/use-contracts.js'

const CODE = 'IPFS_0_2'
const LIST = 'published'
/** The refusals a provider gives for a call that is no business of the caller: it announces nothing. Every other end leaves the question open. */
const NOTHING = new Set(['denied', 'invalid'])
/** The most roots one answer is read for, as the code's shape allows. */
const MOST_ROOTS = 256

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

/** The roots `caller` announces, within `ms` milliseconds. A router that cannot say rejects `unavailable`: never "announces none". */
export function publishedRootsThrough (router: Pick<UseRouter, 'call'>, now: () => number = Date.now): (caller: string, signal: AbortSignal, ms?: number) => Promise<readonly string[]> {
  return async (caller, signal, ms = 20_000) => {
    const answer = await router.call({ caller, depth: 1, deadlineAt: now() + Math.max(1, ms), code: CODE, fn: LIST, args: [] }, signal).catch((error: unknown) => {
      const code = (error as { code?: unknown } | null)?.code
      if (typeof code === 'string' && NOTHING.has(code)) return undefined
      throw fail('unavailable', 'no provider can answer this call now')
    })
    const sites = isRecord(answer) && Array.isArray(answer['sites']) ? answer['sites'] as unknown[] : []
    return sites.slice(0, MOST_ROOTS).flatMap((site) => isRecord(site) && typeof site['cid'] === 'string' && (site['announced'] === 'yes' || site['announced'] === 'pending') ? [site['cid']] : [])
  }
}
