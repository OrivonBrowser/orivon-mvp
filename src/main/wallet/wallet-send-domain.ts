// What the wallet page may ask for the send form: the assets and the lines it pays from, a lookup of a recipient whose answer main keeps by an id, and the start and the progress of a
// send made from such an answer. A request is data from a
// document, so every field is checked, and the page is trusted with no account: it names a text and an asset, and an answer is what main read. Pure over the services it is
// handed (`wallet-domain-runner.ts` builds them); `wallet-domain.ts` refuses every request in a private window before any of this runs.
import type { CoinAsset } from '../../contracts/index.js'
import type { InternalCaller } from '../pages/internal-ipc.js'
import { sendAssets } from './send-assets.js'
import type { SendAsset } from './send-assets.js'
import { createSendBegin } from './send-begin.js'
import type { HeldLookup, SendLookups } from './send-lookups.js'
import type { SendBook } from './send-book.js'
import type { OwnSends } from './send-door.js'
import type { NoteSend } from './send-stats.js'

/** The Account's label and the address a coin is paid from, as the wallet page shows them. */
export interface FromLine {
  readonly label: string
  readonly address: string
}

export interface SendHost {
  /** What the installed Cryptos declare can be held and paid, read at each request. */
  readonly assets: () => readonly CoinAsset[]
  /** Whether the person has Ethereum test networks on, which decides the assets offered. Read at each request. */
  readonly testNetworks: () => boolean
  /** The chain id the browser's Ethereum answers on now, or null when it cannot be read; the form offers the Ethereum assets on that chain alone. Read at each request. */
  readonly ethereumChain: () => Promise<number | null>
  /** The line the payments pay `code` from, read without taking an index; undefined when no Account can pay in that coin. */
  readonly from: (code: string) => Promise<FromLine | undefined>
  readonly lookups: Pick<SendLookups, 'lookup' | 'drop' | 'held' | 'recheck' | 'pin'>
  /** The book a send is held in while it is paid, and the payments' door that pays it; undefined before they exist, and a send is then refused `unavailable`. */
  readonly book: () => SendBook | undefined
  readonly door: () => OwnSends | undefined
  readonly now: () => number
  /** Counts how each send ends, for the report. */
  readonly counts?: { readonly note: NoteSend }
  /** Where a line about a send goes, for the report's log; the browser's own output when left out. */
  readonly log?: (line: string) => void
  /** Calls `then` once when the page is gone, so that what main held for it goes with it. */
  readonly pageGone: (contents: InternalCaller['contents'], then: () => void) => void
}

export type SendRefusal = 'invalid-request'

export interface SendRequest {
  readonly type?: unknown
  readonly text?: unknown
  readonly asset?: unknown
  readonly id?: unknown
  readonly amount?: unknown
  readonly sendId?: unknown
}

export const SEND_REQUESTS: ReadonlySet<string> = new Set(['send.context', 'send.lookup', 'send.begin', 'send.status'])

/** Longer than any name or address: text past this is no recipient and is not read. */
const MAX_TEXT = 512

const invalid = (): { readonly ok: false, readonly reason: SendRefusal } => ({ ok: false, reason: 'invalid-request' })

/** What the page draws of an asset: never the ref the payments read, which stays here. */
function assetRow (asset: SendAsset, offered: readonly SendAsset[]): { readonly id: string, readonly unit: string, readonly decimals: number, readonly label: string, readonly chain: string, readonly names: boolean, readonly code: string, readonly coin: string } {
  // What the sentence of a coin no Account can send calls it: the coin's title when it lists one asset, else the asset's unit.
  const coin = offered.filter((each) => each.ref.code === asset.ref.code).length === 1 ? asset.chain : asset.unit
  return { id: asset.id, unit: asset.unit, decimals: asset.decimals, label: asset.label, chain: asset.chain, names: asset.coinType !== undefined, code: asset.ref.code, coin }
}

/** What the page is told of a held answer; the coin and the page that holds it stay in main. */
function answerRow (held: HeldLookup): Record<string, unknown> {
  return { id: held.id, text: held.text, account: held.account, ...(held.by === undefined ? {} : { by: held.by }), proven: held.proven, ...(held.block === undefined ? {} : { block: held.block }), kind: held.kind }
}

export function sendRequests (host: SendHost): (request: SendRequest, caller: InternalCaller) => Promise<unknown> {
  const hooked = new WeakSet<object>()
  const sends = createSendBegin(host)

  /**
   * The assets the form offers now: those of a coin on no EVM chain, and those on the chain the browser's Ethereum is on, the only chain a direct transfer plans a route on (it plans none for
   * an asset on another chain). No EVM asset while the chain cannot be read. A request in an asset not offered is refused as one the form does not know.
   */
  async function offered (): Promise<SendAsset[]> {
    const chain = await host.ethereumChain().catch((): null => null)
    return sendAssets(host.assets(), host.testNetworks()).filter((asset) => asset.chainId === undefined || asset.chainId === chain)
  }

  /** The page's own holds are forgotten with it, hooked at its first request. */
  function watch (caller: InternalCaller): void {
    if (hooked.has(caller.contents)) return
    hooked.add(caller.contents)
    host.pageGone(caller.contents, () => { host.lookups.drop(caller.contents); sends.gone(caller.contents) })
  }

  async function context (): Promise<unknown> {
    const assets = await offered()
    const lines = await Promise.all([...new Set(assets.map((asset) => asset.ref.code))].map(async (code) => [code, await host.from(code)] as const))
    const from: Record<string, FromLine> = {}
    for (const [code, line] of lines) if (line !== undefined) from[code] = line
    return { isPrivate: false, assets: assets.map((asset) => assetRow(asset, assets)), from }
  }

  async function lookup (request: SendRequest, caller: InternalCaller): Promise<unknown> {
    const { text, asset: id } = request
    if (typeof text !== 'string' || text.length > MAX_TEXT || typeof id !== 'string') return invalid()
    const asset = (await offered()).find((candidate) => candidate.id === id)
    if (asset === undefined) return invalid()
    const outcome = await host.lookups.lookup(caller.contents, text, asset)
    return 'refused' in outcome ? { refused: outcome.refused, ...(outcome.words === undefined ? {} : { words: outcome.words }) } : answerRow(outcome.held)
  }

  /** Starts the send of an amount to what lookup `id` holds. Refused `stale` for a lookup that is unknown, expired, another page's or another coin's. */
  async function begin (request: SendRequest, caller: InternalCaller): Promise<unknown> {
    const { id, asset: assetId, amount } = request
    if (typeof id !== 'string' || id.length > sends.limits.id || typeof assetId !== 'string' || typeof amount !== 'string' || amount.length > sends.limits.amount) return invalid()
    // Taken before the network is read, which can outlast a click; a send that does not begin gives it back.
    const click = host.door()?.takeClick(caller.contents)
    const asset = (await offered()).find((candidate) => candidate.id === assetId)
    if (asset === undefined) {
      click?.giveBack()
      return invalid()
    }
    const began = await sends.begin(caller.contents, caller.contents, id, asset, amount, click)
    if ('refused' in began) click?.giveBack()
    return began
  }

  return async (request, caller) => {
    watch(caller)
    switch (request.type) {
      case 'send.context': return await context()
      case 'send.lookup': return await lookup(request, caller)
      case 'send.begin': return await begin(request, caller)
      case 'send.status': return typeof request.sendId === 'string' && request.sendId.length <= sends.limits.id ? await sends.status(caller.contents, request.sendId) : invalid()
      default: return undefined
    }
  }
}
