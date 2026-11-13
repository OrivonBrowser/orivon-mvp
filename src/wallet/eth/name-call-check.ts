// The checks that bound what a name system's declaration of its contracts may claim, made without the network and the same at install
// and on the signing sheet. A declaration is untrusted JSON, so nothing here relies on the types it was written against: every field
// is tested, an unknown key refuses, and any error refuses. Noble only. See README.md's Design notes for what each check is for.
import type { NameCallContract, NameCallShape } from '../../contracts/index.js'
import { parseSignature, selectorOf, typeText } from './abi-read.js'
import type { AbiType } from './abi-read.js'
import { isClaimedSelector, isPinnedContract } from './claimed-selectors.js'

/** What the install and the sheet both bound a declaration by. */
export const NAME_CALL_LIMITS = { contracts: 4, functionsPerContract: 16 } as const

export type NameCallRefusal =
  | 'malformed' | 'too-many-contracts' | 'too-many-functions' | 'no-functions' | 'duplicate-contract'
  | 'unsupported-chain' | 'bad-address' | 'bad-code-hash' | 'bad-implementation'
  | 'pinned-contract' | 'claimed-by-another' | 'namespace-wildcard' | 'namespace-not-served' | 'namespace-not-ascii'
  | 'signature-not-canonical' | 'claimed-selector' | 'duplicate-selector'
  | 'arg-without-role' | 'extra-arg' | 'role-used-twice' | 'role-type' | 'namehash-name'
  | 'unknown-shape' | 'shape-misfit' | 'read-missing' | 'read-unneeded' | 'read-misfit' | 'read-not-canonical'

export type NameCallCheck =
  | { readonly ok: true }
  | { readonly ok: false, readonly reason: NameCallRefusal, readonly contract?: number, readonly function?: number, readonly by?: string }

/** A contract another installed integration declared. */
export interface ClaimedContract {
  readonly chainId: number
  readonly address: string
  /** The integration's id. */
  readonly by: string
}

interface Where { readonly contract?: number, readonly function?: number, readonly by?: string }

class Refused extends Error {
  constructor (readonly reason: NameCallRefusal, readonly where: Where = {}) { super(reason) }
}

function refuse (reason: NameCallRefusal, where?: Where): never {
  throw new Refused(reason, where)
}

type Json = Record<string, unknown>
type Role = 'name' | 'key' | 'account' | 'token' | 'value'
type Ref = 'name' | 'key' | 'signer' | 'token'

const ADDRESS = /^0x[0-9a-f]{40}$/
const CODE_HASH = /^0x[0-9a-f]{64}$/
const NAMESPACE = /^\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/
const ROLES: readonly Role[] = ['name', 'key', 'account', 'token', 'value']
/** The ABI type each way of reading a name or a value needs. */
const NAME_TYPE: Readonly<Record<string, string>> = { 'label-bytes32': 'bytes32', 'dns-name': 'bytes', 'name-string': 'string' }
const VALUE_TYPE: Readonly<Record<string, string>> = { address: 'address', text: 'string', contenthash: 'bytes', bytes32: 'bytes32' }
const FIXED_TYPE: Readonly<Record<string, string>> = { key: 'string', account: 'address', token: 'uint256' }
const NAMEHASH_SPELLINGS: readonly unknown[] = ['namehash', 'node']
const NAME_KINDS = Object.keys(NAME_TYPE)
const VALUE_KINDS = Object.keys(VALUE_TYPE)
const REF_TYPE: Readonly<Record<string, string>> = { key: 'string', signer: 'address', token: 'uint256' }

/** The roles a shape takes. `key` is optional on the two shapes that name a record. */
const SHAPE_ROLES: Readonly<Record<NameCallShape, readonly Role[]>> = {
  'claim-name': ['name'], 'give-name': ['name', 'account'], 'set-record': ['name', 'value'], 'clear-record': ['name'],
  'set-manager': ['name', 'account'], 'clear-manager': ['name'], 'set-primary': ['name'], 'clear-primary': [],
  'prepare-wrap': ['name'], wrap: ['name'], unwrap: ['token']
}
const OPTIONAL_KEY: ReadonlySet<string> = new Set(['set-record', 'clear-record'])

interface ReadRule { readonly refs: readonly Ref[], readonly returns: readonly string[] }
interface Given { readonly type: string, readonly as?: string }

/** The read a shape needs of the browser, as the arguments it passes and the kinds it may answer; `value` is the value argument of the function. */
function readRule (shape: string, roles: ReadonlyMap<Role, Given>): { readonly now?: ReadRule, readonly nameOf?: ReadRule } {
  const record: Ref[] = roles.has('key') ? ['name', 'key'] : ['name']
  switch (shape) {
    case 'claim-name': case 'give-name': case 'set-manager': case 'clear-manager': return { now: { refs: ['name'], returns: ['address'] } }
    case 'set-record': return { now: { refs: record, returns: [roles.get('value')?.as ?? ''] } }
    case 'clear-record': return { now: { refs: record, returns: VALUE_KINDS } }
    case 'set-primary': case 'clear-primary': return { now: { refs: ['signer'], returns: NAME_KINDS } }
    case 'unwrap': return { nameOf: { refs: ['token'], returns: NAME_KINDS } }
    default: return {}
  }
}

