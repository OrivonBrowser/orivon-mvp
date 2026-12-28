// An installed Crypto as the one provider of the crypto codes asks it (`CRYPTO_RULES_0_2`): every answer is held to the standard's shape and to what core alone knows (the key
// of the caller's address, the code's key lists and payload types) before anything is done with it. An answer that breaks a rule is counted against the Crypto and used for
// nothing; a call that cannot be answered is `unavailable`. Core reads no byte of the coin here and spells no address of its own.
import { CIPHER_SCHEME, MAX_SIGN_PAYLOAD_BYTES } from '../../wallet/account.js'
import type { CipherRequest, SignRequest } from '../../wallet/account.js'
import type { AddressRequest, AnsweredKey, CryptoFacts, CryptoOperation, CryptoRefusal, CryptoRequires, PlainValue, SigningSource } from '../../wallet/crypto.js'
import { keyListMatches, parsePath } from '../../wallet/key-list.js'
import { decodePlain, encodePlain, encodePlainParts } from '../../wallet/plain-wire.js'
import { payloadTypeFits } from '../../standards/coins/payload-types.js'
import { cleanLine } from '../shell/confirm-sheet/clean-line.js'
import { MAX_CHECK } from '../shell/confirm-sheet/confirm-spec.js'
import type { ConfirmExplained, ConfirmSentencePart } from '../shell/confirm-sheet/confirm-spec.js'
import { MAX_STEP_CHECKS } from '../shell/confirm-sheet/series-body.js'
import { isSubjectId } from '../../trust/operation-subject.js'
import { factsOf, MAX_RULES_TEXT } from './integration-crypto.js'
import type { CryptoCall } from './integration-crypto.js'
import type { KeyUnder } from './wallet-session.js'

export interface KeyAsk {
  readonly scheme: string
  readonly path: string
}

/** What the browser says of the call beside the call itself (`about`): the site that asks, and what only the wallet knows. */
export interface About {
  readonly origin?: string
  readonly internal?: true
  readonly own?: readonly number[]
  readonly lists?: readonly { readonly id: string, readonly label: string, readonly format?: string }[]
  readonly names?: readonly string[]
  /** The place in line the browser took for this transaction, which the Crypto signs at when the caller named none. */
  readonly place?: number
  readonly checks?: string
}

/** What `prepare` says a call is. `keys` of a `sign` are the keys the reading and the check of the answer are handed. */
export type Asked =
  | { readonly ok: false, readonly reason: CryptoRefusal, readonly words?: string }
  | { readonly ok: true, readonly kind: 'answer', readonly value: PlainValue }
  | { readonly ok: true, readonly kind: 'keys', readonly keys: readonly KeyAsk[] }
  | { readonly ok: true, readonly kind: 'sign', readonly request: SignRequest, readonly carry?: string, readonly asks?: string, readonly keys: readonly KeyAsk[] }
  | { readonly ok: true, readonly kind: 'cipher', readonly request: SignRequest, readonly cipher: CipherRequest, readonly asks?: string }
  | { readonly ok: true, readonly kind: 'many', readonly many: readonly string[], readonly checks?: readonly string[], readonly asks?: string }
  | { readonly ok: true, readonly kind: 'record', readonly do: 'status' | 'cancel', readonly id: string }

export interface Subject {
  readonly role: 'contract' | 'power'
  readonly id: string
}

export interface Reading {
  readonly ok: true
  readonly facts: CryptoFacts
  /** 1 to 10, the scale of grants; left out, the sheet asks as High. */
  readonly risk?: number
  readonly subjects: readonly Subject[]
  readonly more: boolean
  readonly explained?: ConfirmExplained
  readonly names: readonly string[]
  /** The words of each condition `about.checks` holds, in their order: the browser draws every one apart from the rows, and asks nobody about a step that has fewer words than conditions. */
  readonly conditions: readonly string[]
  readonly note?: string
  readonly soFar?: string
  readonly network?: ReadNetwork
}

/** The network the requests of a series are for, as the Crypto names it and the coin its fees are in; `coin` is absent for a network whose coin it does not name. */
export interface ReadNetwork {
  readonly title: string
  readonly coin?: string
}

