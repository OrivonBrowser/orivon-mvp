// Reads a call to a contract an integration declared as part of its name system, in the browser's own words. A declaration only picks one of the
// fixed shapes for a function and says which argument is which; the headline, the rows and the chips are written here, and every piece of text
// that comes from the call or from a read is checked, cleaned and cut. The reading keeps what a screening step rates by (`kind`, `contract`,
// `unclaimed`) exactly as the unknown call it replaces, so a declaration never changes the risk. Pure, and imports nothing but noble and its
// siblings, because the main process loads it as a decoder. The wallet prepares the `NameCallContext`.
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import type { NameCallArg, NameCallContract, NameCallFunction, NameCallRead, NameCallShape } from '../../../contracts/integrations.js'
import { decodeArguments, parseSignature, selectorOf } from '../abi-read.js'
import type { AbiType, AbiValue } from '../abi-read.js'
import { readDnsName } from '../dns-name.js'
import { nodeOf } from '../eth-contenthash.js'
import { MAX_NAME_CALL_LINE, quoted, shortAddress, visible } from '../eth-facts.js'
import type { EthReading, FactRow } from '../eth-facts.js'
import { chainName } from '../eth-known.js'
import { wordsOf as contenthashWords } from './contenthash-words.js'
import { landedOf } from './name-call-landed.js'
import { readCallData } from './name-call-read-data.js'

/** What a read the browser made through the person's node found: the bytes it answered with, and whether the node proved them. */
export type NameCallAnswer = { readonly value: Uint8Array, readonly proven: boolean } | 'unread'

/** What only the wallet knows about the call in hand, read for this request alone. Each part is used only when the call proves it fits. */
export interface NameCallContext {
  /** The declared contract the call goes to. */
  readonly entry: NameCallContract
  /** The addresses of the integration's other declared contracts: a name given to one of them, or to the entry itself, moves within the name system. */
  readonly siblings: readonly string[]
  /** The integration's display name and the Web3 Score providers that checked the declaration, for the shell's own "Described by" row: this reader never draws them. */
  readonly integration: string
  readonly providers: readonly string[]
  /** The address that signs the call. */
  readonly signer: string
  /** The code at the contract against the declaration: `proven` (a node proved it matches), `unproven` (it matches, but no node proved it) or `changed` (it no longer does). */
  readonly code: 'proven' | 'unproven' | 'changed'
  /** The answers of the declared function's `now` and `nameOf` reads, as the node's return data; a read the shape needs and the context lacks is `unread`. */
  readonly now?: NameCallAnswer
  readonly nameOf?: NameCallAnswer
  /**
   * The addresses this browser published for the site that asked, each spelled as a contenthash is, read for a new value that is a contenthash and for no other: one that is
   * among them is the site's own, and any other is a value the person has to be sure they control. Left out, none was published or none could be listed, which reads the same.
   */
  readonly published?: readonly string[]
  /**
   * The names the call in progress was made for, as the chain that asked carries them (the name a names function it serves was called with), lower case. A name
   * given only as its hash (`as: 'namehash'`) is shown as one of these when it is a name of the contract's namespace and hashes to the call's hash; none that does
   * leaves the call drawn with the hash alone. Never used for a name given in any other form.
   */
  readonly names?: readonly string[]
}

