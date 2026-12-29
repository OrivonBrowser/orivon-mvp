// What the chain's code of a declared contract must show for the declaration to hold: the hash, the ERC-1967 slots, a plain contract that
// hands a call only to itself, each declared selector among the contract's dispatch constants, and no declared call that reaches a
// delegation. Pure over bytes the caller read through the person's node; an answer that was not read is `unread`, never a match. Noble
// only. See DESIGN.md for what can run and for the trace.
import { keccak_256 } from '@noble/hashes/sha3.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import type { NameCallContract } from '../../../../contracts/index.js'
import { selectorOf } from '../../../coin-lib/eth/abi-read.js'
import { ERC1967_IMPLEMENTATION_SLOT, traceDelegations } from './code-trace.js'

export { ERC1967_IMPLEMENTATION_SLOT }
/** `keccak-256("eip1967.proxy.beacon") - 1`: where an ERC-1967 proxy keeps its beacon. */
export const ERC1967_BEACON_SLOT = '0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50'

const PUSH1 = 0x60
const PUSH4 = 0x63
const PUSH32 = 0x7f
const JUMPDEST = 0x5b
const DELEGATECALL = 0xf4
const CALLCODE = 0xf2
/** Instructions after which execution does not continue into the next byte. */
const TERMINATORS: ReadonlySet<number> = new Set([0x00, 0x56, 0xf3, 0xfd, 0xfe, 0xff])
const SELECTOR = /^0x[0-9a-fA-F]{8}$/
const WORD = /^0x[0-9a-fA-F]{64}$/
const ZERO_WORD = `0x${'0'.repeat(64)}`

/** The bytes of data a PUSH takes after it. */
const pushSize = (op: number): number => op >= PUSH1 && op <= PUSH32 ? op - PUSH1 + 1 : 0

/**
 * Whether `found` is true of an instruction that can run. The walk lines instructions up as the machine does, from the first byte past
 * the data of every PUSH, and an instruction can run when it is the first one, when it is a JUMPDEST (the only place a jump lands) or
 * when it follows one that can run and does not end execution. What follows an instruction that ends execution and holds no JUMPDEST
 * can never run: the data a compiler leaves after its code, and the metadata trailer, are skipped by that rule alone.
 */
function someRunnable (code: Uint8Array, found: (op: number, at: number) => boolean): boolean {
  let runs = true
  for (let at = 0; at < code.length; at += 1 + pushSize(code[at] as number)) {
    const op = code[at] as number
    if (op === JUMPDEST) runs = true
    if (runs && found(op, at)) return true
    if (TERMINATORS.has(op)) runs = false
  }
  return false
}

/** Whether the code holds a DELEGATECALL or a CALLCODE instruction that can run, never one in the data of a PUSH or in code nothing can reach. */
export const hasDelegation = (code: Uint8Array): boolean => someRunnable(code, (op) => op === DELEGATECALL || op === CALLCODE)

/** Whether a plain contract's code hands a call only to itself: no CALLCODE that can run, and every DELEGATECALL a path of the code reaches is given the contract's own address. Anything the trace cannot follow to its end is no. */
export function delegatesOnlyToItself (code: Uint8Array): boolean {
  if (!hasDelegation(code)) return true
  if (someRunnable(code, (op) => op === CALLCODE)) return false
  const trace = traceDelegations(code)
  return trace.complete && trace.delegations.every((one) => one.toSelf)
}

/** Whether a call whose first four bytes are `selector` reaches no DELEGATECALL or CALLCODE in `code`, on any path. Anything the trace cannot follow to its end is no. */
export function callReachesNoDelegation (code: Uint8Array, selector: string): boolean {
  if (!hasDelegation(code)) return true
  const trace = traceDelegations(code, selector)
  return trace.complete && trace.delegations.length === 0
}

/** Whether a proxy's own code hands a call whose first four bytes are `selector` to the address in its implementation slot and does nothing else with it: it does not dispatch on the selector itself, every delegation a path reaches takes its target from the slot, and no path writes storage, which could change what the slot holds on the way. */
export function handsToImplementation (code: Uint8Array, selector: string): boolean {
  if (dispatches(code, selector)) return false
  const trace = traceDelegations(code, selector)
  return trace.complete && !trace.writes && trace.delegations.length > 0 && trace.delegations.every((one) => one.toImplementation)
}

