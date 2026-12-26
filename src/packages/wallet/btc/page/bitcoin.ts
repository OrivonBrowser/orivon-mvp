// `page` of the Bitcoin Crypto for the door `OrivonProviders.BitcoinProvider`: what a sats-connect request asks (`./sats-connect.ts`) carried out as steps the browser does as the page's
// own calls, so a grant, a decline and a confirmation sheet are the ones `orivon.use` has for the page's site. It holds no key, no account and no grant of its own. Every answer covers
// the addresses the site was given at connect and no others, and a PSBT is signed only for the inputs of those addresses that the page named. The keys of those addresses are asked of the
// browser by role (`../../integration/page-steps.ts`), and the payment address is held against the one `getAddresses` answers.
import { base64, hex } from '@scure/base'
import { decodeAddress, scriptKind, xOnlyOf } from '../../../coin-lib/btc/btc-address.js'
import { buildableCoins, MAX_COINS } from '../../../coin-lib/btc/btc-build.js'
import { messageHash } from '../../../coin-lib/btc/bip322.js'
import { BTC_CODE, btcAddressFromKey } from '../../../coin-lib/btc/btc-code.js'
import { parseFormat } from '../../../coin-lib/btc/btc-format.js'
import { ECDSA_SCHEME } from '../../../coin-lib/btc/btc-paths.js'
import { HASH_TYPE_REFUSAL_WORDS } from '../../../coin-lib/btc/psbt-inspect.js'
import { screenPsbt } from '../../../coin-lib/btc/psbt-screen.js'
import type { GivenScript, ScreenRefusal } from '../../../coin-lib/btc/psbt-screen.js'
import { isStepFailed } from '../../integration/page-steps.js'
import type { Ending, KeyAsk, PageError, PageRequest, Row, Steps } from '../../integration/page-steps.js'
import {
  accessDenied, addressObjects, balanceResult, connectionResult, errorOfOrivon, infoResult, internalError, invalidParams, networkName, networkResult, notSupported,
  planRequest, sameNetwork, SatsRpcError, userRejected
} from './sats-connect.js'
import type { BitcoinPlan, GivenAddress, Purpose, WalletNetwork } from './sats-connect.js'

const ACCOUNTS = BTC_CODE
const NETWORK = 'BTC_NET_0_1'
const READONLY = 'BTC_NET_0_1_READONLY'
/** What a connect gives: the addresses, and the network reads only. A broadcast is asked at the call that sends. */
const CONNECT: readonly Row[] = [[ACCOUNTS, 'addresses'], [READONLY, 'read']]
const SIGN: readonly Row[] = [[ACCOUNTS, 'sign']]
const SEND: readonly Row[] = [[ACCOUNTS, 'sign'], [NETWORK, 'broadcast']]
/** Every row this door asks for, so a revoke leaves nothing behind. */
const ALL: readonly Row[] = [...CONNECT, ...SEND]

export const BITCOIN_DOOR_NAME = 'OrivonProviders.BitcoinProvider'

const role = (name: string): KeyAsk => ({ scheme: ECDSA_SCHEME, path: `site:${name}` })

const toError = (error: SatsRpcError): PageError => ({ code: error.code, message: error.message })

export function bitcoinRefusal (error: unknown): PageError {
  if (error instanceof SatsRpcError) return toError(error)
  if (isStepFailed(error)) return toError(errorOfOrivon(error.code))
  console.error('[wallet] a Bitcoin request failed:', error)
  return toError(internalError())
}

export const BITCOIN_INTERNAL: PageError = toError(internalError())

const REFUSED: Readonly<Record<ScreenRefusal, () => SatsRpcError>> = {
  unreadable: () => invalidParams('The PSBT could not be read.'),
  unchecked: () => invalidParams("This transaction's inputs cannot be checked."),
  'not-given': () => accessDenied('An input to sign belongs to an address this site was not given.'),
  unsupported: () => notSupported('Only inputs of the payment address can be signed here.'),
  'nothing-to-sign': () => invalidParams('No input of the PSBT pays to an address this site was given.'),
  unsendable: () => invalidParams('To send it, every input this wallet does not sign must be finished already.'),
  sighash: () => notSupported(HASH_TYPE_REFUSAL_WORDS),
  'message-proof': () => notSupported('This PSBT is a signed message, not a payment. Use signMessage.')
}

/** One key the browser answered for a role, spelled as the address it pays to. */
interface Spelled {
  readonly purpose: Purpose
  readonly address: string
  readonly script: Uint8Array
  readonly publicKey: Uint8Array
  readonly path: string
  readonly kind: 'p2wpkh' | 'p2tr'
  readonly network: WalletNetwork
}

