// The providers of ETH_0_1, BTC_0_1 and NOSTR_0_1: the browser's own Cryptos, answering over the Account the caller was
// given. They are the browser's, so the router tells them whom a call serves (`partiesOf`), which no provider it does not
// ship is told. An address call answers the caller's own address; a call that uses a key goes through `sign-flow.ts`.
import { fail } from '../../broker/errors.js'
import { ETHFS_PRINCIPAL, NAMES_PRINCIPAL, PAYMENTS_PRINCIPAL } from '../../broker/policy/principal.js'
import type { StandardCode } from '../../contracts/index.js'
import type { PlainValue, CryptoProvider, CryptoRefusal, PreparedOperation } from '../../wallet/crypto.js'
import { createBtcCrypto } from '../../wallet/btc/btc-crypto.js'
import { parseFormat, swapRefundPath } from '../../wallet/btc/btc-address-lists.js'
import { ECDSA_SCHEME } from '../../wallet/btc/btc-paths.js'
import { refundPayScript } from '../../wallet/btc/swap-refund.js'
import { createEthCrypto } from '../../wallet/eth/eth-crypto.js'
import { createNostrCrypto, finishNostrCipher, nostrKeyAnswer, prepareNostrCipher } from '../../wallet/nostr/nostr-crypto.js'
import { nostrCipherFactsPayload } from '../../wallet/nostr/nostr-decoder.js'
import type { NameChangeContext } from '../../wallet/eth/decoders/ens-resolver.js'
import type { CodeProvider, ProviderContext, ServedParties } from '../standards/standard-router.js'
import { BTC_WALLET_PROVIDER_ID, ETH_SERIES_WALLET_PROVIDER_ID, ETH_WALLET_PROVIDER_ID, NOSTR_WALLET_PROVIDER_ID } from './builtins.js'
import { rootOf } from './asking-place.js'
import { btcContextOf } from './btc-context.js'
import { paymentsRefundIndexes } from './bitcoin-own-coins.js'
import type { NameChangeBook } from './name-change-book.js'
import type { NameCalls } from './name-call-context.js'
import type { NetReads } from './net-reads.js'
import { confirmAndCipher, confirmAndSign } from './sign-flow.js'
import { memoized, signPlan } from './sign-plan.js'
import type { SignFlowDeps } from './sign-flow.js'
import { siteNonces } from './site-nonces.js'
import type { SiteNonces } from './site-nonces.js'
import { placeTransaction } from './site-transaction.js'
import type { SiteTransactionDeps } from './site-transaction.js'
import { mustBeWanted, openSession, partiesOfCall } from './wallet-session.js'
import type { Session, SessionDeps } from './wallet-session.js'
import type { InstalledCryptos } from './installed-cryptos.js'
import type { WalletService } from './wallet-service.js'

export interface WalletProvidersDeps extends SessionDeps {
  readonly service: Pick<WalletService, 'siteAddress' | 'accountOf' | 'usableLists' | 'ownIndexes'>
  readonly reads: Pick<NetReads, 'eth' | 'transaction'>
  readonly flow: SignFlowDeps
  /** Where a site's own transaction takes its nonce among the payments of its address; the door the payments provide when left out. */
  readonly nonces?: SiteNonces
  /** Where the wallet writes a line the report can show, with no address or amount in it; the console's warning when left out. */
  readonly log?: (message: string) => void
  /** The Crypto the person installed in place of the build's (Ethereum and Nostr), when the registry's active Crypto of the code is one. Left out, the build's answers. */
  readonly cryptos?: Pick<InstalledCryptos, 'cryptoFor'>
  /** The name changes the browser is making, for the one transaction each builds. Left out, the names caller signs nothing. */
  readonly nameChanges?: NameChangeBook
  /** What the sheet reads of a call to a contract a name system's integration declared. Left out, such a call reads as any unknown call does. */
  readonly nameCalls?: NameCalls
}

const WHERE = 'this computer'

const PROVIDER_FIELDS = (id: string, name: string, code: StandardCode): Pick<CodeProvider, 'id' | 'name' | 'where' | 'codes'> => ({ id, name, where: WHERE, codes: [code] })