/** Whether `selector` (`0x` and eight hexadecimal digits, in either case) is the operand of a PUSH4 that can run: how a contract's dispatcher compares it. Any other text is no selector. */
export function dispatches (code: Uint8Array, selector: string): boolean {
  if (!SELECTOR.test(selector)) return false
  const wanted = selector.slice(2).toLowerCase()
  return someRunnable(code, (op, at) => op === PUSH4 && bytesToHex(code.subarray(at + 1, at + 5)) === wanted)
}

/** What the person's node answered about a declared contract. A field the node did not answer is left out. */
export interface ChainReads {
  /** `eth_getCode` at the contract's address. */
  readonly code?: Uint8Array | undefined
  /** The 32-byte word at `ERC1967_IMPLEMENTATION_SLOT` of the contract, `0x` and 64 digits. */
  readonly implementationSlot?: string | undefined
  /** The 32-byte word at `ERC1967_BEACON_SLOT` of the contract. */
  readonly beaconSlot?: string | undefined
  /** `eth_getCode` at the declared implementation's address. */
  readonly implementationCode?: Uint8Array | undefined
}

export type CodeMismatch = 'code-hash' | 'implementation-slot' | 'beacon-slot' | 'implementation-code-hash' | 'delegation' | 'selector' | 'call-delegation'
export type CodeVerdict = 'match' | 'unread' | `mismatch: ${CodeMismatch}`

const hashOf = (code: Uint8Array): string => `0x${bytesToHex(keccak_256(code))}`
const wordOf = (address: string): string => `0x${'0'.repeat(24)}${address.slice(2)}`.toLowerCase()
const wordRead = (word: string | undefined): string | undefined => word !== undefined && WORD.test(word) ? word.toLowerCase() : undefined

function selectorsOf (entry: NameCallContract): string[] {
  return [...new Set(entry.functions.flatMap((one) => [one.signature, one.now?.signature, one.nameOf?.signature].filter((text): text is string => text !== undefined).map(selectorOf)))]
}

/**
 * Whether what the chain holds is what the declaration says. A plain contract: its code hashes to `codeHash`, both slots are zero, the
 * code hands a call only to itself and dispatches on every selector the declaration names. A proxy: its code hashes to `codeHash`, the
 * implementation slot is the declared implementation and the beacon slot is zero, the implementation's code hashes to its
 * `codeHash` and dispatches on the selectors, and the proxy's own code hands a call to each of them to the address in the slot. The code that runs (the plain contract's, or the proxy's implementation) must also let no
 * call to a declared selector reach a delegation, so one signature never runs calls the sheet did not show. A fact that is wrong is a
 * mismatch even when others were not read; otherwise anything not read is `unread`.
 */
export function checkCode (entry: NameCallContract, reads: ChainReads): CodeVerdict {
  const proxy = entry.implementation
  let unread = false
  if (reads.code === undefined) unread = true
  else if (hashOf(reads.code) !== entry.codeHash.toLowerCase()) return 'mismatch: code-hash'
  const beacon = wordRead(reads.beaconSlot)
  if (beacon === undefined) unread = true
  else if (beacon !== ZERO_WORD) return 'mismatch: beacon-slot'
  const slot = wordRead(reads.implementationSlot)
  if (slot === undefined) unread = true
  else if (slot !== (proxy === undefined ? ZERO_WORD : wordOf(proxy.address))) return 'mismatch: implementation-slot'
  let target = proxy === undefined ? reads.code : undefined
  if (proxy !== undefined) {
    if (reads.implementationCode === undefined) unread = true
    else if (hashOf(reads.implementationCode) !== proxy.codeHash.toLowerCase()) return 'mismatch: implementation-code-hash'
    else target = reads.implementationCode
  } else if (reads.code !== undefined && !delegatesOnlyToItself(reads.code)) return 'mismatch: delegation'
  const selectors = selectorsOf(entry)
  if (target !== undefined && !selectors.every((selector) => dispatches(target, selector))) return 'mismatch: selector'
  if (target !== undefined && !selectors.every((selector) => callReachesNoDelegation(target, selector))) return 'mismatch: call-delegation'
  const outer = proxy === undefined ? undefined : reads.code
  if (outer !== undefined && !selectors.every((selector) => handsToImplementation(outer, selector))) return 'mismatch: delegation'
  return unread ? 'unread' : 'match'
}
