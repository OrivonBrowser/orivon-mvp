// The one provider of every crypto code. It knows no function of any coin: the active Crypto's `prepare` says what a call is (an answer, a signature, a cipher, several signatures, a
// kept record, more keys), its `read` says what the person is shown, and its `finish` says whether the Account's answer is the signature. The browser keeps which site asks, the
// grant, the address, the sheet and its press, the asking of the Account, the scores, the log and the strikes. A kind of answer the function's section in the code's module does not
// allow is refused and counted against the Crypto, so a call a site was granted for an address never becomes a signature.
import { fail } from '../../broker/errors.js'
import type { StandardCode } from '../../contracts/index.js'
import { OFFICIAL_MODULES } from '../../standards/official/index.js'
import { indexOnTemplate, parseTemplate } from '../../wallet/key-list.js'
import type { PathTemplate } from '../../wallet/key-list.js'
import { providerNameShown } from '../../trust/provider-name.js'
import type { AnsweredKey, CryptoOperation, PlainValue, SigningSource } from '../../wallet/crypto.js'
import { noteProblem } from '../diagnostics/problem-hook.js'
import { failedSaying } from '../standards/failure-words.js'
import type { CodeProvider, ProviderContext, ServedParties } from '../standards/standard-router.js'
import { finishingBy } from './answer-finish.js'
import { isOwnPayment, isOwnSend, originOf, rootOf } from './asking-place.js'
import { CRYPTO_REQUIRES, ETH_SERIES_WALLET_PROVIDER_ID, walletProviderIdOf } from './builtins.js'
import type { InstalledCryptos } from './installed-cryptos.js'
import type { NetReads } from './net-reads.js'
import type { SendBook } from './send-book.js'
import type { SeriesGrantWatch } from './series-grant.js'
import type { SeriesStore } from './series-store.js'
import type { SignFlowDeps } from './sign-flow.js'
import type { SiteNonces } from './site-nonces.js'
import type { WalletService } from './wallet-service.js'
import { MAX_KEY_ASKS } from './crypto-client.js'
import type { About, Asked, CryptoClient, KeyAsk } from './crypto-client.js'
import { readCryptoRequest } from './crypto-reading.js'
import type { ReadingSources } from './crypto-reading.js'
import { tellNamesChanged } from './name-change-forget.js'
import type { ManyJob } from './sign-many.js'
import { ownSendOf, refuseUnreadPayment, sendChecks } from './own-send-check.js'
import { answered, confirmed, CUT_SHORT, frame } from './sign-flow.js'
import { lineFrom, placingOf, takePlace, Unplaceable } from './places.js'
import type { TakenPlace } from './places.js'
import { keyUnder, mustBeWanted, openSession, partiesOfCall } from './wallet-session.js'
import type { Session, SessionDeps } from './wallet-session.js'

/** How many times `prepare` may be asked again for keys. */
const MAX_KEY_ROUNDS = 2
/** The name of the provider while no Crypto answers its code. */
const UNNAMED_PROVIDER = 'Orivon wallet'
/** What the person is asked to do, in the browser's words, by the kind of the request alone; what the Crypto calls it is drawn among the Crypto's own words. */
const SIGN_VERB = 'sign with your account'
const CIPHER_WORDS = { encrypt: { verb: 'encrypt a private message', confirmLabel: 'Encrypt' }, decrypt: { verb: 'read a private message', confirmLabel: 'Read' } } as const
/** The group whose functions write and read private messages. A page is granted it apart from the group that signs, so the Account is asked for one kind of work in each. */
const MESSAGES_GROUP = 'encrypt'
const REFUSED_LINE = 'wallet: a Crypto refused a request before any sheet, in words of its own'

export interface RecordJob {
  readonly context: ProviderContext
  readonly parties: ServedParties
  readonly do: 'status' | 'cancel'
  readonly id: string
}