/** What a refusal of a Crypto is to the page: its own arguments, or a source that cannot answer now. */
function refused (reason: CryptoRefusal): never {
  if (reason === 'bad-arguments' || reason === 'unsupported-operation') throw fail('invalid', 'the request was refused')
  throw fail('unavailable', 'no provider can answer this call now')
}

type Prepared = PreparedOperation & { readonly ok: true }

async function prepared (crypto: CryptoProvider, fn: string, args: readonly unknown[], session: Session): Promise<Prepared> {
  const result = await crypto.prepare({ name: fn, args: args as readonly PlainValue[] }, session.source)
  return result.ok ? result : refused(result.reason)
}

async function finished (crypto: CryptoProvider, fn: string, args: readonly unknown[], carry: PlainValue | undefined, signature: Uint8Array): Promise<PlainValue> {
  const result = await crypto.finish({ name: fn, args: args as readonly PlainValue[] }, carry, signature)
  return result.ok ? result.result : refused(result.reason)
}

const unknownFunction = (): never => { throw fail('invalid', 'not a function of this code') }

const ETH_VERBS: Readonly<Record<string, string>> = { signMessage: 'sign a message', signTypedData: 'sign typed data', signTransaction: 'sign a transaction' }

const NAME_CHANGE_VERB = 'change where one of your names points'

/** What the browser holds for the transaction a names call asks to sign; the call is denied when it asks for anything else or the browser holds nothing. */
function nameChangeOf (deps: WalletProvidersDeps, parties: ServedParties, fn: string, args: readonly unknown[]): NameChangeContext | undefined {
  if (fn === 'getAddresses') return undefined
  const held = fn === 'signTransaction' ? deps.nameChanges?.find(rootOf(parties), args[0]) : undefined
  if (held === undefined) throw fail('denied', 'this call is not allowed')
  return held
}

/** Where a site's transaction, or a member of a series, takes its place among the transactions of its address. */
const placingOf = (deps: WalletProvidersDeps): SiteTransactionDeps =>
  ({ nonces: deps.nonces ?? siteNonces, log: deps.log ?? ((message) => { console.warn(message) }), now: deps.flow.now })

/** The functions of the `series` group of ETH_0_1: a series of transactions the person confirms once. */
const SERIES_FUNCTIONS: ReadonlySet<string> = new Set(['sendSeries', 'seriesStatus', 'seriesCancel'])

/**
 * A series is a site's to ask, or an integration's for its site: the browser's own code (the EthFS node, the payments, the names caller) never asks one.
 * This provider keeps no record of a series yet, so an id is unknown to its caller, and a series that passes the checks below is not sent.
 */
async function seriesCall (deps: WalletProvidersDeps, context: ProviderContext, parties: ServedParties, fn: string, args: readonly unknown[]): Promise<never | boolean | null> {
  if (parties.internal === true) throw fail('denied', 'this call is not allowed')
  if (fn === 'seriesStatus') return null
  if (fn === 'seriesCancel') return false
  const asked = args[0] as { readonly chainId?: unknown, readonly steps?: unknown } | undefined
  if (!Array.isArray(asked?.steps) || asked.steps.length === 0) throw fail('invalid', 'a series needs a transaction')
  if (await deps.reads.eth(context, parties)('chainId', []) !== asked.chainId) throw fail('invalid', 'the series is for another network than the browser uses')
  throw fail('unavailable', 'no provider can answer this call now')
}