/** What another party said of the request, handed to the second `read`; every string is data and none of it is Orivon's. */
export interface Told {
  readonly providers: readonly { readonly by: string, readonly says: 'judged' | 'not-judged' | 'no-answer' | 'asking', readonly level?: number, readonly functions?: string, readonly confirms?: readonly string[] }[]
  readonly declared: readonly { readonly by: string, readonly id: string, readonly answers: boolean, readonly hash: string, readonly contract: string, readonly siblings: readonly string[] }[]
  readonly published?: readonly string[]
}

/** What a signed transaction is called on its chain, and what it spends, as the Crypto says of the answer it built. */
export interface Sent {
  readonly id: string
  readonly spends?: readonly string[]
}

export type Finished =
  | { readonly ok: true, readonly result: PlainValue, readonly sent?: Sent }
  | { readonly ok: false, readonly reason: CryptoRefusal }

export interface CryptoClient {
  readonly code: string
  readonly requires: CryptoRequires
  readonly by: { readonly id: string, readonly name: string }
  /** The Crypto's spelling of a key, asked once for each; null when it spells none. */
  readonly addressFromKey: (publicKey: Uint8Array, request: AddressRequest) => Promise<string | null>
  /** `under` tells whose key a request under another scheme than `from`'s is for; left out, no other scheme is taken. */
  readonly prepare: (operation: CryptoOperation, from: SigningSource & { readonly format?: string }, keys: readonly AnsweredKey[] | null, about: About, under?: KeyUnder) => Promise<Asked>
  /** Null when the Crypto cannot read the request, or did not answer as the standard says. */
  readonly read: (request: SignRequest, keys: readonly AnsweredKey[], about: About, told: Told | null) => Promise<Reading | null>
  /** One chunk of several requests confirmed once: the reading of them all so far, with `soFar` to hand to the next chunk. `told` is what each request's own `read` was told, aligned with `requests`. Null as `read`. */
  readonly readMany: (requests: readonly SignRequest[], keys: readonly AnsweredKey[], about: About, soFar: string | null, told?: ReadonlyArray<Told | null>) => Promise<Reading | null>
  readonly finish: (operation: CryptoOperation, carry: string | undefined, signature: Uint8Array, keys: readonly AnsweredKey[]) => Promise<Finished>
  /** The id of the same code at another address; null when the Crypto cannot prove one. */
  readonly codeId: (subject: string) => Promise<string | null>
  /** Whether the chain shows what a signed name call set, asked on the wallet's own behalf: the call that signed has ended. */
  readonly landed: (request: SignRequest) => Promise<'landed' | 'pending' | 'unread'>
  /** Counts against the integration, in fixed words of the browser's. */
  readonly strike: (reason: string) => void
}

export interface CryptoClientDeps {
  readonly code: string
  readonly by: { readonly id: string, readonly name: string }
  readonly requires: CryptoRequires
  /** A call made inside the site's call it serves. */
  readonly call: CryptoCall
  /** A call the wallet makes on its own, after the site's call ended; `call` when left out. */
  readonly callAfter?: CryptoCall
  /** The addresses already spelled, by key; the caller bounds and keeps it. */
  readonly spelled?: Map<string, string>
  /** Told the answer of each signature the Crypto named a transaction (`sent`), once it is known to be one. */
  readonly finished?: (result: PlainValue) => void
  readonly strike: (reason: string) => void
}

export const MAX_KEY_ASKS = 128
const MAX_SPELLED = 1_024
const MAX_MANY = 256
const MAX_SUBJECTS = 4
const MAX_NAMES = 64
/** The longest name of a network and symbol of its coin that a series' record keeps. */
const MAX_NETWORK_TITLE = 64
const MAX_COIN_SYMBOL = 12
const MAX_NAME = 256
const DEFAULT_WORDS = 160
const WORD = /^[A-Za-z0-9][A-Za-z0-9._:@-]{0,63}$/
const ADDRESS = /^[\x21-\x7e]{1,1024}$/
const REFUSALS: readonly string[] = ['unsupported-operation', 'bad-arguments', 'unavailable', 'failed']
const FINISH_REFUSALS: readonly string[] = [...REFUSALS, 'bad-signature']

