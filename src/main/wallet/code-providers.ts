// The providers of ETH_0_1, BTC_0_1 and NOSTR_0_1: the browser's own Cryptos, answering over the Account the caller was
// given. They are the browser's, so the router tells them whom a call serves (`partiesOf`), which no provider it does not
// ship is told. An address call answers the caller's own address; a call that uses a key goes through `sign-flow.ts`.
import { fail } from '../../broker/errors.js'
import { ETHFS_PRINCIPAL, NAMES_PRINCIPAL, PAYMENTS_PRINCIPAL } from '../../broker/policy/principal.js'
import type { StandardCode } from '../../contracts/index.js'
import type { SignRequest } from '../../wallet/account.js'
import type { CoreCrypto, CryptoOperation, CryptoRefusal, PlainValue, PreparedOperation } from '../../wallet/crypto.js'
import { buildCall } from '../../wallet/btc/btc-build-call.js'
import { parseFormat, swapRefundPath } from '../../wallet/btc/btc-format.js'
import { ECDSA_SCHEME } from '../../wallet/btc/btc-paths.js'
import { namedOwnIndexes, namesUnsignedHashType } from '../../wallet/btc/own-inputs.js'
import { HASH_TYPE_REFUSAL_WORDS } from '../../wallet/btc/psbt-inspect.js'
import { refundPayScript } from '../../wallet/btc/swap-refund.js'
import { createSwapRefundCrypto } from '../../wallet/btc/swap-refund-call.js'
import { createNostrCrypto, finishNostrCipher, nostrKeyAnswer, prepareNostrCipher } from '../../wallet/nostr/nostr-crypto.js'
import { nostrCipherFactsPayload } from '../../wallet/nostr/nostr-decoder.js'
import type { NameChangeContext } from '../../wallet/eth/decoders/ens-resolver.js'
import { failedSaying } from '../standards/failure-words.js'
import type { CodeProvider, ProviderContext, ServedParties } from '../standards/standard-router.js'
import { finishing } from './answer-finish.js'
import { activeCrypto } from './active-crypto.js'
import { adaptCoreCrypto } from './builtin-adapter.js'
import { BTC_WALLET_PROVIDER_ID, ETH_SERIES_WALLET_PROVIDER_ID, ETH_WALLET_PROVIDER_ID, NOSTR_WALLET_PROVIDER_ID, builtinCryptoBy } from './builtins.js'
import { isOwnSend, payerOf, rootOf } from './asking-place.js'
import { noteProblem } from '../diagnostics/problem-hook.js'
import { btcContextOf } from './btc-context.js'
import { paymentsRefundIndexes } from './bitcoin-own-coins.js'
import type { NameChangeBook } from './name-change-book.js'
import type { NameCalls } from './name-call-context.js'
import type { NetReads } from './net-reads.js'
import type { SendBook, SendEntry } from './send-book.js'
import { planCall, PLAN_FUNCTIONS } from './plan-call.js'
import { seriesCall } from './series-call.js'
import type { SeriesGrantWatch } from './series-grant.js'
import type { SeriesStore } from './series-store.js'
import { confirmAndCipher, confirmAndSign } from './sign-flow.js'
import { memoized, signPlan } from './sign-plan.js'
import type { SignFlowDeps, SignJob } from './sign-flow.js'
import type { SiteNonces } from './site-nonces.js'
import { placeTransaction, placingOf } from './site-transaction.js'
import { mustBeWanted, openSession, partiesOfCall } from './wallet-session.js'
import type { Session, SessionDeps } from './wallet-session.js'
import type { InstalledCryptos } from './installed-cryptos.js'
import type { WalletService } from './wallet-service.js'