/** Said, with today's unknown-call sheet, when the contract's code is no longer the code the declaration was checked against. A chip is cut at 64 characters. */
export const NAME_CALL_CODE_CHANGED = 'This contract changed since it was checked: effect unknown'
const NOW_UNREAD = 'The browser could not read what it holds now'
const NAME_NOT_VERIFIED = 'The name this token stands for is not verified'
const REMOVES_RECORD = 'This removes the record'
const REMOVES_POINTER = 'This removes where the name points'
const NOT_PUBLISHED = 'Not published here for this site: make sure you control it'
const PUBLISHED = 'Yes, for this site'
const NEW_VALUE_UNREADABLE = 'The browser cannot read the new value'
const GIVEN_AWAY = 'It will belong to that address: only it can give it back'
const MOVED_IN = 'Until it is made a token, the name is held by that contract'
const NOT_THE_SIGNER = 'That address will be able to change every record of the name'
const REMOVES_MANAGER = 'This removes the manager'
const HELD_ELSEWHERE = 'This name already belongs to another address'
const NAME_NOT_KNOWN = 'The browser cannot tell which name this changes'
/** Said, as the answering integration's own word, when a write gives a name a record of its own on a resolver whose default record the name has been reading. */
export const INHERITED_WORDS = 'Its inherited address and records stop applying once sent'
/** Said, as the answering integration's own word, when the call carries no word on whether the name has a record of its own, or the integration does not say. */
export const MAYBE_INHERITED_WORDS = 'Any inherited address and records stop applying once sent'
/** What the headline calls a name the browser cannot tell. */
const A_NAME = 'a name'

const UNREAD = 'the browser could not read it'
const NOT_VERIFIED = ' (not verified)'
const NONE = 'none'
const ZERO_ADDRESS = `0x${'0'.repeat(40)}`
const NAMESPACE = /^\.[a-z0-9-]{1,63}$/
const NAME_LABELS = /^[a-z0-9_-]{1,32}(?:\.[a-z0-9_-]{1,32})*$/
const LABEL = /^[a-z0-9_-]{1,32}$/
const SIMPLE_KEY = /^[a-z0-9][a-z0-9._-]{0,31}$/
/** The longest name read, the namespace included: a longer one would push the rows after it off the line. */
const MAX_NAME_CHARS = 96
const MAX_HEADLINE_NAME = 40
const MAX_TEXT_SHOWN = 40
const MAX_TOKEN_DIGITS = 20

type Role = NameCallArg['role']
type NameAs = Extract<NameCallArg, { role: 'name' }>['as']
/** The ways of reading a name from what it holds: a hash holds none. */
type ReadAs = Exclude<NameAs, 'namehash'>
type ValueAs = Extract<NameCallArg, { role: 'value' }>['as']

/** The arguments each shape takes: `need` always, `may` or not. */
const LAYOUT: Readonly<Record<NameCallShape, { readonly need: readonly Role[], readonly may: readonly Role[] }>> = {
  'claim-name': { need: ['name'], may: [] },
  'give-name': { need: ['name', 'account'], may: [] },
  'set-record': { need: ['name', 'value'], may: ['key'] },
  'clear-record': { need: ['name'], may: ['key'] },
  'set-manager': { need: ['name', 'account'], may: [] },
  'clear-manager': { need: ['name'], may: [] },
  'set-primary': { need: ['name'], may: [] },
  'clear-primary': { need: [], may: [] },
  'prepare-wrap': { need: ['name'], may: [] },
  wrap: { need: ['name'], may: [] },
  unwrap: { need: ['token'], may: [] }
}

const NAME_RETURNS: ReadonlySet<NameCallRead['returns']> = new Set(['label-bytes32', 'dns-name', 'name-string'])
const RECORD_RETURNS: ReadonlySet<NameCallRead['returns']> = new Set(['address', 'text', 'contenthash', 'bytes32'])

/** What each shape's `now` read is called on the sheet: `Now` for a record, and the shape's own words for the rest. */
const NOW_LABEL: Readonly<Partial<Record<NameCallShape, string>>> = {
  'claim-name': 'Holder now', 'give-name': 'Holder now', 'set-record': 'Now', 'clear-record': 'Now',
  'set-manager': 'Manager now', 'clear-manager': 'Manager now', 'set-primary': 'Shown now', 'clear-primary': 'Shown now'
}

const ANSWER_TYPES: Readonly<Record<NameCallRead['returns'], AbiType>> = {
  address: { kind: 'address' }, text: { kind: 'string' }, contenthash: { kind: 'bytes' }, bytes32: { kind: 'fixed-bytes', size: 32 },
  'label-bytes32': { kind: 'fixed-bytes', size: 32 }, 'dns-name': { kind: 'bytes' }, 'name-string': { kind: 'string' }
}