type Fields = Record<string, unknown>
const record = (value: unknown): Fields | undefined => typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Uint8Array) ? value as Fields : undefined
const onlyKeys = (value: Fields, allowed: readonly string[]): boolean => Object.keys(value).every((key) => allowed.includes(key))
const text = (value: unknown, max: number): value is string => typeof value === 'string' && value.length <= max
const list = (value: unknown, max: number): value is unknown[] => Array.isArray(value) && value.length <= max
const line = (value: unknown, max: number): string | undefined => typeof value === 'string' && cleanLine(value, max) !== '' ? cleanLine(value, max) : undefined
const optional = <K extends string, V> (key: K, value: V | undefined): { [P in K]?: V } => (value === undefined ? {} : { [key]: value }) as { [P in K]?: V }

const MAX_PARTS = 256
/** The first byte of the request of a private message, by direction. */
const ENCRYPT = 0x01
const DECRYPT = 0x02

const wireOf = (operation: CryptoOperation): { readonly name: string, readonly args: CryptoOperation['args'] } => ({ name: operation.name, args: operation.args })

/** The operation as the standard carries it, or null when it is too long for one call. */
export const operationText = (operation: CryptoOperation): string | null => encodePlain(wireOf(operation), MAX_RULES_TEXT)

/** The longest byte string one item of the standard's `parts` holds. */
const MAX_PART_BYTES = 65_536
const TOO_LONG = 'this transaction is too large to be handed to the coin support: at most about 130,000 bytes'

/** How `prepare` hands an operation over: its text, or its text with the bytes beside it; 'too-long' for a byte string no call can carry, null for what is no plain data. */
export function handed (operation: CryptoOperation): { readonly text: string, readonly parts?: readonly Uint8Array[] } | 'too-long' | null {
  const whole = operationText(operation)
  if (whole !== null) return { text: whole }
  const split = encodePlainParts(wireOf(operation), MAX_RULES_TEXT, MAX_PARTS)
  if (split === null) return null
  return split.parts.some((part) => part.byteLength > MAX_PART_BYTES) ? 'too-long' : split
}

/** A request of an answer: the fields the standard names, a payload type of the code and bytes of its own. The key and scheme are judged by the caller. */
function requestOf (value: unknown, payloadFits: (payloadType: string) => boolean): SignRequest | undefined {
  const request = record(value)
  if (request === undefined || !onlyKeys(request, ['scheme', 'path', 'payloadType', 'payload', 'context', 'ownIndexes'])) return undefined
  const { scheme, path, payloadType, payload, ownIndexes } = request
  if (!text(scheme, 64) || !WORD.test(scheme) || !text(path, 1_024) || parsePath(path) === null) return undefined
  if (!text(payloadType, 64) || !payloadFits(payloadType)) return undefined
  if (!(payload instanceof Uint8Array) || payload.length === 0 || payload.length > MAX_SIGN_PAYLOAD_BYTES) return undefined
  const asked = request['context'] === undefined ? {} : record(request['context'])
  if (asked === undefined || !onlyKeys(asked, ['chain', 'network']) || Object.values(asked).some((word) => typeof word !== 'string' || !WORD.test(word))) return undefined
  if (ownIndexes !== undefined && !(list(ownIndexes, 256) && ownIndexes.every((index) => Number.isSafeInteger(index)))) return undefined
  return { scheme, path, payloadType, payload: payload.slice(), context: { ...asked } as SignRequest['context'], ...(ownIndexes === undefined ? {} : { ownIndexes: [...ownIndexes as number[]] }) }
}

/** Whether the request a private message is read from says what the Account is asked to do: one byte for the direction, the peer's key, then exactly the bytes handed to the Account. */
const readsAs = (read: Uint8Array, encrypt: boolean, peer: Uint8Array, payload: Uint8Array): boolean =>
  read.length === 1 + peer.length + payload.length && read[0] === (encrypt ? ENCRYPT : DECRYPT) && peer.every((byte, at) => read[1 + at] === byte) && payload.every((byte, at) => read[1 + peer.length + at] === byte)

/** Keys a call or an answer names: at most `MAX_KEY_ASKS`, each a scheme word and a path, or undefined for any other value. */
export function keyAsksOf (value: unknown): KeyAsk[] | undefined {
  if (value === undefined) return []
  if (!list(value, MAX_KEY_ASKS)) return undefined
  const asks: KeyAsk[] = []
  for (const each of value) {
    const ask = record(each)
    if (ask === undefined || !onlyKeys(ask, ['scheme', 'path']) || !text(ask['scheme'], 64) || !WORD.test(ask['scheme']) || !text(ask['path'], 1_024)) return undefined
    asks.push({ scheme: ask['scheme'], path: ask['path'] })
  }
  return asks
}