export interface WalletProvidersDeps extends SessionDeps, ReadingSources {
  readonly service: Pick<WalletService, 'siteAddress' | 'accountOf' | 'usableLists' | 'ownIndexes' | 'sources'>
  readonly reads: Pick<NetReads, 'eth' | 'transaction' | 'series'>
  readonly flow: SignFlowDeps
  /** Where a site's own transaction takes its nonce among the payments of its address; the door the payments provide when left out. */
  readonly nonces?: SiteNonces
  /** Where the wallet writes a line the report can show, with no address or amount in it; the console's warning when left out. */
  readonly log?: (message: string) => void
  /** The installed Crypto that is the registry's active one for a code. Left out, none answers. */
  readonly cryptos?: Partial<Pick<InstalledCryptos, 'clientFor' | 'nameOf' | 'placesFor'>>
  /** The sends the wallet's own page is making, for the one signature each asks. Left out, a signature asked for the wallet's own send is denied. */
  readonly sends?: SendBook
  /** The records of the series sites send. Left out, a series is unavailable. */
  readonly series?: SeriesStore
  /** The watch of the grant of `group` of ETH_0_1 (`series` when left out, `plan` for a storage plan) that `principal` holds for the site `root`, taken when a series or plan was confirmed and asked before each step is sent. Left out, none is held, and a series or plan stops at its first step. */
  readonly seriesGrants?: (principal: string, root: string, group?: string) => SeriesGrantWatch | null
  /** Signs and sends several requests after one confirmation; left out, such a call is unavailable. */
  readonly many?: (job: ManyJob) => Promise<unknown>
  /** Answers for a series the browser keeps; left out, such a call is unavailable. */
  readonly record?: (job: RecordJob) => Promise<unknown>
}

interface Call {
  readonly code: string
  readonly group: string
  /** The section of the function's group in the code's module. */
  readonly section: string | undefined
  readonly context: ProviderContext
  readonly parties: ServedParties
  readonly crypto: CryptoClient
}

type Sign = Extract<Asked, { readonly kind: 'sign' }>
type Cipher = Extract<Asked, { readonly kind: 'cipher' }>
type Placed = TakenPlace | undefined

const unavailable = (): never => { throw fail('unavailable', 'no provider can answer this call now') }

/** The group and section the code's module puts a function in. */
function placeInCode (code: string, fn: string): { readonly group: string, readonly section: string | undefined } {
  const module = OFFICIAL_MODULES.find((each) => each.code === code)
  const spec = module !== undefined && Object.hasOwn(module.functions, fn) ? module.functions[fn] : undefined
  if (module === undefined || spec === undefined) throw fail('invalid', 'not a function of this code')
  return { group: spec.group, section: module.groups[spec.group]?.section }
}

/** What the Crypto is told of the call. `lists` are read of the Accounts, so a call asked before any Account is goes without them. */
async function aboutOf (deps: WalletProvidersDeps, call: Call, principal: string, withLists: boolean): Promise<About> {
  const { code, parties, section } = call
  const origin = originOf(principal)
  const internal = isOwnPayment(parties)
  // The default list first: a Crypto marks the first one.
  const lists = withLists && section === 'addresses' ? [...await deps.service.usableLists(code)].sort((a, b) => Number(b.isDefault) - Number(a.isDefault)).slice(0, 64) : []
  const own = internal ? deps.service.ownIndexes(code).slice(0, 256) : []
  return {
    ...(origin === undefined ? {} : { origin }),
    ...(internal ? { internal: true as const } : {}),
    ...(own.length === 0 ? {} : { own: [...own] }),
    ...(lists.length === 0 ? {} : { lists: lists.map(({ id, label, format }) => ({ id: id.slice(0, 128), label: label.slice(0, 128), ...(format === undefined ? {} : { format }) })) }),
    ...(parties.names === undefined ? {} : { names: parties.names.slice(0, 64).map((name) => name.slice(0, 256)) })
  }
}

/**
 * `session` as a Crypto reads keys of it in a call that is not the browser's own: a path an address list gives at another index than the caller's is another site's address, or one no site
 * has yet, and its key is left out, as one the Account gives none for.
 */
