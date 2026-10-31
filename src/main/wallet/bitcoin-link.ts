// A `bitcoin:` link the person clicked, paid from the built-in wallet: the link is read once (`../../protocols/links/`), the
// fees and the coins come through the wallet's own caller, the payment is built by the Bitcoin Crypto, and the person is asked
// on the tab that held the link, with the words the page wrote shown apart from what the bytes say. The asker is that page, so
// the sheet says who wants the payment and never where the money goes: the address comes from the link, and a page can write
// any. Sending happens only after Confirm. One link at a time for a tab.
import { hex } from '@scure/base'
import { parseBitcoinUri } from '../../protocols/links/bip321.js'
import type { PlainValue } from '../../wallet/crypto.js'
import { formatBtc } from '../../wallet/btc/btc-decoder.js'
import { createBtcCrypto } from '../../wallet/btc/btc-crypto.js'
import type { BtcCrypto } from '../../wallet/btc/btc-crypto.js'
import { parseFormat } from '../../wallet/btc/btc-address-lists.js'
import { btcPath, parseBtcPath, schemeOfPurpose } from '../../wallet/btc/btc-paths.js'
import type { BuiltinLinkHandler } from '../scheme-routing/builtin-handlers.js'
import type { BuiltInLinkSource } from '../sessions/external-links.js'
import type { ProviderContext, ServedParties } from '../standards/standard-router.js'
import { btcContextOf } from './btc-context.js'
import { LINK_NOTICE_TITLE, NO_ACCOUNT_WORDS, NO_COINS_WORDS, NO_FEES_WORDS, NOT_BUILT_WORDS, FRAMED_WORDS, NOT_PREPARED_WORDS, NOT_SENT_WORDS, notEnoughWords, planOf, sentWords, wrongNetworkWords } from './bitcoin-link-plan.js'
import type { LinkNotice, LinkPlan } from './bitcoin-link-plan.js'
import type { NetReads } from './net-reads.js'
import { confirmAndSign } from './sign-flow.js'
import type { SignFlowDeps } from './sign-flow.js'
import { openSession } from './wallet-session.js'
import type { Session } from './wallet-session.js'
import type { WalletService } from './wallet-service.js'

export interface BitcoinLinkDeps {
  readonly service: Pick<WalletService, 'siteAddress' | 'accountOf'>
  readonly reads: Pick<NetReads, 'btc' | 'transaction' | 'broadcast'>
  readonly flow: SignFlowDeps
  /** Tells the person something on the tab the link came from, with a Close; settles when they closed it. */
  readonly tell: (tab: unknown, origin: string, notice: LinkNotice) => Promise<void>
  /** A private window pays nothing: the payment sheet does not run there. */
  readonly privateSession: boolean
  readonly now: () => number
  readonly log?: (message: string) => void
}

/** How long the person has to decide on a payment before the sheet is withdrawn. */
export const SHEET_WAIT_MS = 5 * 60_000
/** How long the reads of a payment, and the sending of it, each have. */
const STEP_MS = 60_000
const CODE = 'BTC_0_1'
/** The coins of the receive address and the change address at the site's index: the only two the Crypto spends from. */
const OWN_ADDRESSES = 2

interface Coin { readonly txid: string, readonly index: number, readonly sats: number, readonly address: string }

/** What a step of the payment came to: the next thing, or the words the person is told instead. */
type Step<T> = { readonly ok: true, readonly value: T } | { readonly ok: false, readonly words: string }

const done = <T>(value: T): Step<T> => ({ ok: true, value })
const stop = (words: string): Step<never> => ({ ok: false, words })

/** The receive address of the session's index and the change address beside it, spelled as the Crypto spells them. */
async function ownAddresses (session: Session, crypto: BtcCrypto): Promise<readonly string[] | null> {
  const parts = parseBtcPath(session.address.path)
  if (parts === null) return null
  const change = await session.account.accountGetKey(session.address.accountId, { scheme: schemeOfPurpose(parts.purpose), path: btcPath({ ...parts, chain: 1 }) }).catch(() => null)
  const address = change?.ok === true ? await crypto.addressFromKey(change.publicKey, { path: btcPath({ ...parts, chain: 1 }), ...(session.address.format === undefined ? {} : { format: session.address.format }) }) : null
  return address === null ? null : [session.text, address]
}

