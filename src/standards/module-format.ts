// The one format of a Standard boundary module (docs/architecture/standard-boundary-module.md).
// A module is JSON: official ones ship in the browser, third-party ones come
// inside an integration, and both are read by the same validator. It states
// what a code means; the core enforces it, and nothing in a module is code
// the core runs except a decoder, which is a pure WebAssembly function.

import type { Section } from './floors.js'
import type { TypeSpec } from './type-spec.js'

export const MODULE_FORMAT = 'orivon-standard/1'

/** The integration type that implements a code. */
export const MODULE_KINDS = [
  'crypto', 'network-node', 'web3-score', 'name-resolution', 'data-gathering', 'account', 'payment', 'protocol', 'link-scheme', 'core'
] as const
export type ModuleKind = typeof MODULE_KINDS[number]

/**
 * What a network node is, for the page that lists them: a price feed, the node of a network the person reaches through
 * their own computer (IPFS, Swarm), the node of a chain, or anything else.
 */
export const NODE_KINDS = ['price', 'network', 'chain', 'other'] as const
export type NodeKind = typeof NODE_KINDS[number]

/** What a function may do beyond computing: nothing, touch local state, reach a network, or reach an Account. */
export const FUNCTION_EFFECTS = ['none', 'local', 'network', 'account'] as const
export type FunctionEffect = typeof FUNCTION_EFFECTS[number]

/** How the router picks a provider from a call's argument. */
export const KEY_KINDS = ['namespace', 'record-type'] as const
export type KeyKind = typeof KEY_KINDS[number]

/** The failures a behaviour vector may expect. */
export const VECTOR_ERROR_CODES = ['denied', 'invalid', 'unavailable', 'timeout', 'limit'] as const
export type VectorErrorCode = typeof VECTOR_ERROR_CODES[number]

/** The WebAssembly decoder ABI: the memory it may grow to, in 64 KiB pages. */
export const DECODER_MAX_MEMORY_PAGES = 256

/** The units a metered group's budget is counted in. */
export const METER_UNITS = ['tokens'] as const
export type MeterUnit = typeof METER_UNITS[number]

/** The most paths a meter may list for what a call used, the deepest a path may go, and the largest number a meter or a budget may state. */
export const METER_LIMITS = { maxUsedPaths: 4, maxPathDepth: 6, maxAmount: 1_000_000_000 } as const

/** What a call counts for besides the bound on what it may produce, when it ends without a report: the argument it was asked with. */
export interface MeterInput {
  /** The name of the argument that holds the call's input. */
  readonly arg: string
  /** What each run of bytes in that argument (an image) counts as, whatever its length: the most any provider the browser connects charges for one. */
  readonly perBlob: number
}

/**
 * How the browser counts what a call of a group used against the daily budget the person set for that group. A path is field names
 * joined by dots: `usage.inputTokens` is the field `inputTokens` of the object in `usage`. Every function of the group is counted
 * the same way unless it says `unmetered`, and each such function must have the fields the paths name.
 */
export interface MeterSpec {
  readonly unit: MeterUnit
  /**
   * Paths from the final result of a function to whole-number fields; what the provider reports is their sum. A path whose field is absent adds nothing, and a result with none of them counts as no report.
   * A stream item that holds them is a running total of the call so far: the largest one a call delivered is the least it counts, whatever ends it.
   */
  readonly used: readonly string[]
  /** The path to the field of the request that holds the most the call may produce; its first name is the argument's. */
  readonly bound: string
  /** What such a call counts as when the request leaves `bound` out. */
  readonly boundDefault: number
  /**
   * A call with no report, or one that is cut off, counts as `bound` plus its input: one for each byte of the argument written as JSON, `perBlob` for each
   * run of bytes in it, and what the provider declares it adds to every call. Absent, it counts as `bound` alone.
   */
  readonly input?: MeterInput
}

/** The most functions one group may list under `confirmEachCall`. */
export const MAX_CONFIRMED_FUNCTIONS = 8

