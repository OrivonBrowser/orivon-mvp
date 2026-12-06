// The Bitcoin provider of sats-connect (`OrivonProviders.BitcoinProvider`), answered as the page's own code calls.
// `src/wallet/compat/sats-connect.ts` says what a request asks for; this carries it out through `CompatTools`, so a grant, a decline, a
// deadline and a confirm sheet are the ones `orivon.use` has, for the origin the transport read from the sending frame. It holds no
// key, no account and no grant of its own, and never calls as an internal party. Every answer covers the addresses the origin was given
// at connect and no others, and a PSBT is signed only for the inputs of those addresses that the page named.
import { base64, hex } from '@scure/base'
import { isOrivonErrorLike } from '../../broker/errors.js'
import type { CompatHandler, CompatTools } from '../../broker/transport/control-ctx.js'
import type { CompatReply } from '../../broker/transport/compat-validation.js'
import { messageHash } from '../../wallet/btc/bip322.js'
import { HASH_TYPE_REFUSAL_WORDS } from '../../wallet/btc/psbt-inspect.js'
import { screenPsbt } from '../../wallet/btc/psbt-screen.js'
import type { ScreenRefusal } from '../../wallet/btc/psbt-screen.js'
import {
  accessDenied, addressObjects, balanceResult, connectionResult, errorOfOrivon, infoResult, internalError, invalidParams, networkName, networkResult, notSupported,
  planRequest, sameNetwork, SatsRpcError, SERVED, userRejected
} from '../../wallet/compat/sats-connect.js'
import type { BitcoinPlan, GivenAddress } from '../../wallet/compat/sats-connect.js'
import { pageKeyOf } from './compat-page.js'
import type { ConnectNotes } from './connect-notes.js'
import type { GivenBitcoin, SiteBitcoin } from './bitcoin-site-addresses.js'
import type { WalletNotice, WalletUnavailable } from './wallet-notice.js'

const ACCOUNTS = 'BTC_0_1'
const NETWORK = 'BTC_NET_0_1'
const READONLY = 'BTC_NET_0_1_READONLY'
/** What a connect gives: the addresses, and the network reads only. A broadcast is asked at the call that sends. */
const CONNECT: readonly Row[] = [[ACCOUNTS, 'addresses'], [READONLY, 'read']]
const SIGN: readonly Row[] = [[ACCOUNTS, 'sign']]
const SEND: readonly Row[] = [[ACCOUNTS, 'sign'], [NETWORK, 'broadcast']]
/** Every row this shim asks for, so a revoke leaves nothing behind. */
const ALL: readonly Row[] = [...CONNECT, ...SEND]
/** What a connect asks, as the codes and groups of its one question: a notice in its place is answered and remembered as that question would be. */
const CONNECT_CODES = [...new Set(CONNECT.map(([code]) => code))]
const CONNECT_GROUPS = [...new Set(CONNECT.map(([, group]) => group))]

type Row = readonly [code: string, group: string]

export interface BitcoinCompatDeps {
  /** Whether an Account answers for `BTC_0_1` in this window now (`useRouter.hasProvider`). */
  readonly provided: (origin: string) => boolean
  /** Resolves when the Accounts that are on have been read for the first time and the wallet has followed them, so an Account whose host is still starting is not taken for none. Left out, a request that finds none is told so at once. */
  readonly settled?: () => Promise<void>
  /** Why none does, from the window's runtime and the wallet's own state; asked only when `provided` is false. */
  readonly whyUnavailable: () => WalletUnavailable
  readonly notice: WalletNotice
  /** The addresses a site was given, with their keys. */
  readonly site: SiteBitcoin
  /** Lets the connect question name the `ordinals` address beside the payment one. */
  readonly notes: ConnectNotes
  /** The origin took its connection back: the wallet keeps the mark that stops a Level 4 site connecting itself again until the person allows it. */
  readonly disconnected?: ((origin: string) => void) | undefined
}

const failure = (error: unknown): CompatReply => {
  if (error instanceof SatsRpcError) return { ok: false, code: error.code, message: error.message }
  if (isOrivonErrorLike(error)) {
    const mapped = errorOfOrivon(error.code)
    return { ok: false, code: mapped.code, message: mapped.message }
  }
  console.error('[wallet] a Bitcoin request failed:', error)
  const mapped = internalError()
  return { ok: false, code: mapped.code, message: mapped.message }
}