const isCoin = (value: unknown): value is { txid: string, index: number, sats: number, height: number | null } =>
  typeof value === 'object' && value !== null && typeof (value as Coin).txid === 'string' && Number.isSafeInteger((value as Coin).index) && Number.isSafeInteger((value as Coin).sats)

/** The confirmed coins of the two addresses. A coin still in the pool is not spent: its payer can still take it back. */
async function coinsOf (addresses: readonly string[], net: (fn: string, args: readonly unknown[]) => Promise<unknown>): Promise<Coin[]> {
  const coins: Coin[] = []
  for (const address of addresses.slice(0, OWN_ADDRESSES)) {
    const found = await net('getUTXOs', [address])
    if (!Array.isArray(found)) continue
    for (const coin of found) if (isCoin(coin) && coin.height !== null) coins.push({ txid: coin.txid, index: coin.index, sats: coin.sats, address })
  }
  return coins
}

/** The id of the tab, when it has one: the reads of the payment are routed as the tab's own are. */
function senderOf (tab: unknown): number | undefined {
  const id = (tab as { id?: unknown }).id
  return typeof id === 'number' && Number.isSafeInteger(id) ? id : undefined
}

function feeRateOf (fees: unknown): number | null {
  const normal = typeof fees === 'object' && fees !== null ? (fees as { normal?: unknown }).normal : undefined
  return typeof normal === 'number' && Number.isFinite(normal) && normal > 0 ? normal : null
}