function ethProvider (deps: WalletProvidersDeps): CodeProvider {
  const code = 'ETH_0_1'
  return {
    ...PROVIDER_FIELDS(ETH_WALLET_PROVIDER_ID, 'Orivon Ethereum', code),
    async call (_code, fn, args, context) {
      mustBeWanted(context)
      const parties = partiesOfCall(deps, context, code)
      // A series is the EthFS node's alone, and a series and the address it signs from are all the EthFS node asks of the wallet.
      if (parties.caller === ETHFS_PRINCIPAL ? fn !== 'signTransactions' && fn !== 'getAddresses' : fn === 'signTransactions') throw fail('denied', 'this call is not allowed')
      if (SERIES_FUNCTIONS.has(fn)) return await seriesCall(deps, context, parties, fn, args)
      // The names caller asks for the main address and for the signature of the transaction a name change built, and for nothing else:
      // it is refused before the Account is touched when the browser holds no such change for the site.
      const change = parties.caller === NAMES_PRINCIPAL ? nameChangeOf(deps, parties, fn, args) : undefined
      const reads = deps.reads.eth(context, parties)
      if (fn === 'chainId') return await reads('chainId', [])
      // A series is prepared member by member over the same reads, so its members share the chain, the fees and the count the nonces start from.
      const net = fn === 'signTransactions' ? memoized(reads) : reads
      const built = createEthCrypto({ net })
      const crypto = deps.cryptos?.cryptoFor(code, built, context) ?? built
      const verb = change === undefined ? Object.hasOwn(ETH_VERBS, fn) ? ETH_VERBS[fn] : undefined : NAME_CHANGE_VERB
      // The EthFS node asks for the address only to sign a series from it, so an Account that needs setup is told on the tab at that call, as it would be at the signing.
      const use = verb === undefined && fn !== 'signTransactions' && parties.caller !== ETHFS_PRINCIPAL ? 'address' : 'key'
      const session = await openSession(deps, crypto, code, context, use)
      if (fn === 'getAddresses') return [session.text]
      if (fn === 'signTransactions') {
        const place = async (member: readonly unknown[]) => await placeTransaction(placingOf(deps), { session, context, net, args: member, sendsLater: true })
        return await signPlan(deps.flow, { session, context, crypto, transactions: args[0] as readonly unknown[], place })
      }
      if (verb === undefined) return unknownFunction()
      const placed = fn === 'signTransaction'
        ? await placeTransaction(placingOf(deps), { session, context, net, args })
        : undefined
      const asked = placed?.args ?? args
      try {
        const ready = await prepared(crypto, fn, asked, session)
        const nameCall = fn === 'signTransaction' ? deps.nameCalls?.start({ payload: ready.request.payload, caller: parties.caller, signer: session.text }) : undefined
        const signature = await confirmAndSign(deps.flow, {
          session, context, code, verb, request: ready.request, style: 'parts',
          ...(placed === undefined || placed.rows.length === 0 ? {} : { rows: placed.rows }),
          ...(change === undefined ? {} : { eth: { nameChange: change } }),
          ...(nameCall === undefined ? {} : { nameCall })
        })
        const answer = await finished(crypto, fn, asked, ready.carry, signature)
        // A page that left, or a deadline that landed, while the key was used never reads the answer, so nobody will send what was signed.
        if (context.signal.aborted) placed?.unsigned()
        else placed?.signed(answer instanceof Uint8Array ? answer : undefined)
        return answer
      } catch (error) {
        placed?.unsigned()
        throw error
      }
    }
  }
}

const BTC_VERBS: Readonly<Record<string, string>> = { signTransaction: 'sign a Bitcoin payment', signMessage: 'sign a message', signSwapRefund: 'take back the coins of a Lightning payment that did not complete' }

/** The public keys of the Account the caller was given, for the Crypto that builds a payment from them. */
const keysOf = (session: Session) => async (scheme: string, path: string): Promise<Uint8Array | null> => {
  const key = await session.account.accountGetKey(session.address.accountId, { scheme, path }).catch(() => null)
  return key?.ok === true ? key.publicKey : null
}