export interface WalletProvidersDeps extends SessionDeps {
  readonly service: Pick<WalletService, 'siteAddress' | 'accountOf' | 'usableLists' | 'ownIndexes'>
  readonly reads: Pick<NetReads, 'eth' | 'transaction' | 'series'>
  readonly flow: SignFlowDeps
  /** Where a site's own transaction takes its nonce among the payments of its address; the door the payments provide when left out. */
  readonly nonces?: SiteNonces
  /** Where the wallet writes a line the report can show, with no address or amount in it; the console's warning when left out. */
  readonly log?: (message: string) => void
  /** The Crypto the person installed in place of the build's (Nostr), or the one that answers for a coin the build ships none of (Ethereum, Bitcoin), when the registry's active Crypto of the code is one. Left out, the build's answers, or none does. */
  readonly cryptos?: Pick<InstalledCryptos, 'cryptoFor'>
  /** The name changes the browser is making, for the one transaction each builds. Left out, the names caller signs nothing. */
  readonly nameChanges?: NameChangeBook
  /** The sends the wallet's own page is making, for the one signature each asks. Left out, a signature asked for the wallet's own send is denied. */
  readonly sends?: SendBook
  /** What the sheet reads of a call to a contract a name system's integration declared. Left out, such a call reads as any unknown call does. */
  readonly nameCalls?: NameCalls
  /** The records of the series sites send. Left out, a series is unavailable. */
  readonly series?: SeriesStore
  /** The watch of the grant of `group` of ETH_0_1 (`series` when left out, `plan` for a storage plan) that `principal` holds for the site `root`, taken when a series or plan was confirmed and asked before each step is sent. Left out, none is held, and a series or plan stops at its first step. */
  readonly seriesGrants?: (principal: string, root: string, group?: string) => SeriesGrantWatch | null
}

const WHERE = 'this computer'

const PROVIDER_FIELDS = (id: string, name: string, code: StandardCode): Pick<CodeProvider, 'id' | 'name' | 'where' | 'codes'> => ({ id, name, where: WHERE, codes: [code] })

/**
 * What a refusal of a Crypto is to the page: its own arguments, or a source that cannot answer now. A hash type the wallet never signs is the second, in the words the router
 * passes on (`../standards/failure-words.ts`), since another provider of the code may sign it.
 */
function refused (reason: CryptoRefusal): never {
  if (reason === 'sighash') throw failedSaying(HASH_TYPE_REFUSAL_WORDS)
  if (reason === 'bad-arguments' || reason === 'unsupported-operation') throw fail('invalid', 'the request was refused')
  throw fail('unavailable', 'no provider can answer this call now')
}

/** The call of the code as the Crypto prepared it and will finish it. */
const operationOf = (fn: string, args: readonly unknown[]): CryptoOperation => ({ name: fn, args: args as readonly PlainValue[] })

type Prepared = PreparedOperation & { readonly ok: true }

/** Refuses a payment before any sheet because an input of the person's names a hash type the wallet never signs. The person is shown nothing for it, so the log and a report say what a page's refused call was. */
function hashTypeRefused (deps: Pick<WalletProvidersDeps, 'log'>): never {
  const say = deps.log ?? ((message: string) => { console.warn(message) })
  say(HASH_TYPE_REFUSED_LINE)
  noteProblem({ area: 'wallet', summary: 'A payment a site asked you to sign was refused before it was shown to you: an input names a hash type this wallet does not sign.', code: 'hash-type-refused', detail: 'an input to sign names a hash type the wallet does not sign' })
  return refused('sighash')
}