function withOthersLeftOut (deps: WalletProvidersDeps, call: Call, session: Session): Session {
  if (call.parties.internal === true) return session
  const { path: own, index } = session.address
  let templates: Promise<readonly PathTemplate[]> | undefined
  const templatesOf = async (): Promise<readonly PathTemplate[]> => (await deps.service.sources()).lists.flatMap((list) => {
    const template = list.code === call.code && list.kind === 'derivation' ? parseTemplate(list.pathTemplate) : null
    return template === null ? [] : [template]
  })
  return {
    ...session,
    readKey: async (scheme, path) => {
      if (path !== own && (await (templates ??= templatesOf())).some((template) => (indexOnTemplate(template, path) ?? index) !== index)) return null
      return await session.readKey(scheme, path)
    }
  }
}

const nameOf = (ask: KeyAsk): string => `${ask.scheme}\n${ask.path}`

/** The public keys of `asks`, each asked of the Account once in the call; a key it gives none for is left out. */
async function keysOf (session: Session, context: ProviderContext, asks: Iterable<KeyAsk>): Promise<AnsweredKey[]> {
  const keys: AnsweredKey[] = []
  for (const { scheme, path } of asks) {
    const publicKey = await session.readKey(scheme, path)
    mustBeWanted(context)
    if (publicKey !== null) keys.push({ scheme, path, publicKey })
  }
  return keys
}

/** `prepare`, asked again with every key it has named so far, at most `MAX_KEY_ROUNDS` times more. `asks` are those keys. */
async function prepare (call: Call, session: Session, operation: CryptoOperation, about: About): Promise<{ readonly asked: Exclude<Asked, { readonly kind: 'keys' }>, readonly asks: Map<string, KeyAsk> }> {
  const { crypto, context } = call
  const from = { ...session.source, ...(session.address.format === undefined ? {} : { format: session.address.format }) }
  const asks = new Map<string, KeyAsk>()
  let keys: AnsweredKey[] | null = null
  for (let round = 0; ; round += 1) {
    const asked: Asked = await crypto.prepare(operation, from, keys, about, keyUnder(session))
    mustBeWanted(context)
    if (!asked.ok || asked.kind !== 'keys') return { asked, asks }
    for (const ask of asked.keys) asks.set(nameOf(ask), ask)
    if (round === MAX_KEY_ROUNDS || asks.size > MAX_KEY_ASKS) {
      crypto.strike('asked for keys more often, or for more of them, than the browser gives')
      return unavailable()
    }
    keys = await keysOf(session, context, asks.values())
  }
}

/** A refusal of the Crypto as the page is told it: its own words under its name when it gave some. */
function refused (deps: WalletProvidersDeps, call: Call, asked: Extract<Asked, { readonly ok: false }>): never {
  const invalid = asked.reason === 'bad-arguments' || asked.reason === 'unsupported-operation'
  if (asked.words !== undefined) {
    const say = deps.log ?? ((message: string) => { console.warn(message) })
    say(REFUSED_LINE)
    noteProblem({ area: 'wallet', summary: 'A request a site made of your coin support was refused before anything was shown to you.', code: 'crypto-refused-request', detail: `${call.code}: ${asked.reason}` })
    throw failedSaying(`${providerNameShown(call.crypto.by.name, [])}: ${asked.words}`, invalid ? 'invalid' : 'unavailable')
  }
  if (invalid) throw fail('invalid', 'the request was refused')
  return unavailable()
}

function neverGiven (call: Call): never {
  call.crypto.strike('answered a call with something its function never gives')
  return unavailable()
}

/** Refuses a kind of answer the function's section does not allow, and counts it against the Crypto. */
function allowed (call: Call, ...sections: ReadonlyArray<'addresses' | 'write'>): void {
  if (!sections.some((section) => call.section === section)) neverGiven(call)
}