export function createBitcoinLinks (deps: BitcoinLinkDeps): BuiltinLinkHandler {
  const log = deps.log ?? ((message: string) => { console.warn(message) })
  /** The tabs with a link in hand: a second link waits for the person to deal with the first, as a second question would. */
  const busy = new WeakSet<object>()

  const contextOf = (signal: AbortSignal, ms: number): ProviderContext => ({ depth: 1, deadlineAt: deps.now() + ms, signal })

  /** Everything up to the question: the session, the network check, the fees, the coins and the built payment. */
  async function prepare (plan: Extract<LinkPlan, { kind: 'pay' }>, session: Session, crypto: BtcCrypto, context: ProviderContext, parties: ServedParties): Promise<Step<{ psbt: Uint8Array }>> {
    const wallet = parseFormat(session.address.format)?.network ?? 'mainnet'
    if ((plan.network === 'mainnet') !== (wallet === 'mainnet')) return stop(wrongNetworkWords(plan.network, wallet))
    const net = deps.reads.btc(context, parties)
    const rate = feeRateOf(await net('estimateFees', []).catch(() => null))
    if (rate === null) return stop(NO_FEES_WORDS)
    const addresses = await ownAddresses(session, crypto)
    if (addresses === null) return stop(NOT_PREPARED_WORDS)
    const coins = await coinsOf(addresses, net).catch(() => null)
    if (coins === null) return stop(NO_COINS_WORDS)
    if (coins.reduce((sum, coin) => sum + coin.sats, 0) < plan.sats) return stop(notEnoughWords(plan.sats))
    const built = await crypto.build([[{ address: plan.address, amountSats: plan.sats }], rate, coins] as readonly PlainValue[], session.source)
    const psbt = built.ok && typeof built.result === 'object' && built.result !== null ? (built.result as { psbt?: unknown }).psbt : undefined
    return psbt instanceof Uint8Array ? done({ psbt }) : stop(built.ok ? NOT_PREPARED_WORDS : NOT_BUILT_WORDS)
  }

  /** The signed transaction, once the person confirmed it; null when they did not or the sheet ended. */
  async function ask (plan: Extract<LinkPlan, { kind: 'pay' }>, session: Session, crypto: BtcCrypto, context: ProviderContext, psbt: Uint8Array): Promise<string | null> {
    const operation = { name: 'signTransaction', args: [psbt] as readonly PlainValue[] }
    const ready = await crypto.prepare(operation, session.source)
    if (!ready.ok) return null
    const signature = await confirmAndSign(deps.flow, {
      session,
      context,
      code: CODE,
      verb: `send ${formatBtc(BigInt(plan.sats))} BTC`,
      confirmLabel: 'Send',
      request: ready.request,
      style: 'sentences',
      btc: await btcContextOf(session),
      ...(plan.says === undefined ? {} : { notes: [{ label: 'The link says', value: plan.says }] })
    })
    const finished = await crypto.finish(operation, ready.carry, signature)
    const txHex = finished.ok && typeof finished.result === 'object' && finished.result !== null ? (finished.result as { txHex?: unknown }).txHex : undefined
    return typeof txHex === 'string' ? txHex : null
  }

  async function pay (plan: Extract<LinkPlan, { kind: 'pay' }>, from: BuiltInLinkSource): Promise<string> {
    if (!deps.flow.places.stillOnContents(from.tab, from.origin)) { log('[wallet] a bitcoin: link was not paid: it came from a frame'); return FRAMED_WORDS }
    const waiting = new AbortController()
    const timer = setTimeout(() => { waiting.abort() }, SHEET_WAIT_MS)
    timer.unref()
    const sender = senderOf(from.tab)
    const parties: ServedParties = { caller: from.origin, ...(sender === undefined ? {} : { sender }), page: { contents: () => from.tab, stillOn: (origin) => deps.flow.places.stillOnContents(from.tab, origin) } }
    try {
      const context = contextOf(waiting.signal, SHEET_WAIT_MS)
      const crypto = createBtcCrypto({ publicKey: async () => null, getTransaction: deps.reads.transaction(contextOf(waiting.signal, STEP_MS), parties) })
      const session = await openSession({ service: deps.service, partiesOf: () => parties }, crypto, CODE, context).catch(() => null)
      if (session === null) { log('[wallet] a bitcoin: link was not paid: no account'); return NO_ACCOUNT_WORDS }
      const own = createBtcCrypto({
        publicKey: async (scheme, path) => {
          const key = await session.account.accountGetKey(session.address.accountId, { scheme, path }).catch(() => null)
          return key?.ok === true ? key.publicKey : null
        },
        getTransaction: deps.reads.transaction(contextOf(waiting.signal, SHEET_WAIT_MS), parties)
      })
      const prepared = await prepare(plan, session, own, contextOf(waiting.signal, STEP_MS), parties)
      if (!prepared.ok) { log('[wallet] a bitcoin: link was not paid: it could not be prepared'); return prepared.words }
      const txHex = await ask(plan, session, own, context, prepared.value.psbt)
      clearTimeout(timer)
      if (txHex === null) { log('[wallet] a bitcoin: link was not paid: no signed transaction'); return NOT_PREPARED_WORDS }
      const sent = await deps.reads.broadcast(contextOf(waiting.signal, STEP_MS), parties)(hex.decode(txHex)).catch((error: unknown) => { log(`[wallet] a bitcoin: link was signed but not sent: ${(error as { code?: string }).code ?? 'failed'}`); return null })
      return typeof sent === 'string' ? sentWords(plan.sats, sent) : NOT_SENT_WORDS
    } finally {
      clearTimeout(timer)
    }
  }

  async function handle (url: string, from: BuiltInLinkSource): Promise<void> {
    const link = parseBitcoinUri(url)
    if (!link.ok) return
    const plan = planOf(link.value, deps.privateSession)
    const tell = async (words: string): Promise<void> => { await deps.tell(from.tab, from.origin, { title: LINK_NOTICE_TITLE, message: words }) }
    if (plan.kind === 'say') {
      await tell(plan.words)
      return
    }
    let words: string | undefined
    try {
      words = await pay(plan, from)
    } catch (error) {
      // A refusal or a close after the question was drawn: the sheet said what it had to, and the person who said no is not told again. Any other failure is told.
      const code = (error as { code?: string }).code ?? 'failed'
      log(`[wallet] a bitcoin: link was not paid: ${code}`)
      if (code !== 'denied' && code !== 'closed') words = NOT_PREPARED_WORDS
    }
    if (words !== undefined) await tell(words)
  }

  return {
    open: (url, from) => {
      const tab = from.tab as object
      if (busy.has(tab)) return
      busy.add(tab)
      handle(url, from)
        .catch((error: unknown) => { log(`[wallet] a bitcoin: link failed: ${String(error)}`) })
        .finally(() => { busy.delete(tab) })
    }
  }
}