interface Answered { readonly role: string, readonly path?: string, readonly publicKey?: Uint8Array, readonly format?: string }

function answeredOf (value: unknown): readonly Answered[] {
  if (!Array.isArray(value)) return []
  return value.filter((entry): entry is Answered => typeof entry === 'object' && entry !== null && typeof (entry as { role?: unknown }).role === 'string')
}

function spell (purpose: Purpose, keys: readonly Answered[]): Spelled | null {
  const key = keys.find((entry) => entry.role === purpose)
  if (key === undefined || key.path === undefined || !(key.publicKey instanceof Uint8Array) || key.format === undefined) return null
  const address = btcAddressFromKey(key.publicKey, { path: key.path, format: key.format })
  const decoded = address === null ? null : decodeAddress(address)
  const kind = decoded === null ? null : scriptKind(decoded.script)
  if (address === null || decoded === null || (kind !== 'p2wpkh' && kind !== 'p2tr')) return null
  return { purpose, address, script: decoded.script, publicKey: key.publicKey, path: key.path, kind, network: parseFormat(key.format)?.network ?? 'mainnet' }
}

interface Given {
  readonly network: WalletNetwork
  /** The payment address first. */
  readonly addresses: readonly GivenAddress[]
  readonly scripts: readonly GivenScript[]
}

const givenAddress = (entry: Spelled): GivenAddress => ({
  purpose: entry.purpose,
  address: entry.address,
  publicKey: hex.encode(entry.kind === 'p2tr' ? xOnlyOf(entry.publicKey) ?? entry.publicKey : entry.publicKey),
  addressType: entry.kind
})