/** Refuses the use of a key the function's own group does not name: a page granted signatures alone has no message read, and one granted messages alone has nothing signed. */
function usesKey (call: Call, kind: 'sign' | 'cipher'): void {
  if (call.section !== 'account' || (kind === 'cipher') !== (call.group === MESSAGES_GROUP)) neverGiven(call)
}

/** What the Crypto's `finish` names the signed bytes, for the ledger to look them up by. */
interface Sent { id?: string }

async function sign (deps: WalletProvidersDeps, call: Call, session: Session, operation: CryptoOperation, about: About, ready: Sign, asks: Map<string, KeyAsk>, placed: Placed, sent: Sent): Promise<PlainValue> {
  const { code, context, parties, crypto } = call
  const { request } = ready
  for (const ask of ready.keys) asks.set(nameOf(ask), ask)
  const keys = await keysOf(session, context, asks.values())
  // The wallet page's own send is found by its token; what the bytes pay is the Crypto's to say on the sheet.
  const send = ownSendOf(deps, parties, code, operation)
  const checks = sendChecks(deps, send)
  const rows = [...placed?.rows ?? [], ...send?.rows ?? []]
  const reading = await readCryptoRequest(deps.flow, deps, { session, context, crypto, request, keys, about, rows, ...(ready.asks === undefined ? {} : { asks: ready.asks }), ...(checks.cautions === undefined ? {} : { cautions: checks.cautions }) })
  // Only a site's request may be asked unread: over a payment the browser's own rows would say who is paid with nobody having read the bytes.
  if (reading.unread === true && isOwnPayment(parties)) return refuseUnreadPayment(deps, code, crypto.by.name)
  const common = { session, context, code, verb: SIGN_VERB }
  const { spec, place } = await frame(deps.flow, common, reading.facts, reading.risk, reading.score, reading.explained, reading.readBy)
  // The browser's own caller is told the name of the signed bytes, and so is the ledger that holds their place.
  const finish = finishingBy(crypto, operation, ready.carry, keys, 'signature', (as) => {
    sent.id = as.id
    parties.signed?.(as)
  })
  const signed = await confirmed<PlainValue>(deps.flow, {
    session,
    context,
    spec,
    place,
    entry: { kind: 'sign', operation: request.payloadType, scheme: request.scheme, path: request.path, headline: reading.facts.headline, ...(reading.readBy === undefined ? {} : { readBy: reading.readBy.name }) },
    ...(checks.recheck === undefined ? {} : { recheck: checks.recheck }),
    ...(checks.rechecking === undefined ? {} : { rechecking: checks.rechecking }),
    ...(checks.stillHeld === undefined ? {} : { stillHeld: checks.stillHeld }),
    ...(placed === undefined ? {} : { onConfirm: placed.confirmed }),
    act: async (signal) => {
      const result = await session.account.accountOperate(session.address.accountId, request, { serving: context, signal })
      if (!result.ok) return result
      if (signal.aborted) return CUT_SHORT
      const judged = await finish(result.signature)
      return signal.aborted ? CUT_SHORT : answered(deps.flow, session, judged)
    }
  })
  tellNamesChanged(deps.flow.nameChanged, reading.names, async () => await crypto.landed(request))
  return signed
}

/** A private message: the Crypto's request is what is read, its cipher call is what the Account does, and its `finish` turns the Account's bytes into the answer. */
async function cipher (deps: WalletProvidersDeps, call: Call, session: Session, operation: CryptoOperation, about: About, ready: Cipher): Promise<PlainValue> {
  const { code, context, crypto } = call
  const reading = await readCryptoRequest(deps.flow, deps, { session, context, crypto, request: ready.request, keys: [], about, ...(ready.asks === undefined ? {} : { asks: ready.asks }) })
  const common = { session, context, code, ...CIPHER_WORDS[ready.cipher.direction] }
  const { spec, place } = await frame(deps.flow, common, reading.facts, reading.risk, reading.score, undefined, reading.readBy)
  const finish = finishingBy(crypto, operation, undefined, [], 'message')
  return await confirmed<PlainValue>(deps.flow, {
    session,
    context,
    spec,
    place,
    entry: { kind: 'cipher', operation: ready.cipher.direction, scheme: ready.cipher.scheme, path: ready.cipher.path },
    act: async (signal) => {
      const result = await session.account.accountCipher(session.address.accountId, ready.cipher, { serving: context, signal })
      if (!result.ok) return result
      if (signal.aborted) return CUT_SHORT
      const judged = await finish(result.direction === 'encrypt' ? result.ciphertext : result.plaintext)
      return signal.aborted ? CUT_SHORT : answered(deps.flow, session, judged)
    }
  })
}