const heldAll = (tools: CompatTools, rows: readonly Row[]): boolean => rows.every(([code, group]) => tools.holds(code, group))

const REFUSED: Readonly<Record<ScreenRefusal, () => SatsRpcError>> = {
  unreadable: () => invalidParams('The PSBT could not be read.'),
  unchecked: () => invalidParams("This transaction's inputs cannot be checked."),
  'not-given': () => accessDenied('An input to sign belongs to an address this site was not given.'),
  unsupported: () => notSupported('Only inputs of the payment address can be signed here.'),
  'nothing-to-sign': () => invalidParams('No input of the PSBT pays to an address this site was given.'),
  unsendable: () => invalidParams('To send it, every input this wallet does not sign must be finished already.'),
  sighash: () => notSupported(HASH_TYPE_REFUSAL_WORDS)
}

export function createBitcoinCompat (deps: BitcoinCompatDeps): CompatHandler {
  // A tab that asks to connect while its own connect is open joins it, and is answered when it is, so a page cannot read from the
  // timing or the count of its requests whether a notice or a question is on screen.
  const connecting = new Map<unknown, Map<string, Promise<GivenBitcoin>>>()

  /** Asks for the rows not held yet, in one question, and refuses unless every one is held afterwards. */
  async function needs (tools: CompatTools, rows: readonly Row[]): Promise<void> {
    const missing = rows.filter(([code, group]) => !tools.holds(code, group))
    if (missing.length === 0) return
    await tools.ask([...new Set(missing.map(([code]) => code))], [...new Set(missing.map(([, group]) => group))])
    if (tools.abandoned.aborted || !heldAll(tools, rows)) throw userRejected()
  }

  /** What the origin was given, read after the wallet's own `getAddresses` answered for it, and only when the two agree. */
  async function givenTo (origin: string, tools: CompatTools): Promise<GivenBitcoin> {
    const answered = await tools.call(ACCOUNTS, 'getAddresses', [])
    const first = Array.isArray(answered) && typeof answered[0] === 'string' ? answered[0] : undefined
    const given = first === undefined ? null : await deps.site.given(origin, tools.abandoned)
    if (given === null || given.addresses[0]?.address !== first) throw userRejected()
    return given
  }

  /** What the origin holds already; it never starts a connect, so a request that only reads or signs cannot ask for one. */
  async function connected (origin: string, tools: CompatTools): Promise<GivenBitcoin> {
    if (!tools.holds(ACCOUNTS, 'addresses')) throw accessDenied()
    try {
      return await givenTo(origin, tools)
    } catch (error) {
      if (isOrivonErrorLike(error) && (error.code === 'denied' || error.code === 'revoked')) throw accessDenied()
      throw error
    }
  }

  /** Whether an Account answers now: once the Accounts' first reads are in, since one still starting is not none. */
  async function arrived (origin: string): Promise<boolean> {
    if (deps.provided(origin)) return true
    await deps.settled?.()
    return deps.provided(origin)
  }

  async function connect (origin: string, tools: CompatTools): Promise<GivenBitcoin> {
    if (!await arrived(origin)) {
      // The notice takes the place a question would, and ends and is remembered as the question's Not now would be, so a page cannot tell
      // this window from one with a wallet by what a repeat does or by how long the first call waits.
      if (tools.declined(CONNECT_CODES, CONNECT_GROUPS)) throw userRejected()
      const release = tools.holdQuestion()
      const ends = tools.noticeSignal()
      try {
        await deps.notice(deps.whyUnavailable(), origin, tools.caller, ends)
      } finally {
        release()
      }
      if (!ends.aborted) tools.decline(CONNECT_CODES, CONNECT_GROUPS)
      throw userRejected()
    }
    // Whatever the request asked for, every later request can read both addresses, so the question names both.
    const ended = deps.notes.note(origin, ACCOUNTS, SERVED)
    try {
      await needs(tools, CONNECT)
    } finally {
      ended()
    }
    return await givenTo(origin, tools)
  }

  function joinedConnect (origin: string, tools: CompatTools): Promise<GivenBitcoin> {
    const tab = pageKeyOf(tools.caller)
    if (tab === undefined) return connect(origin, tools)
    const byOrigin = connecting.get(tab) ?? new Map<string, Promise<GivenBitcoin>>()
    connecting.set(tab, byOrigin)
    const open = byOrigin.get(origin)
    if (open !== undefined) return open
    const started = connect(origin, tools)
    byOrigin.set(origin, started)
    const done = (): void => {
      byOrigin.delete(origin)
      if (byOrigin.size === 0 && connecting.get(tab) === byOrigin) connecting.delete(tab)
    }
    started.then(done, done)
    return started
  }

  const paymentOf = (given: GivenBitcoin): GivenAddress => given.addresses[0] as GivenAddress

  async function connectAnswer (plan: Extract<BitcoinPlan, { kind: 'connect' }>, origin: string, tools: CompatTools): Promise<unknown> {
    // Before the question: a page on the wrong network is refused without the person being asked to connect it.
    const network = await deps.site.network(origin)
    if (network !== null && !sameNetwork(plan.network, network)) throw invalidParams(`This wallet is on ${networkName(network)}.`)
    const given = await joinedConnect(origin, tools)
    if (!sameNetwork(plan.network, given.network)) throw invalidParams(`This wallet is on ${networkName(given.network)}.`)
    switch (plan.answer) {
      case 'addresses': return { addresses: addressObjects(given.addresses, plan.purposes), network: networkResult(given.network) }
      case 'accounts': return addressObjects(given.addresses, plan.purposes)
      case 'connection': return connectionResult(given.addresses, plan.purposes, given.network)
    }
  }

  /** The coins of the payment address, as `getUTXOs` lists them: the network reads the origin was given at connect, and no other address. */
  async function coinsOf (tools: CompatTools, address: string): Promise<Array<{ txid: string, index: number, sats: number, height: number | null }>> {
    if (!tools.holds(READONLY, 'read')) throw accessDenied()
    const list = await tools.call(READONLY, 'getUTXOs', [address])
    if (!Array.isArray(list)) throw internalError()
    return list as Array<{ txid: string, index: number, sats: number, height: number | null }>
  }

  async function balanceAnswer (origin: string, tools: CompatTools): Promise<unknown> {
    const given = await connected(origin, tools)
    const coins = await coinsOf(tools, paymentOf(given).address)
    const sum = (wanted: (height: number | null) => boolean): number => coins.filter((coin) => wanted(coin.height)).reduce((total, coin) => total + coin.sats, 0)
    return balanceResult(sum((height) => height !== null), sum((height) => height === null))
  }

  async function signedMessage (plan: Extract<BitcoinPlan, { kind: 'sign-message' }>, origin: string, tools: CompatTools): Promise<unknown> {
    const given = await connected(origin, tools)
    const payment = paymentOf(given)
    const named = given.addresses.find((entry) => entry.address.toLowerCase() === plan.address.toLowerCase())
    if (named === undefined) throw accessDenied('The address is not one this site was given.')
    if (named.address !== payment.address) throw notSupported('Messages are signed with the payment address.')
    await needs(tools, SIGN)
    if (tools.abandoned.aborted) throw userRejected()
    const signature = await tools.call(ACCOUNTS, 'signMessage', [plan.message])
    if (typeof signature !== 'string') throw userRejected()
    return { signature, messageHash: hex.encode(messageHash(new TextEncoder().encode(plan.message))), address: payment.address, protocol: 'BIP322' }
  }

  interface Signed {
    readonly psbt: Uint8Array
    readonly txHex: string | null
  }

  async function signed (tools: CompatTools, psbt: Uint8Array): Promise<Signed> {
    const done = await tools.call(ACCOUNTS, 'signTransaction', [psbt])
    const fields = typeof done === 'object' && done !== null ? done as { psbt?: unknown, txHex?: unknown } : {}
    if (!(fields.psbt instanceof Uint8Array)) throw userRejected()
    return { psbt: fields.psbt, txHex: typeof fields.txHex === 'string' ? fields.txHex : null }
  }

  /** The page may have given up, or left, while the sheet was open: its retry would be a second transaction, so nothing is sent once its answer cannot reach it. */
  async function broadcast (tools: CompatTools, origin: string, txHex: string | null): Promise<string> {
    if (txHex === null) throw invalidParams('The transaction is not fully signed, so it cannot be sent.')
    if (tools.abandoned.aborted || !tools.caller.stillOn(origin)) throw userRejected()
    const txid = await tools.call(NETWORK, 'broadcastTransaction', [hex.decode(txHex)])
    if (typeof txid !== 'string') throw internalError()
    return txid
  }

  async function signedPsbt (plan: Extract<BitcoinPlan, { kind: 'sign-psbt' }>, origin: string, tools: CompatTools): Promise<unknown> {
    const given = await connected(origin, tools)
    let bytes: Uint8Array
    try {
      bytes = base64.decode(plan.psbt)
    } catch {
      throw invalidParams('psbt must be a base64 string.')
    }
    // Refused before any question or sheet: a PSBT that names an input the origin was not given is the page's mistake or attack, not the person's to judge.
    const screened = screenPsbt(bytes, plan.signInputs, given.scripts, plan.broadcast)
    if (!screened.ok) throw REFUSED[screened.reason]()
    await needs(tools, plan.broadcast ? SEND : SIGN)
    if (tools.abandoned.aborted) throw userRejected()
    const done = await signed(tools, screened.psbt)
    const answered = base64.encode(screened.restore(done.psbt))
    return plan.broadcast ? { psbt: answered, txid: await broadcast(tools, origin, done.txHex) } : { psbt: answered }
  }

  async function transfer (plan: Extract<BitcoinPlan, { kind: 'send-transfer' }>, origin: string, tools: CompatTools): Promise<unknown> {
    const given = await connected(origin, tools)
    const from = paymentOf(given).address
    await needs(tools, SEND)
    if (tools.abandoned.aborted) throw userRejected()
    // Confirmed coins only: a payment built on one still in the pool can be replaced under the page.
    const coins = (await coinsOf(tools, from)).filter((coin) => coin.height !== null && coin.sats > 0).map((coin) => ({ txid: coin.txid, index: coin.index, sats: coin.sats, address: from }))
    if (coins.length === 0) throw invalidParams('This wallet holds no confirmed coin to send from.')
    const fees = await tools.call(READONLY, 'estimateFees', [])
    const normal = typeof fees === 'object' && fees !== null ? (fees as { normal?: unknown }).normal : undefined
    if (typeof normal !== 'number' || !Number.isFinite(normal) || normal <= 0) throw internalError('The wallet cannot answer now.')
    const outputs = plan.recipients.map((recipient) => ({ address: recipient.address, amountSats: recipient.amountSats }))
    let built: unknown
    try {
      built = await tools.call(ACCOUNTS, 'buildTransaction', [outputs, Math.max(1, Math.ceil(normal)), coins])
    } catch (error) {
      if (isOrivonErrorLike(error) && error.code === 'invalid') throw invalidParams('The payment could not be built: check the recipients, the amounts and the balance.')
      throw error
    }
    const psbt = typeof built === 'object' && built !== null ? (built as { psbt?: unknown }).psbt : undefined
    if (!(psbt instanceof Uint8Array)) throw internalError()
    if (tools.abandoned.aborted) throw userRejected()
    const done = await signed(tools, psbt)
    return { txid: await broadcast(tools, origin, done.txHex) }
  }

  async function carryOut (plan: BitcoinPlan, origin: string, tools: CompatTools): Promise<unknown> {
    switch (plan.kind) {
      case 'info': return infoResult()
      case 'connect': return await connectAnswer(plan, origin, tools)
      case 'disconnect': {
        const took = ALL.map(([code, group]) => tools.revoke(code, group)).some(Boolean)
        // An origin that held nothing leaves no mark: a page with no grant cannot make the wallet write state.
        if (took) deps.disconnected?.(origin)
        return null
      }
      case 'balance': return await balanceAnswer(origin, tools)
      case 'sign-message': return await signedMessage(plan, origin, tools)
      case 'sign-psbt': return await signedPsbt(plan, origin, tools)
      case 'send-transfer': return await transfer(plan, origin, tools)
    }
  }

  return async (origin, request, tools) => {
    try {
      return { ok: true, result: await carryOut(planRequest(request), origin, tools) }
    } catch (error) {
      return failure(error)
    }
  }
}
