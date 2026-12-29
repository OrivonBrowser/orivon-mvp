// The filters of a JSON-RPC node (`eth_newFilter` and its kin), which no node behind the module keeps: they are kept here, for each site, and each read of one
// is an ordinary read of logs or blocks under the page's grant. A site's ids name nothing for another, and one not read for five minutes is forgotten.
import type { PlainValue } from '../../../../wallet/crypto.js'
import type { Steps } from '../../integration/page-steps.js'
import { ProviderRpcError } from './eip1193-errors.js'
import { hexOfBytes, hexOfNumber } from './eip1193-params.js'
import type { EthereumPlan, ReadShape } from './eip1193-plan.js'

const IDLE_MS = 5 * 60_000
/** Filters one site may hold; the oldest goes for a new one. */
const MAX_PER_SITE = 32
/** Blocks one read of a block filter answers. Those past it are answered by the next read. */
const BLOCKS_AT_A_TIME = 32
/** Blocks one read of a log filter covers, the most a log query may span. */
const LOG_SPAN = 1024

type Kind = 'logs' | 'blocks' | 'pending'
/** `next` is the first block not yet answered; `at` when the filter was last read. */
interface Filter { readonly kind: Kind, readonly query: Readonly<Record<string, unknown>> | null, next: number, at: number }

type FilterPlan = Extract<EthereumPlan, { kind: 'filter-new' | 'filter-changes' | 'filter-logs' | 'filter-uninstall' }>

/** One read of the chain, as the page's own: it answers 4100 for a site with no grant to read. */
export type Read = (fn: string, args: readonly unknown[], shape: ReadShape) => Promise<unknown>

const notFound = (): ProviderRpcError => new ProviderRpcError(-32000, 'filter not found')

export function createFilters (): (steps: Steps, origin: string, plan: FilterPlan, read: Read, may: () => void) => Promise<unknown> {
  const sites = new Map<string, Map<string, Filter>>()

  /** The number a range's end names, when it names one. */
  const numberOf = (end: unknown): number | undefined => typeof end === 'string' && /^0x[0-9a-fA-F]+$/.test(end) && end.length < 16 ? Number(end) : undefined

  const head = async (read: Read): Promise<number> => Number(await read('blockNumber', [], 'quantity'))

  async function create (steps: Steps, origin: string, plan: Extract<FilterPlan, { kind: 'filter-new' }>, read: Read): Promise<string> {
    const now = Number(await steps.read(async () => Date.now()))
    const id = String(await steps.read(async () => hexOfBytes(globalThis.crypto.getRandomValues(new Uint8Array(16)))))
    const newest = plan.of === 'pending' ? 0 : await head(read)
    const from = numberOf(plan.filter?.['fromBlock'])
    const mine = sites.get(origin) ?? new Map<string, Filter>()
    sites.set(origin, mine)
    for (const [old, filter] of mine) if (now - filter.at > IDLE_MS) mine.delete(old)
    mine.set(id, { kind: plan.of, query: plan.filter ?? null, next: from !== undefined && from > newest ? from : newest + 1, at: now })
    for (const old of mine.keys()) {
      if (mine.size <= MAX_PER_SITE) break
      mine.delete(old)
    }
    return id
  }

  /** The filter as it was when the request began, and the time then: every run of the program sees the same ones. */
  async function held (steps: Steps, origin: string, id: string): Promise<{ readonly filter: Filter, readonly now: number }> {
    const now = Number(await steps.read(async () => Date.now()))
    const copy = await steps.read(async () => {
      const found = sites.get(origin)?.get(id)
      return found === undefined || now - found.at > IDLE_MS ? null : { ...found } as unknown as PlainValue
    })
    if (copy === null) throw notFound()
    return { filter: copy as unknown as Filter, now }
  }

  /** What was answered is not answered again: the filter goes on from `next`, never back. */
  function advance (origin: string, id: string, next: number, at: number): void {
    const filter = sites.get(origin)?.get(id)
    if (filter === undefined) return
    filter.next = Math.max(filter.next, next)
    filter.at = at
  }

  async function changes (steps: Steps, origin: string, id: string, read: Read): Promise<readonly unknown[]> {
    const { filter, now } = await held(steps, origin, id)
    const newest = filter.kind === 'pending' ? 0 : await head(read)
    let found: readonly unknown[] = []
    let next = filter.next
    if (filter.kind === 'blocks') {
      const hashes: string[] = []
      for (; next <= newest && hashes.length < BLOCKS_AT_A_TIME; next += 1) {
        const block = await read('getBlock', [hexOfNumber(next)], 'block') as { readonly hash: string } | null
        if (block === null) break
        hashes.push(block.hash)
      }
      found = hashes
    } else if (filter.kind === 'logs') {
      const last = Math.min(newest, numberOf(filter.query?.['toBlock']) ?? newest, next + LOG_SPAN - 1)
      if (next <= last) {
        const { blockHash: _blockHash, ...query } = filter.query ?? {}
        found = await read('getLogs', [{ ...query, fromBlock: hexOfNumber(next), toBlock: hexOfNumber(last) }], 'logs') as readonly unknown[]
        next = last + 1
      }
    }
    advance(origin, id, next, now)
    return found
  }

  return async (steps, origin, plan, read, may) => {
    // A filter of pending transactions reads nothing, and is still the connected site's alone.
    may()
    switch (plan.kind) {
      case 'filter-new': return await create(steps, origin, plan, read)
      case 'filter-changes': return await changes(steps, origin, plan.id, read)
      case 'filter-logs': {
        const { filter, now } = await held(steps, origin, plan.id)
        if (filter.kind !== 'logs' || filter.query === null) throw notFound()
        const logs = await read('getLogs', [filter.query], 'logs')
        advance(origin, plan.id, filter.next, now)
        return logs
      }
      case 'filter-uninstall': return sites.get(origin)?.delete(plan.id) === true
    }
  }
}