const sameAddress = (left: string, right: string): boolean => left.toLowerCase() === right.toLowerCase()
const shortName = (name: string): string => name.length > MAX_HEADLINE_NAME ? `${name.slice(0, MAX_HEADLINE_NAME - 3)}...` : name

/** A name inside `namespace`: one or more lower-case ASCII labels and the namespace, and nothing else. */
function wholeName (name: string, namespace: string): string | null {
  if (name.length > MAX_NAME_CHARS || !name.endsWith(namespace) || !NAME_LABELS.test(name.slice(0, -namespace.length))) return null
  return name
}

/** A label as bytes from the left and zeros after, drawn with the namespace. */
function labelName (hex: string, namespace: string): string | null {
  const bytes = hexToBytes(hex.slice(2))
  const end = bytes.indexOf(0)
  const size = end === -1 ? bytes.length : end
  if (bytes.subarray(size).some((byte) => byte !== 0)) return null
  const label = String.fromCharCode(...bytes.subarray(0, size))
  return LABEL.test(label) ? `${label}${namespace}` : null
}

/** Why a name is not read: it is not a name of the namespace, or it cannot be read as a name at all. */
export type NameWhy = 'name-outside' | 'name-unreadable'

function nameFrom (value: AbiValue, as: ReadAs, namespace: string): { readonly name: string } | { readonly why: NameWhy } {
  const read = (name: string | null, why: NameWhy): { readonly name: string } | { readonly why: NameWhy } => name === null ? { why } : { name }
  switch (as) {
    case 'label-bytes32': return read(value.kind === 'fixed-bytes' && value.value.length === 66 ? labelName(value.value, namespace) : null, 'name-unreadable')
    case 'dns-name': {
      const dotted = value.kind === 'bytes' ? readDnsName(value.value) : undefined
      return dotted === undefined ? { why: 'name-unreadable' } : read(wholeName(dotted, namespace), 'name-outside')
    }
    case 'name-string': return value.kind === 'string' ? read(wholeName(value.value, namespace), 'name-outside') : { why: 'name-unreadable' }
  }
}

/** A value as a person reads it: `none` when it is empty, and what it is when it cannot be spelled. */
interface Seen {
  readonly text: string
  readonly empty: boolean
  /** The address a read of kind `address` held. */
  readonly address: string | null
  /** A contenthash that is none of the addresses the browser spells. */
  readonly unspelled: boolean
  /** The address a contenthash spells. */
  readonly content: string | null
}

const emptySeen: Seen = { text: NONE, empty: true, address: null, unspelled: false, content: null }

function valueSeen (value: AbiValue, as: ValueAs, signer: string): Seen | null {
  switch (as) {
    case 'address':
      if (value.kind !== 'address') return null
      return value.value === ZERO_ADDRESS ? { ...emptySeen, address: value.value } : { text: sameAddress(value.value, signer) ? `${value.value} (you)` : value.value, empty: false, address: value.value, unspelled: false, content: null }
    case 'text':
      if (value.kind !== 'string') return null
      return value.value === '' ? emptySeen : { text: quoted(value.value, MAX_TEXT_SHOWN), empty: false, address: null, unspelled: false, content: null }
    case 'contenthash': {
      if (value.kind !== 'bytes') return null
      if (value.value.length === 0) return emptySeen
      const words = contenthashWords(value.value)
      return { text: words.text, empty: false, address: null, unspelled: words.address === null, content: words.address }
    }
    case 'bytes32':
      if (value.kind !== 'fixed-bytes' || value.value.length !== 66) return null
      return /^0x0+$/.test(value.value) ? emptySeen : { text: value.value, empty: false, address: null, unspelled: false, content: null }
  }
}

