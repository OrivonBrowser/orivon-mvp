// The money of an installed Crypto as the browser's own payments ask it (group `money` of `CRYPTO_RULES_0_2`): who a typed text pays, what addresses hold, what moves cost, the place
// of a transaction in line, the transaction of a move and what became of it once the browser sent it (`broadcast-signed.ts`). Every answer is held to the standard's shape and bounds before anything uses it: a wrong shape is counted
// against the Crypto, a call that cannot be answered is `unavailable`, and nothing but the Crypto's own words reads as a refusal or as dead. Which nodes answered and whether their reads were
// proven is what the router saw, never what the Crypto says.
import type { AnsweredRead } from '../../standards/call-context.js'
import { MONEY_REFUSALS } from '../../wallet/crypto.js'
import type { CryptoOperation, CryptoRequires, MoneyRefusal, SigningSource } from '../../wallet/crypto.js'
import { keyListMatches } from '../../wallet/key-list.js'
import { decodePlain } from '../../wallet/plain-wire.js'
import { isSubjectId } from '../../trust/operation-subject.js'
import { cleanLine } from '../shell/confirm-sheet/clean-line.js'
import { keyAsksOf, MAX_KEY_ASKS, handed, operationText } from './crypto-client.js'
import type { KeyAsk } from './crypto-client.js'
import { MAX_RULES_TEXT } from './integration-crypto.js'

/** A movement as the standard carries it: amounts in base units as decimal text. */
export type Move =
  | { readonly kind: 'transfer', readonly asset: string, readonly to: string, readonly amount: string }
  | { readonly kind: 'call', readonly to: string, readonly data?: string, readonly value?: string, readonly gas?: string }
  | { readonly kind: 'deposit', readonly to: string, readonly amount: string, readonly memo?: string, readonly feeRate?: string }

/** A movement to price: the planner names no payee, since it knows none. */
export type PricedMove = Move extends infer Each ? Each extends { readonly to: string } ? Omit<Each, 'to'> & { readonly to?: string } : never : never

export type MoneySource = Pick<SigningSource, 'path' | 'scheme' | 'address'> & { readonly format?: string }

/** Where money lies, as a Crypto is told it: the path and the address, and the list's format when it has one. */
export type HeldSource = Pick<MoneySource, 'path' | 'address' | 'format'>

/** What a payment made after others is priced with: the units one of them will have delivered to the sources by then, and how much dearer than now the network is taken to be, in percent. */
export interface LaterPayment {
  readonly arriving: bigint
  readonly margin: number
}

/** A read of a chain node the Crypto made to answer one call. */
export interface NodeRead {
  readonly code: string
  readonly provider: string
  readonly proof: boolean
  readonly proven: boolean
}

/** One call of the Crypto's host; `read` is told each read of a chain node the host made while answering it. */
export type MoneyCall = (fn: string, args: readonly unknown[], read?: (seen: AnsweredRead) => void) => Promise<unknown>

/** `unavailable`: no answer. `failed`: an answer that is not one, or a request the browser cannot make. Neither says anything of the money. */
export type Answer<T> = { readonly ok: true, readonly value: T } | { readonly ok: false, readonly reason: 'unavailable' | 'failed' }

export type Recipient = { readonly ok: true, readonly address: string, readonly id?: string } | { readonly ok: false, readonly words?: string }

export interface Holding {
  readonly asset: string
  readonly units: bigint
  readonly spendable?: bigint
  readonly usd?: string
  /** The Crypto's claim, held to what the router saw: every read asked with proof in the call was proven, and there was one. */
  readonly proven: boolean
}

export interface Holdings {
  readonly holdings: readonly Holding[]
  readonly reads: readonly NodeRead[]
}

/** A refusal of the Crypto. `reason` is `other` when it says none, or one the standard does not name. */
export interface Refused {
  readonly ok: false
  readonly reason: MoneyRefusal
  readonly words?: string
}