async function prepared (crypto: Pick<CoreCrypto, 'prepare'>, fn: string, args: readonly unknown[], session: Session, deps: Pick<WalletProvidersDeps, 'log'>): Promise<Prepared> {
  const result = await crypto.prepare(operationOf(fn, args), session.source)
  if (!result.ok && result.reason === 'sighash') return hashTypeRefused(deps)
  return result.ok ? result : refused(result.reason)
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

const HASH_TYPE_REFUSED_LINE = 'wallet: a transaction was refused before any sheet, because an input to sign names a hash type the wallet does not sign'

const OWN_SEND_MISS = 'wallet: a signature was asked for the wallet page\'s own send and the bytes matched no send the wallet holds, so it was denied'

/**
 * What the send book holds for a signature the payments ask for on behalf of the wallet page's own send, found from the bytes about to be signed; the call is
 * denied, before the Account is used, when it holds nothing. A miss leaves a line in the log and a report note, fixed words with no account, name or amount,
 * because the person is shown nothing for it. A call made for any other root is not an own send and is left as it was.
 */
function ownSendOf (deps: WalletProvidersDeps, parties: ServedParties, code: string, request: SignRequest, owns?: (script: Uint8Array) => boolean): SendEntry | undefined {
  if (!isOwnSend(parties)) return undefined
  const held = deps.sends?.find(payerOf(parties), code, request, owns)
  if (held === undefined) {
    const say = deps.log ?? ((message: string) => { console.warn(message) })
    say(OWN_SEND_MISS)
    noteProblem({ area: 'wallet', summary: 'A send from your wallet was not signed: what was to be signed matched no send your wallet was making.', code: 'own-send-not-held', detail: 'the bytes matched no held send' })
    throw fail('denied', 'this call is not allowed')
  }
  return held
}

/**
 * What an own send adds to the signature job: the caution chips, whether the send is still held (asked again just before the key is used), and for a name the
 * check that reads it again and what the sheet says meanwhile; its rows join the others by the caller.
 */
const sendChecks = (deps: WalletProvidersDeps, send: SendEntry | undefined): Pick<SignJob, 'cautions' | 'recheck' | 'rechecking' | 'stillHeld'> =>
  send === undefined
    ? {}
    : { cautions: send.cautions, stillHeld: () => deps.sends?.holds(send) === true, ...(send.kind === 'name' ? { recheck: send.recheck, ...(send.reading === undefined ? {} : { rechecking: send.reading }) } : {}) }

/** The functions of the `series` group of ETH_0_1: a series of transactions the person confirms once, sent by the browser (`series-call.ts`). */
const SERIES_FUNCTIONS: ReadonlySet<string> = new Set(['sendSeries', 'seriesStatus', 'seriesCancel'])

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
      if (PLAN_FUNCTIONS.has(fn)) return await planCall(deps, context, parties, fn, args)
      // The names caller asks for the main address and for the signature of the transaction a name change built, and for nothing else:
      // it is refused before the Account is touched when the browser holds no such change for the site.
      const change = parties.caller === NAMES_PRINCIPAL ? nameChangeOf(deps, parties, fn, args) : undefined
      const reads = deps.reads.eth(context, parties)
      if (fn === 'chainId') return await reads('chainId', [])
      // A series is prepared member by member over the same reads, so its members share the chain, the fees and the count the nonces start from.
      const net = fn === 'signTransactions' ? memoized(reads) : reads
      const crypto = activeCrypto(deps.cryptos, code, context)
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
        const ready = await prepared(crypto, fn, asked, session, deps)
        const send = ownSendOf(deps, parties, code, ready.request)
        const rows = [...(placed?.rows ?? []), ...(send?.rows ?? [])]
        const nameCall = fn === 'signTransaction' ? deps.nameCalls?.start({ payload: ready.request.payload, caller: parties.caller, signer: session.text }) : undefined
        const answer = await confirmAndSign(deps.flow, {
          session, context, code, verb, request: ready.request, style: 'parts', crypto, finish: finishing(crypto, operationOf(fn, asked), ready, session),
          ...(rows.length === 0 ? {} : { rows }),
          ...(change === undefined ? {} : { eth: { nameChange: change } }),
          ...(nameCall === undefined ? {} : { nameCall }),
          ...(placed === undefined ? {} : { onConfirm: placed.confirmed }),
          ...sendChecks(deps, send)
        })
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

function btcProvider (deps: WalletProvidersDeps): CodeProvider {
  const code = 'BTC_0_1'
  return {
    ...PROVIDER_FIELDS(BTC_WALLET_PROVIDER_ID, 'Orivon Bitcoin', code),
    async call (_code, fn, args, context) {
      mustBeWanted(context)
      const parties = partiesOfCall(deps, context, code)
      // The funding transactions the browser's own build proves its coins with are read for this caller alone: the cap on them is per site (`net-reads.ts`). The Crypto reads the ones a
      // request it prepares needs as its own principal for the site the call serves, which the router meters (`tests/installed-crypto-reads.test.ts`).
      const getTransaction = deps.reads.transaction(context, parties)
      const verb = Object.hasOwn(BTC_VERBS, fn) ? BTC_VERBS[fn] : undefined
      const crypto = activeCrypto(deps.cryptos, code, context)
      const session = await openSession(deps, crypto, code, context, verb === undefined ? 'address' : 'key')
      if (fn === 'getAddresses') return [session.text]
      if (fn === 'getAddressLists') return [...await deps.service.usableLists(code)]
      if (fn === 'swapRefundKey') {
        // The key of the next swap refund, from a chain no address list reaches. Only the browser's own payments ask (the group is browser-only).
        const index = args[0]
        const network = parseFormat(session.address.format)?.network ?? 'mainnet'
        const key = typeof index === 'number' && Number.isSafeInteger(index) && index >= 0 && index <= 0x7fffffff ? await session.readKey(ECDSA_SCHEME, swapRefundPath(network, index)) : null
        return key ?? refused('failed')
      }
      // The browser's own payments spend the coins at the addresses the wallet took for the person's own receiving, which no page's call does.
      const refunds = parties.caller === PAYMENTS_PRINCIPAL && parties.internal === true ? paymentsRefundIndexes(deps.service) : []
      if (fn === 'buildTransaction') {
        const built = await buildCall(args as readonly PlainValue[], session.source, { publicKey: session.readKey, getTransaction, ...(refunds.length === 0 ? {} : { ownIndexes: refunds }) })
        return built.ok ? built.result : refused(built.reason)
      }
      if (verb === undefined) return unknownFunction()
      if (fn === 'signSwapRefund') {
        // A refund is asked at the key of the swap's own chain, which a Crypto's request may not name, so the browser prepares, reads and finishes it itself.
        const refunder = createSwapRefundCrypto({ publicKey: session.readKey })
        const ready = await prepared(refunder, fn, args, session, deps)
        const btc = await btcContextOf(session, refundPayScript(ready.request.payload) ?? undefined, ready.request.ownIndexes)
        mustBeWanted(context)
        const send = ownSendOf(deps, parties, code, ready.request, btc.owns)
        return await confirmAndSign(deps.flow, { session, context, code, verb, request: ready.request, style: 'sentences', finish: finishing(refunder, operationOf(fn, args), ready, session), btc, ...(send === undefined ? {} : { rows: send.rows }), ...sendChecks(deps, send) })
      }
      const made = await prepared(crypto, fn, args, session, deps)
      // The receive indexes a payment spends beside its own are the wallet's to name, never the Crypto's: the ones of the browser's own payments that an input of the request is held by.
      const named = fn === 'signTransaction' ? namedOwnIndexes(made.request.payload, made.request.path, refunds) : []
      const ready: Prepared = named.length === 0 ? made : { ...made, request: { ...made.request, ownIndexes: named } }
      const btc = await btcContextOf(session, undefined, ready.request.ownIndexes)
      mustBeWanted(context)
      // The signer and the judging of an answer would refuse such an input after the sheet; the person is not shown a sheet that can only fail, whichever Crypto built the request.
      if (fn === 'signTransaction' && namesUnsignedHashType(ready.request.payload, btc.owns ?? (() => false))) return hashTypeRefused(deps)
      const send = ownSendOf(deps, parties, code, ready.request, btc.owns)
      return await confirmAndSign(deps.flow, { session, context, code, verb, request: ready.request, style: 'sentences', crypto, finish: finishing(crypto, operationOf(fn, args), ready, session), btc, ...(send === undefined ? {} : { rows: send.rows }), ...sendChecks(deps, send) })
    }
  }
}

/** The NOSTR_0_1 calls that use the key, as against the one that reads the public key. */
const NOSTR_KEY_USES: ReadonlySet<string> = new Set(['signEvent', 'nip44Encrypt', 'nip44Decrypt'])

function nostrProvider (deps: WalletProvidersDeps): CodeProvider {
  const code = 'NOSTR_0_1'
  const builtin = adaptCoreCrypto(createNostrCrypto(), { decode: deps.flow.decode, by: builtinCryptoBy(code), style: 'sentences' })
  return {
    ...PROVIDER_FIELDS(NOSTR_WALLET_PROVIDER_ID, 'Orivon Nostr', code),
    async call (_code, fn, args, context) {
      mustBeWanted(context)
      const crypto = deps.cryptos?.cryptoFor(code, builtin, context) ?? builtin
      const session = await openSession(deps, crypto, code, context, NOSTR_KEY_USES.has(fn) ? 'key' : 'address')
      if (fn === 'getPublicKey') return nostrKeyAnswer(session.publicKey) ?? refused('failed')
      if (fn === 'signEvent') {
        const ready = await prepared(crypto, fn, args, session, deps)
        return await confirmAndSign(deps.flow, { session, context, code, verb: 'sign a Nostr event', request: ready.request, style: 'sentences', crypto, finish: finishing(crypto, operationOf(fn, args), ready, session) })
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
 * What the browser answers by itself for a wallet code: the `series` and `plan` groups of ETH_0_1, which the router asks of the core's providers alone, so an
 * integration that provides the code never answers them. It is the Ethereum provider's own call, held while that provider is and apart from the order of providers.
 */
export function createWalletCoreProviders (deps: WalletProvidersDeps): readonly CodeProvider[] {
  return [{ ...ethProvider(deps), id: ETH_SERIES_WALLET_PROVIDER_ID, groups: { ETH_0_1: ['series', 'plan'] } }]
}