function nameSeen (value: AbiValue, as: ReadAs, namespace: string): Seen | null {
  const empty = (value.kind === 'fixed-bytes' && /^0x0+$/.test(value.value)) || (value.kind === 'bytes' && value.value.length === 0) || (value.kind === 'string' && value.value === '')
  if (empty) return emptySeen
  const read = nameFrom(value, as, namespace)
  return 'name' in read ? { text: read.name, empty: false, address: null, unspelled: false, content: null } : null
}

/** What a read's answer holds, or null when the read was not made, its bytes are not the strict encoding of its type, or a name in it is not one of the namespace. */
function answerSeen (read: NameCallRead | undefined, answer: NameCallAnswer | undefined, context: NameCallContext): Seen | null {
  if (read === undefined || answer === undefined || answer === 'unread') return null
  const decoded = decodeArguments([ANSWER_TYPES[read.returns]], answer.value)
  const value = decoded.ok ? decoded.values[0] : undefined
  if (value === undefined) return null
  switch (read.returns) {
    case 'address': case 'text': case 'contenthash': case 'bytes32': return valueSeen(value, read.returns, context.signer)
    default: return nameSeen(value, read.returns, context.entry.namespace)
  }
}

/** What the arguments of the call say, each by the part it plays. */
interface Parts {
  /** The name, or null when it was given as a hash that no candidate matches. */
  readonly name: string | null
  /** The hash of a name that is not known, as `0x` and 64 digits. */
  readonly node: string | null
  readonly key: string | null
  readonly account: string | null
  readonly token: bigint | null
  readonly value: { readonly as: ValueAs, readonly seen: Seen } | null
}

function partsOf (fn: NameCallFunction, values: readonly AbiValue[], context: NameCallContext): Parts | NameCallWhy {
  let parts: Parts = { name: null, node: null, key: null, account: null, token: null, value: null }
  for (const [at, arg] of fn.args.entries()) {
    const value = values[at]
    if (value === undefined) return 'not-canonical'
    switch (arg.role) {
      case 'name': {
        if (arg.as === 'namehash') {
          if (value.kind !== 'fixed-bytes' || value.value.length !== 66) return 'name-unreadable'
          const known = (context.names ?? []).find((candidate) => wholeName(candidate, context.entry.namespace) !== null && `0x${bytesToHex(nodeOf(candidate))}` === value.value)
          parts = known === undefined ? { ...parts, node: value.value } : { ...parts, name: known }
          break
        }
        const read = nameFrom(value, arg.as, context.entry.namespace)
        if ('why' in read) return read.why
        parts = { ...parts, name: read.name }
        break
      }
      case 'key':
        if (value.kind !== 'string') return 'not-canonical'
        parts = { ...parts, key: value.value }
        break
      case 'account':
        if (value.kind !== 'address') return 'not-canonical'
        parts = { ...parts, account: value.value }
        break
      case 'token':
        if (value.kind !== 'uint') return 'not-canonical'
        parts = { ...parts, token: value.value }
        break
      case 'value': {
        const seen = valueSeen(value, arg.as, context.signer)
        if (seen === null) return 'not-canonical'
        parts = { ...parts, value: { as: arg.as, seen } }
        break
      }
    }
  }
  return parts
}

/** The kind of answer the `now` read of a shape has to give: an address, a name, or the kind of a record's value. */
function nowFits (shape: NameCallShape, now: NameCallRead): boolean {
  if (shape === 'set-primary' || shape === 'clear-primary') return NAME_RETURNS.has(now.returns)
  return shape === 'set-record' || shape === 'clear-record' ? RECORD_RETURNS.has(now.returns) : now.returns === 'address'
}