/** `most`: the most units the first move can carry from the sources that were named, its network fee paid; absent when none was named, or when the Crypto does not say. */
export type Cost = { readonly ok: true, readonly fee: bigint, readonly reserve: bigint, readonly most?: bigint } | Refused

export interface Place {
  readonly key: string
  /** Left out when the Crypto could not count the line. */
  readonly next?: number
  readonly given?: number
}

export type Built = { readonly ok: true, readonly operation: CryptoOperation, readonly fee?: bigint } | Refused

export interface BuildContext {
  readonly place: number | null
  /** The `spends` of every earlier send that may still be mined. */
  readonly spent: readonly string[]
  /** Keys handed to the Crypto unasked whenever it asks for keys: the receive key of every address the person's money may be at. */
  readonly receive: readonly KeyAsk[]
  /** The Account's public key, or null when it gives none. */
  readonly key: (ask: KeyAsk) => Promise<Uint8Array | null>
}

export interface Looked {
  readonly state: 'none' | 'known' | 'mined' | 'failed' | 'replaced'
  readonly proven: boolean
  readonly have?: number
  readonly need?: number
  /** Set beside `have` on an answer that is not proven when the router saw a proven read among those made for it: what the Crypto leans the rest on. Never the Crypto's claim. */
  readonly partlyProven?: true
  readonly block?: number
  readonly delivered?: bigint
  readonly by?: string
  readonly words?: string
}

export interface CryptoMoney {
  readonly code: string
  readonly by: { readonly id: string, readonly name: string }
  readonly recipient: (asset: string, text: string) => Promise<Answer<Recipient>>
  /** At most 128 sources and 64 assets in one call. */
  readonly holdings: (sources: readonly HeldSource[], assets: readonly string[]) => Promise<Answer<Holdings>>
  /** What `moves` cost, a payee left out where it is not known yet; with `sources`, also the most the first of them can carry from there, now or as a `later` payment. */
  readonly cost: (moves: readonly PricedMove[], sources?: readonly HeldSource[], later?: LaterPayment) => Promise<Answer<Cost>>
  /** The keys a payment of `asset` from `from` is built with, as the Crypto asks for them when it is handed none: what else than the paying address its money lies at. None for a coin that asks for none. */
  readonly payingKeys: (asset: string, from: MoneySource) => Promise<Answer<readonly KeyAsk[]>>
  /** A `null` value is a coin with no numbered place. */
  readonly place: (operation: CryptoOperation, from: MoneySource) => Promise<Answer<Place | null>>
  readonly build: (move: Move, from: MoneySource, context: BuildContext) => Promise<Answer<Built>>
  /** `shownOnly`: only whether a node shows it is asked, and what else may have taken its place is not read; the answer is then never `replaced`. */
  readonly look: (id: string, raw: string, move: Move | null, shownOnly?: boolean) => Promise<Answer<Looked>>
}

export interface CryptoMoneyDeps {
  readonly code: string
  readonly by: { readonly id: string, readonly name: string }
  readonly requires: CryptoRequires
  readonly call: MoneyCall
  /** Counts against the integration, in fixed words of the browser's. */
  readonly strike: (reason: string) => void
}

/** How many times `build` may be asked again for keys. */
const MAX_KEY_ROUNDS = 2
const MAX_SOURCES = 128
const MAX_ASSETS = 64
const MAX_MOVES = 64
const MAX_HOLDINGS = 256
const BUILD_FIELDS: readonly string[] = ['ok', 'kind', 'keys', 'operation', 'fee', 'reason', 'words']
const MAX_PLACE = 2_147_483_647
const UNITS = /^(?:0|[1-9][0-9]{0,95})$/
const USD = /^\d{1,12}(?:\.\d{1,18})?$/
const ADDRESS = /^[\x21-\x7e]{1,1024}$/
const PRINTABLE = /^[\x21-\x7e]{1,256}$/
const STATES: readonly string[] = ['none', 'known', 'mined', 'failed', 'replaced']