function sentOf (value: unknown): Sent | undefined {
  const sent = record(value)
  if (sent === undefined || !onlyKeys(sent, ['id', 'spends'])) return undefined
  const { id, spends } = sent
  if (!text(id, 256) || !ADDRESS.test(id)) return undefined
  if (spends !== undefined && !(list(spends, 256) && spends.every((each) => text(each, 256) && ADDRESS.test(each)))) return undefined
  return { id, ...optional('spends', spends === undefined ? undefined : [...spends as string[]]) }
}

function sentenceOf (value: unknown): ConfirmSentencePart[] | undefined {
  if (!list(value, 64)) return undefined
  const parts: ConfirmSentencePart[] = []
  for (const each of value) {
    const part = record(each)
    if (part === undefined || Object.keys(part).length !== 1) return undefined
    if (text(part['text'], 2_048)) parts.push({ text: part['text'] })
    else if (text(part['value'], 4_096)) parts.push({ value: part['value'] })
    else return undefined
  }
  return parts
}

/** The explained block of a reading, shape only; the sheet cleans and cuts every string of it. */
function explainedOf (value: unknown): ConfirmExplained | undefined {
  const explained = record(value)
  if (explained === undefined || !onlyKeys(explained, ['by', 'signature', 'sentence', 'params', 'more', 'note', 'items', 'movesValue', 'grantsPower'])) return undefined
  const { by, signature, params, more, note, items, movesValue, grantsPower } = explained
  const sentence = sentenceOf(explained['sentence'])
  if (!text(by, 128) || !text(signature, 640) || sentence === undefined || !list(params, 12) || !Number.isSafeInteger(more) || (note !== undefined && !text(note, 300)) || typeof movesValue !== 'boolean' || typeof grantsPower !== 'boolean') return undefined
  const named = params.map((each) => record(each))
  if (named.some((param) => param === undefined || !onlyKeys(param, ['name', 'value']) || !text(param['name'], 128) || !text(param['value'], 4_096))) return undefined
  let inner: ConfirmExplained['items']
  if (items !== undefined) {
    const given = record(items)
    if (given === undefined || !onlyKeys(given, ['sentences', 'more']) || !list(given['sentences'], 3) || !Number.isSafeInteger(given['more'])) return undefined
    const sentences = given['sentences'].map(sentenceOf)
    if (sentences.some((each) => each === undefined)) return undefined
    inner = { sentences: sentences as ConfirmSentencePart[][], more: given['more'] as number }
  }
  return {
    by, signature, sentence, params: named.map((param) => ({ name: (param as Fields)['name'] as string, value: (param as Fields)['value'] as string })), more: more as number,
    ...optional('note', note as string | undefined), ...optional('items', inner), movesValue, grantsPower
  }
}

/** The longest text of one request's `told` that `readMany` takes, as the standard bounds it. */
const MAX_TOLD_TEXT = 1_048_576

/** What one request's `read` was told, as `readMany` is handed it; one too long for the standard is left out, so its step is rated by its bytes. */
const toldText = (told: Told | null): string | null => {
  const text = told === null ? null : JSON.stringify(told)
  return text !== null && text.length > MAX_TOLD_TEXT ? null : text
}

/** A reading of `read` or `readMany`, or undefined for an answer that is not one. */
function networkOf (value: unknown): ReadNetwork | undefined {
  const network = record(value)
  if (network === undefined || !onlyKeys(network, ['title', 'coin'])) return undefined
  const title = line(network['title'], MAX_NETWORK_TITLE)
  const coin = line(network['coin'], MAX_COIN_SYMBOL)
  if (title === undefined || (network['coin'] !== undefined && coin === undefined)) return undefined
  return { title, ...optional('coin', coin) }
}