/** Whether the arguments of `fn` are the ones its shape takes, each used once, and the read the shape needs is declared and answers in the kind the shape draws. */
function fitsShape (fn: NameCallFunction): boolean {
  const layout = LAYOUT[fn.shape]
  const roles = fn.args.map((arg) => arg.role)
  if (new Set(roles).size !== roles.length || !layout.need.every((role) => roles.includes(role)) || !roles.every((role) => layout.need.includes(role) || layout.may.includes(role))) return false
  if (fn.shape === 'unwrap') return fn.nameOf !== undefined && NAME_RETURNS.has(fn.nameOf.returns)
  return NOW_LABEL[fn.shape] === undefined || (fn.now !== undefined && nowFits(fn.shape, fn.now))
}

interface Match {
  readonly context: NameCallContext
  readonly fn: NameCallFunction
  readonly parts: Parts
  /** The call's arguments as decoded, in the order of the function's signature. */
  readonly values: readonly AbiValue[]
}

/** Why a call to a declared function is not read: it sends coin, its data is not the canonical encoding the declaration describes, or a name in it is not one of the namespace. */
export type NameCallWhy = 'value-sent' | 'not-canonical' | NameWhy

const isMatch = (found: Match | { readonly why: NameCallWhy } | null): found is Match => found !== null && 'fn' in found

/** The declared function `data` calls, with its arguments read, when the call is one the declaration describes whole; why not when it names a declared function and is not read, and null when it names none. */
function matchCall (contract: string, chainId: bigint, data: Uint8Array, value: bigint, context: NameCallContext | undefined): Match | { readonly why: NameCallWhy } | null {
  if (context === undefined || data.length < 4) return null
  const { entry } = context
  if (!Number.isSafeInteger(entry.chainId) || BigInt(entry.chainId) !== chainId || !sameAddress(entry.address, contract) || !NAMESPACE.test(entry.namespace)) return null
  const selector = `0x${bytesToHex(data.subarray(0, 4))}`
  for (const fn of entry.functions) {
    const signature = parseSignature(fn.signature)
    if (!signature.ok || selectorOf(fn.signature) !== selector) continue
    if (value !== 0n) return { why: 'value-sent' }
    if (signature.types.length !== fn.args.length || !fitsShape(fn)) return { why: 'not-canonical' }
    const decoded = decodeArguments(signature.types, data.subarray(4))
    if (!decoded.ok) return { why: 'not-canonical' }
    const parts = partsOf(fn, decoded.values, context)
    return typeof parts === 'string' ? { why: parts } : { context, fn, parts, values: decoded.values }
  }
  return null
}

/** Whether the call is one a declaration describes but the contract's code no longer matches it: the sheet says so, and reads the call as unknown. */
export function nameCallCodeChanged (contract: string, chainId: bigint, data: Uint8Array, value: bigint, context?: NameCallContext): boolean {
  return context?.code === 'changed' && isMatch(matchCall(contract, chainId, data, value, context))
}

/**
 * What the browser asks the node about a call a declaration describes: the call data of the declared `now` and `nameOf` reads, and, for a call that sets or
 * clears a record, whether an answer of `now` is the record the call leaves (`landed`).
 */
export type NameCallPlan =
  | { readonly ok: true, readonly name?: string, readonly now?: Uint8Array, readonly nameOf?: Uint8Array, readonly landed?: (answer: Uint8Array) => boolean }
  | { readonly ok: false, readonly why: NameCallWhy }

/**
 * Whether the call is one the declaration describes whole, and the reads it needs, written from the call's own arguments and the signer. The context's
 * `code` and answers play no part: the plan is made before the node is asked.
 */
export function planNameCall (contract: string, chainId: bigint, data: Uint8Array, value: bigint, context: NameCallContext): NameCallPlan {
  const match = matchCall(contract, chainId, data, value, context)
  if (!isMatch(match)) return { ok: false, why: match === null ? 'not-canonical' : match.why }
  const at = (role: Role): AbiValue | undefined => match.values[match.fn.args.findIndex((arg) => arg.role === role)]
  const parts = { name: at('name'), key: at('key'), token: at('token'), signer: context.signer }
  const now = match.fn.now === undefined ? undefined : readCallData(match.fn.now, parts)
  const nameOf = match.fn.nameOf === undefined ? undefined : readCallData(match.fn.nameOf, parts)
  const landed = landedOf(match.fn, match.values)
  return { ok: true, ...(match.parts.name === null ? {} : { name: match.parts.name }), ...(now === undefined ? {} : { now }), ...(nameOf === undefined ? {} : { nameOf }), ...(landed === undefined ? {} : { landed }) }
}