/** The `from` of a call asked before any address was read. */
const NOBODY: SigningSource = { accountId: '', path: '', scheme: '', address: '' }

/** Whether `value` says something: no empty text or empty list anywhere in it. A Crypto that answers a call with the address it was given has nothing to say before one is read. */
function saysSomething (value: PlainValue): boolean {
  if (typeof value === 'string' || value instanceof Uint8Array) return value.length > 0
  if (Array.isArray(value)) return value.length > 0 && value.every(saysSomething)
  return typeof value !== 'object' || value === null || Object.values(value).every(saysSomething)
}

/**
 * The answer of a call that needs no key, asked of the Crypto before any address is read: the network, a series the browser keeps. No Account is asked anything for one, so
 * a caller with no address, or whose Account needs setup, is answered all the same and shown nothing. Undefined when the Crypto cannot answer it so: the call then goes on with
 * the caller's address. A call that uses a key is never asked this way.
 */
async function answeredWithoutKey (deps: WalletProvidersDeps, call: Call, operation: CryptoOperation): Promise<{ readonly value: unknown } | undefined> {
  if (call.section !== 'addresses' && call.section !== 'write') return undefined
  const asked = await call.crypto.prepare(operation, NOBODY, null, await aboutOf(deps, call, call.parties.caller, false))
  mustBeWanted(call.context)
  if (asked.ok && asked.kind === 'answer' && saysSomething(asked.value)) return { value: asked.value }
  if (asked.ok && asked.kind === 'record') return { value: await kept(deps, call, asked) }
  return undefined
}

/** A record the browser keeps, for the one it is kept for: a call of the code's `write` section alone may ask for one. */
async function kept (deps: WalletProvidersDeps, call: Call, asked: Extract<Asked, { readonly kind: 'record' }>): Promise<unknown> {
  allowed(call, 'write')
  return deps.record === undefined ? unavailable() : await deps.record({ context: call.context, parties: call.parties, do: asked.do, id: asked.id })
}

/**
 * A call that signs may be a transaction with a place in line, which is taken among the payments of its address before the Crypto prepares it. The Crypto says whether it is one, and
 * one that could not is kept until the Crypto has said what the call is, so a request it refuses is told in its own words. A payment's own holds the ledger's turn itself.
 */
async function placeFor (deps: WalletProvidersDeps, call: Call, session: Session, operation: CryptoOperation): Promise<{ readonly placed: Placed, readonly unplaceable?: Unplaceable }> {
  const { code, context, parties } = call
  const serving = call.section === 'account' && !isOwnPayment(parties) ? deps.cryptos?.placesFor?.(code as StandardCode, context) : undefined
  if (serving === undefined) return { placed: undefined }
  const from = { ...session.source, address: session.text, ...(session.address.format === undefined ? {} : { format: session.address.format }) }
  try {
    return { placed: await takePlace(placingOf(deps), { session, context, line: async () => await lineFrom(serving, (signal) => deps.cryptos?.placesFor?.(code as StandardCode, { onBehalfOf: rootOf(parties), signal }), operation, from) }) }
  } catch (error) {
    if (!(error instanceof Unplaceable)) throw error
    return { placed: undefined, unplaceable: error }
  }
}