/** The keys of the addresses the site is given, asked of the browser and spelled; null when there is no payment key. */
async function spelled (steps: Steps): Promise<{ readonly payment: Spelled, readonly ordinals: Spelled | null } | null> {
  const payment = spell('payment', answeredOf(await steps.keys([role('payment')])))
  if (payment === null) return null
  if (payment.kind === 'p2tr') return { payment, ordinals: { ...payment, purpose: 'ordinals' } }
  // A collectible's address is the Taproot one (BIP-86) at the account and index of the BIP-84 address the site was given.
  const path = payment.path.replace(/^m\/84'/, "m/86'")
  if (path === payment.path) return { payment, ordinals: null }
  const beside = answeredOf(await steps.keys([{ scheme: ECDSA_SCHEME, path }])).filter((key) => key.path === path)
  const ordinals = spell('ordinals', beside.map((key) => ({ ...key, role: 'ordinals' })))
  return { payment, ordinals: ordinals?.kind === 'p2tr' && ordinals.network === payment.network ? ordinals : null }
}

/** What the site was given, read after the wallet's own `getAddresses` answered for it, and only when the two agree. */
async function givenTo (steps: Steps): Promise<Given> {
  const answered = await steps.call(ACCOUNTS, 'getAddresses', [])
  const first = Array.isArray(answered) && typeof answered[0] === 'string' ? answered[0] : undefined
  const found = first === undefined ? null : await spelled(steps)
  if (found === null || found.payment.address !== first) throw userRejected()
  const all = found.ordinals === null ? [found.payment] : [found.payment, found.ordinals]
  return {
    network: found.payment.network,
    addresses: all.map(givenAddress),
    // The signer signs for the list the site chose, so only the payment address, and the ordinals address when it is the same one, are signed for.
    scripts: all.map((entry): GivenScript => ({ address: entry.address, script: entry.script, publicKey: entry.publicKey, path: entry.path, signs: entry.address === found.payment.address }))
  }
}

/** Asks for the rows not held yet, in one question, and refuses unless every one is held afterwards. */
async function needs (steps: Steps, rows: readonly Row[], also?: Parameters<Steps['ask']>[1]): Promise<void> {
  const missing = rows.filter(([code, group]) => !steps.holds(code, group))
  if (missing.length === 0) return
  await steps.ask(missing, also)
  if (!rows.every(([code, group]) => steps.holds(code, group))) throw userRejected()
}

/** What the site holds already; it never starts a connect, so a request that only reads or signs cannot ask for one. */
async function connected (steps: Steps): Promise<Given> {
  if (!steps.holds(ACCOUNTS, 'addresses')) throw accessDenied()
  try {
    return await givenTo(steps)
  } catch (error) {
    if (isStepFailed(error) && (error.code === 'denied' || error.code === 'revoked')) throw accessDenied()
    throw error
  }
}

async function connect (steps: Steps): Promise<Given> {
  if (CONNECT.some(([code, group]) => !steps.holds(code, group))) {
    // Whatever the request asked for, every later request can read both addresses, so the question names both.
    const found = await spelled(steps)
    const also = found === null || found.ordinals === null || found.ordinals.address === found.payment.address ? undefined : [{ label: 'Ordinals address', address: found.ordinals.address }]
    await needs(steps, CONNECT, also)
  }
  return await givenTo(steps)
}

const paymentOf = (given: Given): GivenAddress => given.addresses[0] as GivenAddress

async function connectAnswer (steps: Steps, plan: Extract<BitcoinPlan, { kind: 'connect' }>): Promise<unknown> {
  // Before the question: a page on the wrong network is refused without the person being asked to connect it.
  const network = parseFormat(answeredOf(await steps.keys([role('network')]))[0]?.format)?.network
  if (network !== undefined && !sameNetwork(plan.network, network)) throw invalidParams(`This wallet is on ${networkName(network)}.`)
  const given = await connect(steps)
  if (!sameNetwork(plan.network, given.network)) throw invalidParams(`This wallet is on ${networkName(given.network)}.`)
  switch (plan.answer) {
    case 'addresses': return { addresses: addressObjects(given.addresses, plan.purposes), network: networkResult(given.network) }
    case 'accounts': return addressObjects(given.addresses, plan.purposes)
    case 'connection': return connectionResult(given.addresses, plan.purposes, given.network)
  }
}

type Coin = { readonly txid: string, readonly index: number, readonly sats: number, readonly height: number | null }

/** The coins of the payment address, as `getUTXOs` lists them: the network reads the site was given at connect, and no other address. */
async function coinsOf (steps: Steps, address: string): Promise<Coin[]> {
  if (!steps.holds(READONLY, 'read')) throw accessDenied()
  const list = await steps.call(READONLY, 'getUTXOs', [address])
  if (!Array.isArray(list)) throw internalError()
  return list as unknown as Coin[]
}

async function balanceAnswer (steps: Steps): Promise<unknown> {
  const given = await connected(steps)
  const coins = await coinsOf(steps, paymentOf(given).address)
  const sum = (wanted: (height: number | null) => boolean): number => coins.filter((coin) => wanted(coin.height)).reduce((total, coin) => total + coin.sats, 0)
  return balanceResult(sum((height) => height !== null), sum((height) => height === null))
}

async function signedMessage (steps: Steps, plan: Extract<BitcoinPlan, { kind: 'sign-message' }>): Promise<unknown> {
  const given = await connected(steps)
  const payment = paymentOf(given)
  const named = given.addresses.find((entry) => entry.address.toLowerCase() === plan.address.toLowerCase())
  if (named === undefined) throw accessDenied('The address is not one this site was given.')
  if (named.address !== payment.address) throw notSupported('Messages are signed with the payment address.')
  await needs(steps, SIGN)
  const signature = await steps.call(ACCOUNTS, 'signMessage', [plan.message])
  if (typeof signature !== 'string') throw userRejected()
  return { signature, messageHash: hex.encode(messageHash(new TextEncoder().encode(plan.message))), address: payment.address, protocol: 'BIP322' }
}

interface Signed { readonly psbt: Uint8Array, readonly txHex: string | null }

async function signed (steps: Steps, psbt: Uint8Array): Promise<Signed> {
  const done = await steps.call(ACCOUNTS, 'signTransaction', [psbt])
  const fields = typeof done === 'object' && done !== null ? done as { psbt?: unknown, txHex?: unknown } : {}
  if (!(fields.psbt instanceof Uint8Array)) throw userRejected()
  return { psbt: fields.psbt, txHex: typeof fields.txHex === 'string' ? fields.txHex : null }
}

async function broadcast (steps: Steps, txHex: string | null): Promise<string> {
  if (txHex === null) throw invalidParams('The transaction is not fully signed, so it cannot be sent.')
  const txid = await steps.call(NETWORK, 'broadcastTransaction', [hex.decode(txHex)])
  if (typeof txid !== 'string') throw internalError()
  return txid
}

async function signedPsbt (steps: Steps, plan: Extract<BitcoinPlan, { kind: 'sign-psbt' }>): Promise<unknown> {
  const given = await connected(steps)
  let bytes: Uint8Array
  try {
    bytes = base64.decode(plan.psbt)
  } catch {
    throw invalidParams('psbt must be a base64 string.')
  }
  // Refused before any question or sheet: a PSBT that names an input the site was not given is the page's mistake or attack, not the person's to judge.
  const screened = screenPsbt(bytes, plan.signInputs, given.scripts, plan.broadcast)
  if (!screened.ok) throw REFUSED[screened.reason]()
  await needs(steps, plan.broadcast ? SEND : SIGN)
  const done = await signed(steps, screened.psbt)
  const answered = base64.encode(screened.restore(done.psbt))
  return plan.broadcast ? { psbt: answered, txid: await broadcast(steps, done.txHex) } : { psbt: answered }
}

/**
 * The coins of `from` that one payment can be built from. A native SegWit input needs its funding transaction, so the coins are those a build proves (`buildableCoins`); a Taproot
 * signature commits to every amount and needs none, so only the build's own bound on the list holds.
 */
function oneTransactionCan<T extends { readonly txid: string, readonly index: number, readonly sats: number }> (from: string, coins: readonly T[]): T[] {
  const script = decodeAddress(from)?.script
  return script !== undefined && scriptKind(script) === 'p2tr' ? [...coins].sort((a, b) => b.sats - a.sats).slice(0, MAX_COINS) : buildableCoins(coins)
}

async function transfer (steps: Steps, plan: Extract<BitcoinPlan, { kind: 'send-transfer' }>): Promise<unknown> {
  const given = await connected(steps)
  const from = paymentOf(given).address
  await needs(steps, SEND)
  // Confirmed coins only: a payment built on one still in the pool can be replaced under the page.
  const confirmed = (await coinsOf(steps, from)).filter((coin) => coin.height !== null && coin.sats > 0).map((coin) => ({ txid: coin.txid, index: coin.index, sats: coin.sats, address: from }))
  if (confirmed.length === 0) throw invalidParams('This wallet holds no confirmed coin to send from.')
  const coins = oneTransactionCan(from, confirmed)
  const total = (of: readonly { readonly sats: number }[]): number => of.reduce((sum, coin) => sum + coin.sats, 0)
  const short = coins.length < confirmed.length && total(coins) <= plan.recipients.reduce((sum, recipient) => sum + recipient.amountSats, 0)
  if (short) throw invalidParams('The amount needs more coins than one transaction can carry. Send a smaller amount.')
  const fees = await steps.call(READONLY, 'estimateFees', [])
  const normal = typeof fees === 'object' && fees !== null ? (fees as { normal?: unknown }).normal : undefined
  if (typeof normal !== 'number' || !Number.isFinite(normal) || normal <= 0) throw internalError('The wallet cannot answer now.')
  const outputs = plan.recipients.map((recipient) => ({ address: recipient.address, amountSats: recipient.amountSats }))
  let built: unknown
  try {
    built = await steps.call(ACCOUNTS, 'buildTransaction', [outputs, Math.max(1, Math.ceil(normal)), coins])
  } catch (error) {
    if (isStepFailed(error) && error.code === 'invalid') throw invalidParams('The payment could not be built: check the recipients, the amounts and the balance.')
    throw error
  }
  const psbt = typeof built === 'object' && built !== null ? (built as { psbt?: unknown }).psbt : undefined
  if (!(psbt instanceof Uint8Array)) throw internalError()
  const done = await signed(steps, psbt)
  return { txid: await broadcast(steps, done.txHex) }
}

/** The arguments of `request(method, params)` as the page's own call gave them; a `null` of the library means no parameters. */
function requestOf (args: readonly unknown[]): { method: string, params?: unknown } {
  const [method, params] = args
  if (typeof method !== 'string' || method.length === 0 || method.length > 64) throw new SatsRpcError(-32600, 'A method name is required.')
  if (params !== undefined && params !== null && typeof params !== 'object') throw invalidParams('params must be an object or an array if provided.')
  return params === undefined || params === null ? { method } : { method, params }
}

export async function bitcoinRequest (steps: Steps, request: PageRequest): Promise<Ending> {
  const plan = planRequest(requestOf(request.args))
  const answer = (value: unknown): Ending => ({ do: 'answer', value })
  switch (plan.kind) {
    case 'info': return answer(infoResult())
    case 'connect': return answer(await connectAnswer(steps, plan))
    case 'disconnect':
      await steps.revoke(ALL)
      return answer(null)
    case 'balance': return answer(await balanceAnswer(steps))
    case 'sign-message': return answer(await signedMessage(steps, plan))
    case 'sign-psbt': return answer(await signedPsbt(steps, plan))
    case 'send-transfer': return answer(await transfer(steps, plan))
  }
}