type Fields = Record<string, unknown>
const record = (value: unknown): Fields | undefined => typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Uint8Array) ? value as Fields : undefined
const onlyKeys = (value: Fields, allowed: readonly string[]): boolean => Object.keys(value).every((key) => allowed.includes(key))
const optional = <K extends string, V> (key: K, value: V | undefined): { [P in K]?: V } => (value === undefined ? {} : { [key]: value }) as { [P in K]?: V }
const units = (value: unknown): bigint | undefined => typeof value === 'string' && UNITS.test(value) ? BigInt(value) : undefined
const place = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= MAX_PLACE
const wordsOf = (value: unknown): string | undefined => typeof value === 'string' && value.length <= 160 && cleanLine(value, 160) !== '' ? cleanLine(value, 160) : undefined
const heldWire = ({ path, address, format }: HeldSource): Fields => ({ path, address, ...optional('format', format) })
const sourceWire = (from: MoneySource): Fields => ({ path: from.path, scheme: from.scheme, address: from.address, ...optional('format', from.format) })

/** Proven by what the router saw: a read asked with proof, and none of those left unproven. */
const provenBy = (reads: readonly NodeRead[]): boolean => {
  const asked = reads.filter((read) => read.proof)
  return asked.length > 0 && asked.every((read) => read.proven)
}