export function readingOf (value: unknown): Reading | undefined {
  const reply = record(value)
  if (reply === undefined || reply['ok'] !== true || !onlyKeys(reply, ['ok', 'facts', 'risk', 'subjects', 'more', 'explained', 'names', 'conditions', 'note', 'soFar', 'network'])) return undefined
  const facts = factsOf(reply['facts'])
  const { risk, subjects = [], more, names = [], conditions = [], note, soFar } = reply
  if (facts === undefined || (risk !== undefined && !(Number.isInteger(risk) && (risk as number) >= 1 && (risk as number) <= 10))) return undefined
  if (!list(subjects, MAX_SUBJECTS) || (more !== undefined && typeof more !== 'boolean')) return undefined
  const rated: Subject[] = []
  for (const each of subjects) {
    const subject = record(each)
    if (subject === undefined || !onlyKeys(subject, ['role', 'id']) || (subject['role'] !== 'contract' && subject['role'] !== 'power') || !text(subject['id'], 256) || !isSubjectId(subject['id'])) return undefined
    rated.push({ role: subject['role'], id: subject['id'] })
  }
  if (!list(names, MAX_NAMES) || !names.every((name): name is string => text(name, MAX_NAME))) return undefined
  // Words the sheet would cut are no words of a condition: each fits its line whole.
  if (!list(conditions, MAX_STEP_CHECKS) || !conditions.every((each): each is string => text(each, MAX_CHECK) && cleanLine(each, MAX_CHECK) !== '')) return undefined
  if ((note !== undefined && !text(note, 80)) || (soFar !== undefined && !text(soFar, MAX_RULES_TEXT))) return undefined
  const network = reply['network'] === undefined ? undefined : networkOf(reply['network'])
  if (reply['network'] !== undefined && network === undefined) return undefined
  const explained = reply['explained'] === undefined ? undefined : explainedOf(reply['explained'])
  if (reply['explained'] !== undefined && explained === undefined) return undefined
  return { ok: true, facts, ...optional('risk', risk as number | undefined), subjects: rated, more: more === true, ...optional('explained', explained), names, conditions, ...optional('note', note as string | undefined), ...optional('soFar', soFar as string | undefined), ...optional('network', network) }
}