/** An entry of a table written here, never one a key like `constructor` finds on the object's prototype. */
const own = (table: Readonly<Record<string, string>>, key: unknown): string | undefined => typeof key === 'string' && Object.hasOwn(table, key) ? table[key] : undefined

const isRecord = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)

function onlyKeys (value: Json, required: readonly string[], optional: readonly string[] = []): void {
  const keys = Object.keys(value)
  if (keys.some((key) => !required.includes(key) && !optional.includes(key)) || required.some((key) => !keys.includes(key))) refuse('malformed')
}

function kindOf (type: AbiType): string {
  switch (type.kind) {
    case 'address': case 'string': case 'bytes': return type.kind
    case 'fixed-bytes': return type.size === 32 ? 'bytes32' : 'other'
    case 'uint': return type.bits === 256 ? 'uint256' : 'other'
    default: return 'other'
  }
}

/** The types of a canonical signature, or the reason it is not one: what is written back from its types is the text it was read from. */
function typesOf (signature: unknown): readonly AbiType[] | undefined {
  if (typeof signature !== 'string') return undefined
  const parsed = parseSignature(signature)
  return parsed.ok && `${parsed.name}(${parsed.types.map(typeText).join(',')})` === signature ? parsed.types : undefined
}

/** The part one argument plays, and the type its bytes must have for the browser to read them as that part. */
function given (arg: unknown, type: AbiType): { readonly role: Role, readonly given: Given } {
  if (!isRecord(arg) || !ROLES.includes(arg.role as Role)) return refuse('arg-without-role')
  const role = arg.role as Role
  const reads = role === 'name' || role === 'value'
  onlyKeys(arg, ['role'], reads ? ['as'] : [])
  let expected = FIXED_TYPE[role]
  if (role === 'name') {
    if (NAMEHASH_SPELLINGS.includes(arg.as)) refuse('namehash-name')
    expected = own(NAME_TYPE, arg.as)
  } else if (role === 'value') {
    expected = own(VALUE_TYPE, arg.as)
  }
  if (expected === undefined || kindOf(type) !== expected) return refuse('role-type')
  return { role, given: { type: expected, ...(reads ? { as: arg.as as string } : {}) } }
}

function checkRead (read: unknown, rule: ReadRule, roles: ReadonlyMap<Role, Given>): void {
  if (!isRecord(read)) return refuse('read-misfit')
  onlyKeys(read, ['signature', 'args', 'returns'])
  const types = typesOf(read.signature)
  if (types === undefined) return refuse('read-not-canonical')
  const refs = read.args
  if (!Array.isArray(refs) || refs.length !== types.length || new Set(refs).size !== refs.length) return refuse('read-misfit')
  if (refs.length !== rule.refs.length || !rule.refs.every((ref) => refs.includes(ref))) return refuse('read-misfit')
  refs.forEach((ref, at) => {
    const expected = ref === 'name' ? roles.get('name')?.type : own(REF_TYPE, ref)
    if (expected === undefined || kindOf(types[at] as AbiType) !== expected) refuse('read-misfit')
  })
  if (typeof read.returns !== 'string' || !rule.returns.includes(read.returns)) refuse('read-misfit')
}

function checkFunction (declared: unknown): string {
  if (!isRecord(declared)) return refuse('malformed')
  onlyKeys(declared, ['signature', 'shape', 'args'], ['now', 'nameOf'])
  const types = typesOf(declared.signature)
  if (types === undefined) return refuse('signature-not-canonical')
  const selector = selectorOf(declared.signature as string)
  if (isClaimedSelector(selector)) refuse('claimed-selector')
  if (!Array.isArray(declared.args)) refuse('malformed')
  const args = declared.args as unknown[]
  const roles = new Map<Role, Given>()
  types.forEach((type, at) => {
    const part = given(args[at], type)
    if (roles.has(part.role)) refuse('role-used-twice')
    roles.set(part.role, part.given)
  })
  if (args.length > types.length) refuse('extra-arg')
  const shape = declared.shape
  if (typeof shape !== 'string' || !Object.hasOwn(SHAPE_ROLES, shape)) return refuse('unknown-shape')
  const takes: readonly Role[] = [...SHAPE_ROLES[shape as NameCallShape], ...(OPTIONAL_KEY.has(shape) ? ['key' as const] : [])]
  const required = SHAPE_ROLES[shape as NameCallShape]
  if (!required.every((role) => roles.has(role)) || [...roles.keys()].some((role) => !takes.includes(role))) refuse('shape-misfit')
  const rule = readRule(shape, roles)
  for (const [key, needed] of [['now', rule.now], ['nameOf', rule.nameOf]] as const) {
    if (declared[key] !== undefined && needed === undefined) refuse('read-unneeded')
    if (declared[key] === undefined && needed !== undefined) refuse('read-missing')
  }
  if (rule.now !== undefined) checkRead(declared.now, rule.now, roles)
  if (rule.nameOf !== undefined) checkRead(declared.nameOf, rule.nameOf, roles)
  return selector
}