export function createCryptoMoney (deps: CryptoMoneyDeps): CryptoMoney {
  const { code, requires } = deps
  const unavailable = { ok: false, reason: 'unavailable' } as const
  const failed = { ok: false, reason: 'failed' } as const
  const struck = (reason: string): typeof failed => {
    deps.strike(reason)
    return failed
  }
  const malformed = (fn: string): typeof failed => struck(`answered ${fn} with a shape the standard does not allow`)

  /** The answer and the chain reads made for it, or undefined when the call was not answered. */
  async function ask (fn: string, args: readonly unknown[]): Promise<{ readonly reply: unknown, readonly reads: readonly NodeRead[] } | undefined> {
    const reads: NodeRead[] = []
    try {
      const reply = await deps.call(fn, args, ({ code: read, provider, proof, proven }) => { reads.push({ code: read, provider, proof, proven }) })
      return { reply, reads }
    } catch {
      return undefined
    }
  }

  /** The reply as a record of only the fields `allowed`, or a strike. */
  async function answer (fn: string, args: readonly unknown[], allowed: readonly string[]): Promise<Answer<{ readonly reply: Fields, readonly reads: readonly NodeRead[] }>> {
    const given = await ask(fn, args)
    if (given === undefined) return unavailable
    const reply = record(given.reply)
    return reply === undefined || !onlyKeys(reply, allowed) ? malformed(fn) : { ok: true, value: { reply, reads: given.reads } }
  }

  /** An `ok: false` of a reply: the Crypto's own refusal, with its words when it gave some. */
  const refusal = (reply: Fields): Answer<{ readonly ok: false, readonly words?: string }> => ({ ok: true, value: { ok: false, ...optional('words', wordsOf(reply['words'])) } })

  /** The same of a payment that cannot be priced or built, with why. */
  const refusedPayment = (reply: Fields): Answer<Refused> => ({ ok: true, value: { ok: false, reason: MONEY_REFUSALS.find((each) => each === reply['reason']) ?? 'other', ...optional('words', wordsOf(reply['words'])) } })

  /** The keys a reply of `build` asks for, held to the lists of the code, or a strike. */
  const asked = (reply: Fields, from: MoneySource): Answer<readonly KeyAsk[]> => {
    const keys = keyAsksOf(reply['keys'])
    if (keys === undefined || keys.length === 0) return malformed('build')
    if (!keys.every((each) => each.path === from.path || keyListMatches(requires.keyList, each.path))) return struck('asked for a key outside the key lists of the code')
    return { ok: true, value: keys }
  }

  return {
    code,
    by: { id: deps.by.id, name: deps.by.name },

    async recipient (asset, text) {
      if (text.length > 1_024) return failed
      const got = await answer('recipient', [code, asset, text], ['ok', 'address', 'id', 'words'])
      if (!got.ok) return got
      const { reply } = got.value
      if (reply['ok'] === false) return refusal(reply)
      const { address, id } = reply
      if (reply['ok'] !== true || typeof address !== 'string' || !ADDRESS.test(address) || (id !== undefined && !(typeof id === 'string' && isSubjectId(id)))) return malformed('recipient')
      return { ok: true, value: { ok: true, address, ...optional('id', id as string | undefined) } }
    },

    async holdings (sources, assets) {
      if (sources.length > MAX_SOURCES || assets.length > MAX_ASSETS) return failed
      const given = await ask('holdings', [code, sources.map(heldWire), [...assets]])
      if (given === undefined) return unavailable
      const { reply, reads } = given
      if (!Array.isArray(reply) || reply.length > MAX_HOLDINGS) return malformed('holdings')
      const proven = provenBy(reads)
      const seen = new Set<string>()
      const holdings: Holding[] = []
      for (const each of reply as unknown[]) {
        const row = record(each)
        if (row === undefined || !onlyKeys(row, ['asset', 'units', 'spendable', 'usd', 'proven'])) return malformed('holdings')
        const { asset, usd } = row
        const held = units(row['units'])
        const spendable = row['spendable'] === undefined ? undefined : units(row['spendable'])
        if (typeof asset !== 'string' || !assets.includes(asset) || seen.has(asset) || held === undefined || typeof row['proven'] !== 'boolean') return malformed('holdings')
        if (row['spendable'] !== undefined && (spendable === undefined || spendable > held)) return malformed('holdings')
        if (usd !== undefined && !(typeof usd === 'string' && USD.test(usd))) return malformed('holdings')
        seen.add(asset)
        holdings.push({ asset, units: held, ...optional('spendable', spendable), ...optional('usd', usd as string | undefined), proven: row['proven'] && proven })
      }
      return { ok: true, value: { holdings, reads } }
    },

    async cost (moves, sources, later) {
      if (moves.length === 0 || moves.length > MAX_MOVES || (sources !== undefined && sources.length > MAX_SOURCES)) return failed
      const held = sources === undefined ? [] : [sources.map(heldWire), ...(later === undefined ? [] : [{ arriving: later.arriving.toString(), margin: later.margin }])]
      const got = await answer('cost', [code, moves.map((move) => ({ ...move })), ...held], ['ok', 'fee', 'reserve', 'most', 'reason', 'words'])
      if (!got.ok) return got
      const { reply } = got.value
      if (reply['ok'] === false) return refusedPayment(reply)
      const fee = units(reply['fee'])
      const reserve = units(reply['reserve'])
      const most = reply['most'] === undefined ? undefined : units(reply['most'])
      if (reply['ok'] !== true || fee === undefined || reserve === undefined || (reply['most'] !== undefined && (most === undefined || sources === undefined))) return malformed('cost')
      return { ok: true, value: { ok: true, fee, reserve, ...optional('most', most) } }
    },

    async payingKeys (asset, from) {
      // The least payment there is, to the paying address itself: a Crypto that builds from more keys than it was handed asks for them, and nothing is made of any other answer.
      const got = await answer('build', [code, { kind: 'transfer', asset, to: from.address, amount: '1' }, sourceWire(from), null, [], null], BUILD_FIELDS)
      if (!got.ok) return got
      const { reply } = got.value
      return reply['ok'] === true && reply['kind'] === 'keys' ? asked(reply, from) : { ok: true, value: [] }
    },

    async place (operation, from) {
      const sent = operationText(operation)
      // An operation too long for any call has no place to find, and `prepare` is what says it is too large.
      if (sent === null) return handed(operation) === 'too-long' ? { ok: true, value: null } : failed
      const given = await ask('place', [code, sent, sourceWire(from)])
      if (given === undefined) return unavailable
      if (given.reply === null) return { ok: true, value: null }
      const reply = record(given.reply)
      if (reply === undefined || !onlyKeys(reply, ['key', 'next', 'given'])) return malformed('place')
      const { key, next, given: named } = reply
      if (typeof key !== 'string' || !PRINTABLE.test(key) || (next !== undefined && !place(next)) || (named !== undefined && !place(named))) return malformed('place')
      return { ok: true, value: { key, ...optional('next', next as number | undefined), ...optional('given', named as number | undefined) } }
    },

    async build (move, from, context) {
      const source = sourceWire(from)
      const spent = [...context.spent]
      if (spent.length > 256) return failed
      const wantedKeys = new Map<string, KeyAsk>()
      let keys: { scheme: string, path: string, publicKey: Uint8Array }[] | null = null
      for (let round = 0; ; round += 1) {
        const got = await answer('build', [code, { ...move }, source, context.place, spent, keys], BUILD_FIELDS)
        if (!got.ok) return got
        const { reply } = got.value
        if (reply['ok'] === false) return refusedPayment(reply)
        if (reply['ok'] !== true) return malformed('build')
        if (reply['kind'] === 'keys') {
          const more = asked(reply, from)
          if (!more.ok) return more
          for (const each of more.value) wantedKeys.set(`${each.scheme}\n${each.path}`, each)
          if (round === MAX_KEY_ROUNDS || wantedKeys.size > MAX_KEY_ASKS) return struck('asked for keys more often, or for more of them, than the browser gives')
          const wanted = new Map(wantedKeys)
          for (const each of context.receive) {
            if (wanted.size === MAX_KEY_ASKS) break
            wanted.set(`${each.scheme}\n${each.path}`, each)
          }
          keys = []
          for (const { scheme, path } of wanted.values()) {
            const publicKey = await context.key({ scheme, path })
            if (publicKey !== null) keys.push({ scheme, path, publicKey: publicKey.slice() })
          }
          continue
        }
        const operation = typeof reply['operation'] === 'string' && reply['operation'].length <= MAX_RULES_TEXT ? record(decodePlain(reply['operation'], MAX_RULES_TEXT)) : undefined
        const fee = reply['fee'] === undefined ? undefined : units(reply['fee'])
        if (reply['kind'] !== undefined || operation === undefined || typeof operation['name'] !== 'string' || !Array.isArray(operation['args']) || (reply['fee'] !== undefined && fee === undefined)) return malformed('build')
        return { ok: true, value: { ok: true, operation: { name: operation['name'], args: operation['args'] as CryptoOperation['args'] }, ...optional('fee', fee) } }
      }
    },

    async look (id, raw, move, shownOnly = false) {
      const got = await answer('look', [code, id, raw, move === null ? null : { ...move }, shownOnly ? true : null], ['state', 'proven', 'have', 'need', 'block', 'delivered', 'by', 'words'])
      if (!got.ok) return got
      const { reply, reads } = got.value
      const { state, proven, have, need, block, by } = reply
      const delivered = reply['delivered'] === undefined ? undefined : units(reply['delivered'])
      if (typeof state !== 'string' || !STATES.includes(state) || typeof proven !== 'boolean' || (shownOnly && state === 'replaced')) return malformed('look')
      if ((have !== undefined && !place(have)) || (need !== undefined && !place(need)) || (block !== undefined && !(Number.isSafeInteger(block) && (block as number) >= 0))) return malformed('look')
      if ((reply['delivered'] !== undefined && delivered === undefined) || (by !== undefined && !(typeof by === 'string' && PRINTABLE.test(by)))) return malformed('look')
      // Beside `none`, `by` says only that the payment asked about spent its own coin.
      if (state === 'none' && by !== undefined && by !== id) return malformed('look')
      return {
        ok: true,
        value: {
          state: state as Looked['state'], proven: proven && provenBy(reads), ...optional('have', have as number | undefined),
          ...(have !== undefined && !(proven && provenBy(reads)) && reads.some((read) => read.proof && read.proven) ? { partlyProven: true as const } : {}), ...optional('need', need as number | undefined),
          ...optional('block', block as number | undefined), ...optional('delivered', delivered), ...optional('by', by as string | undefined), ...optional('words', wordsOf(reply['words']))
        }
      }
    }
  }
}