function btcProvider (deps: WalletProvidersDeps): CodeProvider {
  const code = 'BTC_0_1'
  return {
    ...PROVIDER_FIELDS(BTC_WALLET_PROVIDER_ID, 'Orivon Bitcoin', code),
    async call (_code, fn, args, context) {
      mustBeWanted(context)
      const parties = partiesOfCall(deps, context)
      const getTransaction = deps.reads.transaction(context, parties)
      // The funding transactions are read for this caller alone: the Crypto cannot tell callers apart, and the cap is per site.
      const verb = Object.hasOwn(BTC_VERBS, fn) ? BTC_VERBS[fn] : undefined
      const session = await openSession(deps, createBtcCrypto({ publicKey: async () => null, getTransaction }), code, context, verb === undefined ? 'address' : 'key')
      if (fn === 'getAddresses') return [session.text]
      if (fn === 'getAddressLists') return [...await deps.service.usableLists(code)]
      if (fn === 'swapRefundKey') {
        // The key of the next swap refund, from a chain no address list reaches. Only the browser's own payments ask (the group is browser-only).
        const index = args[0]
        const network = parseFormat(session.address.format)?.network ?? 'mainnet'
        const key = typeof index === 'number' && Number.isSafeInteger(index) && index >= 0 && index <= 0x7fffffff ? await keysOf(session)(ECDSA_SCHEME, swapRefundPath(network, index)) : null
        return key ?? refused('failed')
      }
      // The browser's own payments spend the coins at the addresses the wallet took for the person's own receiving, which no page's call does.
      const refunds = parties.caller === PAYMENTS_PRINCIPAL && parties.internal === true ? paymentsRefundIndexes(deps.service, session.address) : []
      const crypto = createBtcCrypto({ publicKey: keysOf(session), getTransaction, ...(refunds.length === 0 ? {} : { ownIndexes: refunds }) })
      if (fn === 'buildTransaction') {
        const built = await crypto.build(args as readonly PlainValue[], session.source)
        return built.ok ? built.result : refused(built.reason)
      }
      if (verb === undefined) return unknownFunction()
      const ready = await prepared(crypto, fn, args, session)
      const btc = await btcContextOf(session, fn === 'signSwapRefund' ? refundPayScript(ready.request.payload) ?? undefined : undefined, ready.request.ownIndexes)
      mustBeWanted(context)
      const signature = await confirmAndSign(deps.flow, { session, context, code, verb, request: ready.request, style: 'sentences', btc })
      return await finished(crypto, fn, args, ready.carry, signature)
    }
  }
}

/** The NOSTR_0_1 calls that use the key, as against the one that reads the public key. */
const NOSTR_KEY_USES: ReadonlySet<string> = new Set(['signEvent', 'nip44Encrypt', 'nip44Decrypt'])

function nostrProvider (deps: WalletProvidersDeps): CodeProvider {
  const code = 'NOSTR_0_1'
  const builtin = createNostrCrypto()
  return {
    ...PROVIDER_FIELDS(NOSTR_WALLET_PROVIDER_ID, 'Orivon Nostr', code),
    async call (_code, fn, args, context) {
      mustBeWanted(context)
      const crypto = deps.cryptos?.cryptoFor(code, builtin, context) ?? builtin
      const session = await openSession(deps, crypto, code, context, NOSTR_KEY_USES.has(fn) ? 'key' : 'address')
      if (fn === 'getPublicKey') return nostrKeyAnswer(session.publicKey) ?? refused('failed')
      if (fn === 'signEvent') {
        const ready = await prepared(crypto, fn, args, session)
        const signature = await confirmAndSign(deps.flow, { session, context, code, verb: 'sign a Nostr event', request: ready.request, style: 'sentences' })
        return await finished(crypto, fn, args, ready.carry, signature)
      }
      if (fn === 'nip44Encrypt' || fn === 'nip44Decrypt') {
        const operation = { name: fn, args: args as readonly PlainValue[] }
        const cipher = prepareNostrCipher(operation, session.source)
        if (!cipher.ok) return refused(cipher.reason)
        const { request } = cipher
        const factsPayload = nostrCipherFactsPayload(request.direction, request.peerPublicKey, request.payload)
        if (factsPayload === null) return refused('bad-arguments')
        const verb = request.direction === 'encrypt' ? 'encrypt a private message' : 'read a private message'
        const result = await confirmAndCipher(deps.flow, { session, context, code, verb, request, factsPayload, confirmLabel: request.direction === 'encrypt' ? 'Encrypt' : 'Read' })
        const done = finishNostrCipher(operation, result)
        return done.ok ? done.result : refused(done.reason)
      }
      return unknownFunction()
    }
  }
}

/** The three providers, each of which answers only while the registry lists its Crypto as active. */
export function createWalletProviders (deps: WalletProvidersDeps): readonly CodeProvider[] {
  return [ethProvider(deps), btcProvider(deps), nostrProvider(deps)]
}

/**
 * What the browser answers by itself for a wallet code: the `series` group of ETH_0_1, which the router asks of the core's providers alone, so an
 * integration that provides the code never answers it. It is the Ethereum provider's own call, held while that provider is and apart from the order of providers.
 */
export function createWalletCoreProviders (deps: WalletProvidersDeps): readonly CodeProvider[] {
  return [{ ...ethProvider(deps), id: ETH_SERIES_WALLET_PROVIDER_ID, groups: { ETH_0_1: ['series'] } }]
}