/**
 * Where the check before publishing reads what a call publishes, when that is held by whoever answers the call: the argument that names it and two functions of a
 * browser-only group of the same module, which the browser alone calls. `list` answers what is at a path (`{ kind, entries, more }`) and `read` the bytes of one file,
 * each given the argument `by` names and a `path`; neither is ever reachable by a site.
 */
export interface ScanSourceSpec {
  /** The name of the argument, of each listed function that takes one by this name, that names what the call publishes (an upload's id, a content id). It is a string. */
  readonly by: string
  /** The function that lists the folder at a path of what `by` names. */
  readonly list: string
  /** The function that reads one file of what `by` names. */
  readonly read: string
}

/**
 * What the browser asks of the person, in the tab, before a call of the listed functions reaches whoever answers it, worded from the group's own `words`, `learns` and
 * `privacy`. The answer No sends the integration nothing. A Yes is kept for the site, the group's standard and the address the call names, for the run of the browser,
 * so the same site naming the same address again is not asked twice; a call that names no address is asked every time.
 */
export interface ConfirmEachCallSpec {
  /** The functions of the group the question is asked for. A function of the group that is not listed (a list, a withdrawal) is answered with no question. None may stream its result. */
  readonly functions: readonly string[]
  /** The argument, of each listed function that takes one by this name, that holds the address the call publishes or names: the question shows it and a Yes is kept for it. It is a string. */
  readonly address?: string
  /**
   * The browser checks what the call publishes before it asks the question, and asks only when the check lets it go on. `{ by, list, read }` says where the check reads it: through the
   * integration that will answer the call, which is then the only one asked (a listed function that takes no argument `by` publishes nothing to check). `true` reads content the calling site
   * keeps on this computer through the browser's own reader, and needs `address`.
   */
  readonly scan?: true | ScanSourceSpec
}

export interface GroupSpec {
  /** The plain-words line the grant prompt shows for this group. */
  readonly words: string
  /** Risk from 0 to 10; raised to its section's floor, never lowered. */
  readonly risk: number
  readonly section: Section
  /** What the integration answering learns from a call. */
  readonly learns: string
  /** What the site learns about the person. */
  readonly privacy: string
  /** Only internal principals use this group; a site's ask for it is treated as an unknown code. */
  readonly browserOnly?: true
  /** The core answers this group; an integration providing the code implements only its other groups. */
  readonly coreAnswered?: true
  /** The calls of this group make or list the keys that keep a site's published names and feeds past a clear of cached data: it is the group whose calls the calling site's opaque key scope belongs to, and no other group's. */
  readonly lastingKeys?: true
  /** Every grant of this group carries a daily budget in `meter.unit`; the browser counts what each call used and refuses past it. */
  readonly meter?: MeterSpec
  /** The person confirms each call of the functions it lists, in the tab, before an integration answers it (`ConfirmEachCallSpec`). A call of a group the core answers itself is confirmed by the core's own answer, which asks once. */
  readonly confirmEachCall?: ConfirmEachCallSpec
}

export interface ArgSpec {
  readonly name: string
  readonly type: TypeSpec
  /** A caller may leave this argument out; no required argument follows an optional one. */
  readonly optional?: true
}

/** What a function that streams its result declares: the shape of each item it sends, then the shape of the one final value that ends the stream. */
export interface StreamResultSpec {
  readonly kind: 'stream'
  readonly item: TypeSpec
  readonly final: TypeSpec
}

/** What a function answers: one value of a type, or a stream. */
export type ResultSpec = TypeSpec | StreamResultSpec

/** Whether `result` is a stream, which a promise of one value cannot carry. */
export function isStreamResult (result: ResultSpec): result is StreamResultSpec {
  return result.kind === 'stream'
}

/** The names of the functions of `module` that stream their result, among those of `groups` (every group when absent). */
export function streamingFunctions (module: StandardModule, groups?: readonly string[]): readonly string[] {
  return Object.entries(module.functions)
    .filter(([, spec]) => isStreamResult(spec.result) && (groups === undefined || groups.includes(spec.group)))
    .map(([name]) => name)
}