function checkImplementation (implementation: unknown, address: string): string {
  if (!isRecord(implementation)) return refuse('bad-implementation')
  onlyKeys(implementation, [], ['address', 'codeHash'])
  const { address: at, codeHash } = implementation
  if (typeof at !== 'string' || !ADDRESS.test(at) || at === address || typeof codeHash !== 'string' || !CODE_HASH.test(codeHash)) return refuse('bad-implementation')
  return at
}

function checkContract (entry: unknown, served: readonly string[], claims: readonly ClaimedContract[], chains: readonly number[]): void {
  if (!isRecord(entry)) return refuse('malformed')
  onlyKeys(entry, ['chainId', 'address', 'codeHash', 'namespace', 'functions'], ['implementation'])
  const { chainId, address, codeHash, namespace, functions } = entry
  if (typeof chainId !== 'number' || !Number.isInteger(chainId) || !chains.includes(chainId)) refuse('unsupported-chain')
  if (typeof address !== 'string' || !ADDRESS.test(address)) refuse('bad-address')
  if (typeof codeHash !== 'string' || !CODE_HASH.test(codeHash)) refuse('bad-code-hash')
  const behind = entry.implementation === undefined ? undefined : checkImplementation(entry.implementation, address as string)
  for (const at of behind === undefined ? [address as string] : [address as string, behind]) {
    if (isPinnedContract(at)) refuse('pinned-contract')
    const claim = claims.find((other) => other.chainId === chainId && other.address.toLowerCase() === at)
    if (claim !== undefined) refuse('claimed-by-another', { by: claim.by })
  }
  if (namespace === '*') refuse('namespace-wildcard')
  if (typeof namespace !== 'string' || !served.includes(namespace)) refuse('namespace-not-served')
  if (!NAMESPACE.test(namespace)) refuse('namespace-not-ascii')
  if (!Array.isArray(functions)) refuse('malformed')
  const list = functions as unknown[]
  if (list.length === 0) refuse('no-functions')
  if (list.length > NAME_CALL_LIMITS.functionsPerContract) refuse('too-many-functions')
  const seen = new Set<string>()
  list.forEach((declared, index) => {
    try {
      const selector = checkFunction(declared)
      if (seen.has(selector)) refuse('duplicate-selector')
      seen.add(selector)
    } catch (error) {
      throw error instanceof Refused ? new Refused(error.reason, { function: index }) : error
    }
  })
}

function outcome (run: () => void): NameCallCheck {
  try {
    run()
    return { ok: true }
  } catch (error) {
    return { ok: false, reason: error instanceof Refused ? error.reason : 'malformed', ...(error instanceof Refused ? error.where : {}) }
  }
}

/**
 * Whether one declared contract may be read: its chain, address, hashes, namespace and every function and read it names. Every refusal
 * is a fixed reason, never text from the declaration; `function` is the place of the function it is about, `by` the integration that
 * declared the contract first. `servedNamespaces` are the namespaces of the integration, `otherClaims` the contracts other installed
 * integrations declared, and `supportedChains` the chains the browser runs an Ethereum node for.
 */
export function checkNameCallContract (entry: NameCallContract, servedNamespaces: readonly string[], otherClaims: readonly ClaimedContract[], supportedChains: readonly number[]): NameCallCheck {
  return outcome(() => { checkContract(entry, servedNamespaces, otherClaims, supportedChains) })
}

/** A whole `contracts` list: at most 4, each one checked, and no contract twice. `contract` is the place of the one a refusal is about. */
export function checkNameCallContracts (contracts: readonly NameCallContract[], servedNamespaces: readonly string[], otherClaims: readonly ClaimedContract[], supportedChains: readonly number[]): NameCallCheck {
  if (!Array.isArray(contracts)) return { ok: false, reason: 'malformed' }
  if (contracts.length > NAME_CALL_LIMITS.contracts) return { ok: false, reason: 'too-many-contracts' }
  const seen = new Set<string>()
  for (const [index, entry] of contracts.entries()) {
    const result = checkNameCallContract(entry, servedNamespaces, otherClaims, supportedChains)
    if (!result.ok) return { ...result, contract: index }
    const key = `${String(entry.chainId)}:${entry.address}`
    if (seen.has(key)) return { ok: false, reason: 'duplicate-contract', contract: index }
    seen.add(key)
  }
  return { ok: true }
}