async function answer (deps: WalletProvidersDeps, code: string, fn: string, args: readonly unknown[], context: ProviderContext): Promise<unknown> {
  mustBeWanted(context)
  const parties = partiesOfCall(deps, context, code)
  const inCode = placeInCode(code, fn)
  const crypto = deps.cryptos?.clientFor?.(code as StandardCode, context)
  if (crypto === undefined) return unavailable()
  const call: Call = { code, ...inCode, context, parties, crypto }
  const operation: CryptoOperation = { name: fn, args: args as readonly PlainValue[] }
  const early = await answeredWithoutKey(deps, call, operation)
  if (early !== undefined) return early.value
  // A plan of storage pays from the site's address, not from that of the integration asking for it.
  const session = withOthersLeftOut(deps, call, await openSession(deps, crypto, code, context, call.section === 'addresses' ? 'address' : 'key', call.group === 'plan' ? { forSite: true } : {}))
  const about = await aboutOf(deps, call, session.principal, true)
  mustBeWanted(context)
  const { placed, unplaceable } = await placeFor(deps, call, session, operation)
  try {
    const { asked, asks } = await prepare(call, session, operation, placed === undefined ? about : { ...about, place: placed.place })
    if (!asked.ok) return refused(deps, call, asked)
    if (asked.kind === 'sign') {
      usesKey(call, 'sign')
      // A transaction that has a place and could not be given one is never signed: another could be signed at the same one.
      if (unplaceable !== undefined) throw unplaceable.reason
      const sent: Sent = {}
      const result = await sign(deps, call, session, operation, about, asked, asks, placed, sent)
      // A page that left, or a deadline that landed, while the key was used never reads the answer, so nobody will send what was signed.
      if (context.signal.aborted) placed?.unsigned()
      else placed?.signed(result instanceof Uint8Array ? result : undefined, sent.id)
      return result
    }
    placed?.unsigned()
    if (asked.kind === 'answer') {
      // A function that uses a key gives its caller what `finish` made of the Account's answer, after a sheet and a press, and nothing else.
      allowed(call, 'addresses', 'write')
      return asked.value
    }
    if (asked.kind === 'record') return await kept(deps, call, asked)
    // Neither is a signature the wallet page's own send could be matched to.
    if (isOwnSend(parties)) throw fail('denied', 'this call is not allowed')
    if (asked.kind === 'cipher') {
      usesKey(call, 'cipher')
      return await cipher(deps, call, session, operation, about, asked)
    }
    allowed(call, 'write')
    if (deps.many === undefined) return unavailable()
    return await deps.many({ session, context, parties, crypto, group: call.group, many: asked.many, checks: asked.checks ?? [], about, ...(asked.asks === undefined ? {} : { asks: asked.asks }) })
  } catch (error) {
    placed?.unsigned()
    throw error
  }
}

const providerOf = (deps: WalletProvidersDeps, code: string, id: string = walletProviderIdOf(code)): CodeProvider => ({
  id,
  // Whoever answers the coin now, by its own name: a Replace changes it with no provider added or taken away.
  get name () { return providerNameShown(deps.cryptos?.nameOf?.(code as StandardCode) ?? UNNAMED_PROVIDER, []) },
  where: 'this computer',
  codes: [code as StandardCode],
  call: async (_code, fn, args, context) => await answer(deps, code, fn, args, context)
})

/** A provider for each code with a coin file, every one of them the same function. */
export const createWalletProviders = (deps: WalletProvidersDeps): readonly CodeProvider[] => Object.keys(CRYPTO_REQUIRES).map((code) => providerOf(deps, code))

/**
 * What the browser answers by itself for a wallet code: the `series` and `plan` groups of ETH_0_1, which the router asks of the core's providers alone, so an integration that
 * provides the code never answers them. It is held while the code's provider is and apart from the order of providers.
 */
export const createWalletCoreProviders = (deps: WalletProvidersDeps): readonly CodeProvider[] => [Object.defineProperty(providerOf(deps, 'ETH_0_1', ETH_SERIES_WALLET_PROVIDER_ID), 'groups', { value: { ETH_0_1: ['series', 'plan'] }, enumerable: true })]