const digits = (token: bigint): string => token.toString()
const tokenInHeadline = (token: bigint): string => digits(token).length > MAX_TOKEN_DIGITS ? `${digits(token).slice(0, 8)}...${digits(token).slice(-6)}` : digits(token)

/** The key the headline names, only when it is a plain one; any other key is a quoted row and the headline speaks of a record. */
const keyWords = (key: string | null): { readonly named: string | null, readonly row: string | null } =>
  key === null ? { named: null, row: null } : SIMPLE_KEY.test(key) ? { named: visible(key), row: visible(key) } : { named: null, row: quoted(key, MAX_TEXT_SHOWN) }

/**
 * What a call to `contract` says when a declaration describes it, or null for a call the declaration does not describe whole, for one that sends coin,
 * and for one whose contract's code no longer matches (`nameCallCodeChanged` says so). `fee` is the row the transaction's fee goes in. The reading is a
 * `contract-call` of the contract carrying the call's data, as the unknown call it replaces is, so every rating of that call stands.
 */
export function readNameCall (contract: string, chainId: bigint, data: Uint8Array, value: bigint, fee: FactRow, context?: NameCallContext): EthReading | null {
  const match = matchCall(contract, chainId, data, value, context)
  if (!isMatch(match) || match.context.code === 'changed') return null
  const { fn, parts } = match
  const trusted = match.context.code === 'proven'
  const answer = (read: NameCallRead | undefined, from: NameCallAnswer | undefined): { readonly seen: Seen | null, readonly text: string } => {
    const seen = answerSeen(read, from, match.context)
    const proven = from !== undefined && from !== 'unread' && from.proven && trusted
    return { seen, text: seen === null ? UNREAD : `${seen.text}${proven ? '' : NOT_VERIFIED}` }
  }
  const now = answer(fn.now, match.context.now)
  /** Which network and which contract the signature is for lead the rows, as every other reading's network does: a facts line that outgrows its bound drops its last rows, and these are never a fact a sheet may drop. */
  const rows: FactRow[] = [{ label: 'Network', value: chainName(chainId) }, { label: 'Contract', value: contract }]
  /** The rows drawn after the fee: what the browser knows of the call and the bytes do not say. */
  const afterFee: FactRow[] = []
  const warnings: string[] = []
  const name = parts.name ?? A_NAME
  const isYou = (address: string | null): boolean => address !== null && sameAddress(address, match.context.signer)
  const who = (address: string): string => `${shortAddress(address)}${isYou(address) ? ' (you)' : ''}`
  const nowRow = (): void => {
    rows.push({ label: NOW_LABEL[fn.shape] ?? 'Now', value: now.text })
    if (now.seen === null) warnings.push(NOW_UNREAD)
  }
  /** The `Name` row, or the hash and the caution when the call gave the name as a hash that no candidate matches. */
  const nameRow = (): void => {
    if (parts.name !== null) {
      rows.push({ label: 'Name', value: visible(name) })
      return
    }
    rows.push({ label: 'Node', value: parts.node ?? NONE })
    warnings.push(NAME_NOT_KNOWN)
  }
  const recordRow = (key: string | null): void => {
    if (key !== null) rows.push({ label: 'Record', value: key })
  }
  const key = keyWords(parts.key)
  let headline: string
  switch (fn.shape) {
    case 'claim-name':
      headline = `Register ${shortName(name)}`
      nameRow()
      nowRow()
      if (now.seen !== null && now.seen.address !== null && !now.seen.empty && !isYou(now.seen.address)) warnings.push(HELD_ELSEWHERE)
      break
    case 'give-name': {
      const account = parts.account ?? ZERO_ADDRESS
      const inside = [match.context.entry.address, ...match.context.siblings].some((one) => sameAddress(one, account))
      headline = inside ? `Move ${shortName(name)} into ${shortAddress(account)}, a contract of the same name system` : `Give ${shortName(name)} to ${who(account)}`
      nameRow()
      nowRow()
      rows.push({ label: 'To', value: `${account}${isYou(account) ? ' (you)' : ''}` })
      if (inside) warnings.push(MOVED_IN)
      else if (!isYou(account)) warnings.push(GIVEN_AWAY)
      break
    }
    case 'set-record': {
      const next = parts.value?.seen ?? emptySeen
      headline = key.named !== null ? `Change the ${key.named} record of ${shortName(name)}` : key.row !== null ? `Change a record of ${shortName(name)}` : parts.value?.as === 'contenthash' ? `Change where ${shortName(name)} points` : parts.value?.as === 'address' ? `Change the address of ${shortName(name)}` : `Change a record of ${shortName(name)}`
      nameRow()
      recordRow(key.row)
      nowRow()
      rows.push({ label: 'New', value: next.text })
      if (next.empty) warnings.push(parts.value?.as === 'contenthash' && key.row === null ? REMOVES_POINTER : REMOVES_RECORD)
      else if (next.unspelled) warnings.push(NEW_VALUE_UNREADABLE)
      else if (next.content !== null) {
        // The one fact only this browser holds: whether the address is one it published for the site that asks, so that the person tells the site's own from a stranger's.
        if ((match.context.published ?? []).some((one) => one.toLowerCase() === next.content?.toLowerCase())) afterFee.push({ label: 'Published here', value: PUBLISHED })
        else warnings.push(NOT_PUBLISHED)
      }
      break
    }
    case 'clear-record':
      headline = key.named !== null ? `Remove the ${key.named} record of ${shortName(name)}` : `Remove a record of ${shortName(name)}`
      nameRow()
      recordRow(key.row)
      nowRow()
      break
    case 'set-manager': {
      const account = parts.account ?? ZERO_ADDRESS
      headline = `Let ${who(account)} change the records of ${shortName(name)}`
      nameRow()
      nowRow()
      rows.push({ label: 'New manager', value: `${account}${isYou(account) ? ' (you)' : ''}` })
      if (account === ZERO_ADDRESS) warnings.push(REMOVES_MANAGER)
      else if (!isYou(account)) warnings.push(NOT_THE_SIGNER)
      break
    }
    case 'clear-manager':
      headline = `Stop the manager of ${shortName(name)} changing its records`
      nameRow()
      nowRow()
      break
    case 'set-primary':
      headline = `Show ${shortName(name)} as your address's name`
      nameRow()
      nowRow()
      break
    case 'clear-primary':
      headline = 'Stop showing a name for your address'
      nowRow()
      break
    case 'prepare-wrap':
      headline = `Get ${shortName(name)} ready to become a token`
      nameRow()
      break
    case 'wrap':
      headline = `Make ${shortName(name)} a token you hold`
      nameRow()
      break
    case 'unwrap': {
      const token = parts.token ?? 0n
      const stands = answer(fn.nameOf, match.context.nameOf)
      if (stands.seen === null || stands.seen.empty) return null
      headline = `Turn token #${tokenInHeadline(token)} back into ${shortName(stands.seen.text)}`
      rows.push({ label: 'Token', value: `#${digits(token)}` }, { label: 'Name', value: visible(stands.text) })
      if (stands.text.endsWith(NOT_VERIFIED)) warnings.push(NAME_NOT_VERIFIED)
      break
    }
  }
  rows.push(fee, ...afterFee)
  return { kind: 'contract-call', contract, headline, rows, warnings, maxLine: MAX_NAME_CALL_LINE, unclaimed: { data, value } }
}