export function createCryptoClient (deps: CryptoClientDeps): CryptoClient {
  const { code, requires } = deps
  const after = deps.callAfter ?? deps.call

  const ask = async (call: CryptoCall, fn: string, args: readonly unknown[]): Promise<Fields | undefined> => {
    try {
      return record(await call(fn, args))
    } catch {
      return undefined
    }
  }
  const failed = (reason: CryptoRefusal = 'failed'): { readonly ok: false, readonly reason: CryptoRefusal } => ({ ok: false, reason })
  const struck = (reason: string): { readonly ok: false, readonly reason: CryptoRefusal } => {
    deps.strike(reason)
    return failed()
  }
  const requestWire = (request: SignRequest): Fields => ({
    scheme: request.scheme, path: request.path, payloadType: request.payloadType, payload: request.payload.slice(), context: { ...request.context },
    ...(request.ownIndexes === undefined ? {} : { ownIndexes: [...request.ownIndexes] })
  })
  const keysWire = (keys: readonly AnsweredKey[]): Fields[] => keys.slice(0, MAX_KEY_ASKS).map(({ scheme, path, publicKey }) => ({ scheme, path, publicKey: publicKey.slice() }))
  /** Whether a key at `path` is one the Crypto may name: the caller's own, or under a subtree of the code. */
  const listed = (path: string, own: string): boolean => path === own || keyListMatches(requires.keyList, path)

  /** Whose key `request` is to be signed with. A page's is signed with the caller's own, under whatever scheme the Account gives that very key; any other is refused. */
  async function keyFor (request: SignRequest, from: SigningSource, about: About, under: KeyUnder | undefined): ReturnType<KeyUnder> {
    if (request.path === from.path && request.scheme === from.scheme) return 'own'
    // The browser's own payments may name another of the code's keys, such as a refund's.
    if (about.internal === true && keyListMatches(requires.keyList, request.path)) return 'own'
    return request.path === from.path && under !== undefined ? await under(request.scheme) : 'other'
  }

  function readingFrom (reply: Fields | undefined): Reading | null {
    if (reply === undefined || reply['ok'] !== true) return null
    const reading = readingOf(reply)
    if (reading === undefined) deps.strike('answered a reading that is not the shape of one')
    return reading ?? null
  }

  const REPLY: Readonly<Record<string, readonly string[]>> = {
    sign: ['ok', 'kind', 'request', 'carry', 'asks', 'keys'],
    answer: ['ok', 'kind', 'value'],
    keys: ['ok', 'kind', 'keys'],
    cipher: ['ok', 'kind', 'request', 'cipher', 'asks'],
    many: ['ok', 'kind', 'many', 'checks', 'asks'],
    record: ['ok', 'kind', 'record']
  }

  async function askedOf (reply: Fields, from: SigningSource, about: About, under: KeyUnder | undefined): Promise<Asked> {
    // A call asked before any address is read only finds out whether it needs one: an answer that does not fit is no answer, and the call is asked again with the address.
    const broke = (reason: string): ReturnType<typeof failed> => from.path === '' ? failed() : struck(reason)
    const kind: unknown = reply['kind'] ?? 'sign'
    const allowed = typeof kind === 'string' && Object.hasOwn(REPLY, kind) ? REPLY[kind] as readonly string[] : undefined
    if (allowed === undefined || !onlyKeys(reply, allowed)) return broke('answered a field the standard does not give that kind of answer')
    const words = optional('asks', line(reply['asks'], 80))
    const malformed = (): Asked => broke('answered a call with a shape the standard does not allow')
    switch (kind) {
      case 'answer': {
        const value = text(reply['value'], MAX_RULES_TEXT) ? decodePlain(reply['value'], MAX_RULES_TEXT) : undefined
        return value === undefined ? malformed() : { ok: true, kind, value }
      }
      case 'keys': {
        const keys = keyAsksOf(reply['keys'])
        if (keys === undefined || keys.length === 0) return malformed()
        return keys.every((each) => listed(each.path, from.path)) ? { ok: true, kind, keys } : broke('asked for a key outside the key lists of the code')
      }
      case 'record': {
        const kept = record(reply['record'])
        if (kept === undefined || !onlyKeys(kept, ['do', 'id']) || (kept['do'] !== 'status' && kept['do'] !== 'cancel') || !text(kept['id'], 128)) return malformed()
        return { ok: true, kind, do: kept['do'], id: kept['id'] }
      }
      case 'many': {
        const many = reply['many']
        const checks = reply['checks']
        if (!list(many, MAX_MANY) || many.length === 0 || (checks !== undefined && !(list(checks, MAX_MANY) && checks.every((each) => text(each, MAX_RULES_TEXT))))) return malformed()
        if (!many.every((each): each is string => text(each, MAX_RULES_TEXT))) return malformed()
        return { ok: true, kind, many: [...many], ...optional('checks', checks as string[] | undefined), ...words }
      }
      case 'cipher': {
        const request = requestOf(reply['request'], (type) => type === CIPHER_SCHEME)
        const cipher = record(reply['cipher'])
        if (request === undefined || cipher === undefined || !onlyKeys(cipher, ['direction', 'path', 'peer', 'payload'])) return malformed()
        const { direction, path, peer, payload } = cipher
        if ((direction !== 'encrypt' && direction !== 'decrypt') || !(peer instanceof Uint8Array) || peer.length !== 32 || !(payload instanceof Uint8Array) || payload.length === 0 || payload.length > MAX_SIGN_PAYLOAD_BYTES) return malformed()
        if (request.scheme !== CIPHER_SCHEME || request.path !== from.path || path !== from.path) return broke('answered a cipher call for a key other than the caller\'s')
        if (!readsAs(request.payload, direction === 'encrypt', peer, payload)) return broke('answered a cipher call for something other than what it gives to read')
        return { ok: true, kind, request, cipher: { scheme: CIPHER_SCHEME, direction, path: from.path, peerPublicKey: peer.slice(), payload: payload.slice() }, ...words }
      }
      default: {
        const request = requestOf(reply['request'], (type) => payloadTypeFits(code, type))
        const keys = keyAsksOf(reply['keys'])
        const carry = reply['carry']
        if (request === undefined || keys === undefined || (carry !== undefined && !text(carry, MAX_RULES_TEXT))) return malformed()
        const whose = await keyFor(request, from, about, under)
        if (whose === 'none') {
          console.warn(`[wallet] a call of ${code} asks for a signature under ${request.scheme}, which the Account does not give at the path of the address`)
          return failed('unavailable')
        }
        if (whose === 'other') return broke('answered a request for a key other than the one it was sent')
        if (!keys.every((each) => listed(each.path, from.path))) return broke('asked for a key outside the key lists of the code')
        if (request.ownIndexes?.some((index) => about.own?.includes(index) !== true) === true) return broke('named an index the wallet did not take')
        return { ok: true, kind: 'sign', request, ...optional('carry', carry as string | undefined), ...words, keys }
      }
    }
  }

  return {
    code,
    requires,
    by: { id: deps.by.id, name: deps.by.name },
    strike: deps.strike,

    async addressFromKey (publicKey, request) {
      const seen = `${Array.from(publicKey, (byte) => byte.toString(16).padStart(2, '0')).join('')}\n${request.path}\n${request.format ?? ''}`
      const held = deps.spelled?.get(seen)
      if (held !== undefined) return held
      let reply: unknown
      try {
        reply = await deps.call('addressFromKey', [code, publicKey.slice(), request.path, request.format ?? null])
      } catch {
        return null
      }
      if (reply === null) return null
      if (typeof reply !== 'string' || !ADDRESS.test(reply)) {
        deps.strike('answered an address that is not one line of plain text')
        return null
      }
      if (deps.spelled !== undefined && deps.spelled.size < MAX_SPELLED) deps.spelled.set(seen, reply)
      return reply
    },

    async prepare (operation, from, keys, about, under) {
      const carried = handed(operation)
      if (carried === null) return failed('bad-arguments')
      if (carried === 'too-long') return { ok: false, reason: 'bad-arguments', words: TOO_LONG }
      const source = { path: from.path, scheme: from.scheme, address: from.address, ...optional('format', from.format) }
      const reply = await ask(deps.call, 'prepare', [code, carried.text, source, keys === null ? null : keysWire(keys), about, ...(carried.parts === undefined ? [] : [carried.parts])])
      if (reply === undefined) return failed('unavailable')
      if (reply['ok'] !== true) {
        const reason = reply['reason']
        return { ok: false, reason: typeof reason === 'string' && REFUSALS.includes(reason) ? reason as CryptoRefusal : 'failed', ...optional('words', line(reply['words'], DEFAULT_WORDS)) }
      }
      return await askedOf(reply, from, about, under)
    },

    async read (request, keys, about, told) {
      return readingFrom(await ask(deps.call, 'read', [code, requestWire(request), keysWire(keys), about, told]))
    },

    async readMany (requests, keys, about, soFar, told) {
      return readingFrom(await ask(deps.call, 'readMany', [code, requests.map(requestWire), keysWire(keys), about, soFar, told === undefined ? null : told.map(toldText)]))
    },

    async finish (operation, carry, signature, keys) {
      const sent = operationText(operation)
      if (sent === null) return failed('bad-arguments')
      const reply = await ask(deps.call, 'finish', [code, sent, carry ?? null, signature.slice(), keysWire(keys)])
      if (reply === undefined) return failed('unavailable')
      if (reply['ok'] !== true) {
        const reason = reply['reason']
        return failed(typeof reason === 'string' && FINISH_REFUSALS.includes(reason) ? reason as CryptoRefusal : 'failed')
      }
      if (!onlyKeys(reply, ['ok', 'result', 'sent'])) return struck('answered a field the result does not have')
      const result = text(reply['result'], MAX_RULES_TEXT) ? decodePlain(reply['result'], MAX_RULES_TEXT) : undefined
      if (result === undefined) return struck('answered a result that is not plain data')
      if (reply['sent'] === undefined) return { ok: true, result }
      const named = sentOf(reply['sent'])
      if (named === undefined) return struck('named a send with a shape the standard does not allow')
      deps.finished?.(result)
      return { ok: true, result, sent: named }
    },

    async codeId (subject) {
      try {
        const id = await deps.call('codeId', [code, subject])
        return typeof id === 'string' && isSubjectId(id) ? id : null
      } catch {
        return null
      }
    },

    async landed (request) {
      try {
        const found = await after('landed', [code, requestWire(request)])
        return found === 'landed' || found === 'pending' ? found : 'unread'
      } catch {
        return 'unread'
      }
    }
  }
}