export interface FunctionSpec {
  readonly group: string
  readonly args: readonly ArgSpec[]
  readonly result: ResultSpec
  /**
   * The deadline the browser sets for a call, in milliseconds; never above `USE_LIMITS.maxCallMs`. For a function that
   * streams its result it is the longest the browser waits for an item, the first and each after, and never above
   * `USE_LIMITS.streamIdleMs`; the stream as a whole is bound by `USE_LIMITS.maxStreamMs`, which a module cannot change.
   * Absent only on a function whose `effect` is `account` and that does not stream: the browser then sets no deadline,
   * no timer ends the call and a provider that is slow is never counted as failing; the person, the page that asked,
   * the Account's own answer or the browser closing end it. The Account takes the time it needs.
   */
  readonly deadlineMs?: number
  readonly effect: FunctionEffect
  /** In a metered group: this function spends nothing and is neither counted nor refused past the budget (a list of the models on offer). */
  readonly unmetered?: true
}

export interface DecoderVector {
  /** The payload handed to the decoder, as lowercase hexadecimal. */
  readonly payload: string
  /** The facts the decoder must produce for it. */
  readonly facts: string
}

export type DecoderSpec =
  | { readonly kind: 'builtin', readonly id: string }
  | {
    readonly kind: 'wasm'
    /** The decoder's path inside the module's bundle. */
    readonly file: string
    /** SHA-256 of that file, lowercase hexadecimal. */
    readonly sha256: string
    /** The name of the decode export; `memory` and `alloc` are fixed names. */
    readonly export: string
    readonly vectors: readonly DecoderVector[]
  }

/** The most items a vector may state for a stream. */
export const MAX_VECTOR_ITEMS = 64

export type VectorExpectation =
  | { readonly kind: 'equals', readonly value: unknown }
  /** For a function that streams, that every item and the final value have the declared shapes. */
  | { readonly kind: 'shape' }
  | { readonly kind: 'error', readonly code: VectorErrorCode }
  /** For a function that streams: exactly these items in this order, then this final value. */
  | { readonly kind: 'stream', readonly items: readonly unknown[], readonly final: unknown }

export interface BehaviourVector {
  readonly fn: string
  readonly args: readonly unknown[]
  readonly expect: VectorExpectation
  /** Needs the real network or a site's space (the calls of an install carry none); run only when a conformance run asks for live vectors. */
  readonly live?: true
}

export interface StandardModule {
  readonly format: typeof MODULE_FORMAT
  /** The code the module defines, with no profile. */
  readonly code: string
  readonly kind: ModuleKind
  /** Only a module of kind `network-node` has one; `nodeKindOf` reads it, and a module that leaves it out is `other`. */
  readonly nodeKind?: NodeKind
  readonly title: string
  /** The status line while a call is out ("Asking your Bitcoin node"). */
  readonly waitWords: string
  readonly description: string
  /** Only internal principals use this code; a site's ask for it is treated exactly like an unknown code. */
  readonly browserOnly?: true
  /** The core answers this code; no integration may provide it. */
  readonly coreAnswered?: true
  /** The router picks providers by this argument of every page-visible function. */
  readonly keyedBy?: { readonly arg: string, readonly kind: KeyKind }
  /** Profiles of the code, each the groups it keeps. */
  readonly profiles?: Readonly<Record<string, readonly string[]>>
  readonly groups: Readonly<Record<string, GroupSpec>>
  readonly functions: Readonly<Record<string, FunctionSpec>>
  readonly decoder?: DecoderSpec
  readonly behaviour: {
    readonly text: string
    readonly vectors: readonly BehaviourVector[]
  }
}

/** Which kind of node `module` defines: the one it names, `other` when it names none. */
export function nodeKindOf (module: StandardModule): NodeKind {
  return module.nodeKind ?? 'other'
}
