// Who calls whom among the integrations, checked for a cycle before an integration is installed. A node provides the
// codes it answers and uses the codes it calls; a use reaches every node whose provided code serves it, because the
// person's order, not the graph, decides which one answers.

import type { Integration, StandardCode } from '../contracts/index.js'
import { satisfiesCode } from '../broker/policy/standard-code.js'
import { COIN_CODES } from '../standards/coins/index.js'
import type { EntryUse, IntegrationEntry } from './registry-model.js'

/** The code a name-resolution integration answers, and the code a Web3 Score provider answers. */
export const NAMES_CODE = 'NAMES_0_1'
export const WEB3_SCORE_CODE = 'WEB3_SCORE_0_1'
/** The code a data-gathering integration that runs as a page answers: the gather group of it. */
export const DATA_GATHERING_CODE = 'DATA_GATHERING_0_1'
/** The code an Account answers, for the wallet alone: the browser calls it, no site and no integration can. */
export const ACCOUNT_CODE = 'ACCOUNT_0_1'
/** The code an installed payment facilitator answers, for the browser's payments alone: no site and no integration can call it. */
export const FACILITATOR_CODE = 'FACILITATOR_0_1'
/** The code a Crypto answers, for the wallet alone, whichever coin codes it lists: the wallet asks it for the address of a key and for what an Account signs. */
export const CRYPTO_RULES_CODE = 'CRYPTO_RULES_0_2'
/** The code an Address list answers, for the wallet alone: the path template of the list it offers for a coin. */
export const ADDRESS_LIST_CODE = 'ADDRESS_LIST_0_1'
/** The code a protocol integration answers, for the browser alone: the pages of the address schemes it lists. */
export const PROTOCOL_CODE = 'PROTOCOL_0_1'
/** The code a link scheme that opens payments answers, for the browser alone: what a link of its scheme asks to be paid. */
export const LINK_PAYMENT_CODE = 'LINK_PAYMENT_0_1'

export interface GraphNode {
  readonly id: string
  readonly provides: readonly StandardCode[]
  readonly uses: readonly StandardCode[]
}

/**
 * The codes a declaration answers, by the type that implements a code. A node and a crypto integration answer the
 * codes they list; a resolver answers the names codes it lists (`NAMES_0_1` when it lists none) and a score provider the one code of its kind, and a data gatherer that runs
 * code answers the gather group of its code. An address list is not called under its crypto code and a standard defines
 * a code without answering it, so neither provides one, and a data gatherer that asks a server provides none. An Account
 * answers the one code the wallet asks it through, a payment facilitator the one code the browser's payments ask it through, a protocol
 * the one code the browser asks it through for the pages of its schemes, and a link scheme that opens payments the one code the browser asks it through for what a link asks to be paid.
 */
export function providesOf (declaration: Integration): readonly StandardCode[] {
  switch (declaration.type) {
    case 'network-node': case 'crypto': return declaration.codes
    case 'name-resolution': return declaration.codes ?? [NAMES_CODE]
    case 'web3-score': return [WEB3_SCORE_CODE]
    case 'account': return [ACCOUNT_CODE]
    case 'payment': return [FACILITATOR_CODE]
    case 'protocol': return [PROTOCOL_CODE]
    case 'link-scheme': return declaration.opens === 'payment' ? [LINK_PAYMENT_CODE] : []
    // One that asks a server (`endpoint`) or that gives nothing to run is answered by the browser's own gatherer, not by code.
    case 'data-gathering': return declaration.endpoint === undefined && (declaration.entry !== undefined || declaration.module !== undefined) && declaration.hosting !== 'data' ? [DATA_GATHERING_CODE] : []
    default: return []
  }
}

/** The coins an installed Crypto may answer: every coin with a coin file (`src/standards/coins/`), whose Crypto reads the requests it builds and is held to the coin's vectors. */
export const INSTALLABLE_CRYPTO_CODES: readonly StandardCode[] = COIN_CODES
/** The coins an installed Address list may list. */
export const LISTABLE_CODES: readonly StandardCode[] = COIN_CODES

/**
 * Whether the wallet asks this declaration, through `CRYPTO_RULES_0_2` or `ADDRESS_LIST_0_1`: a Crypto or an Address list that lists coins
 * the build runs and nothing else. An install refuses any other of the two types; only a test build's install seam lets one in, and it
 * then runs as a module that answers the codes it lists.
 */
export function isWalletDeclaration (declaration: Integration): boolean {
  if (declaration.type !== 'crypto' && declaration.type !== 'address-list') return false
  const shipped = declaration.type === 'crypto' ? INSTALLABLE_CRYPTO_CODES : LISTABLE_CODES
  return declaration.codes.length > 0 && declaration.codes.every((code) => shipped.includes(code))
}

/**
 * The codes the host of a declaration provides, which the wallet calls it through. For most types these are the codes it answers
 * (`providesOf`). A Crypto answers the coin codes it lists to the sites that ask, through the wallet, and the wallet asks it through
 * `CRYPTO_RULES_0_2`; an Address list is asked through `ADDRESS_LIST_0_1`. Neither site nor integration can call those two codes.
 */
export function hostCodesOf (declaration: Integration): readonly StandardCode[] {
  if (!isWalletDeclaration(declaration)) return providesOf(declaration)
  return declaration.type === 'crypto' ? [CRYPTO_RULES_CODE] : [ADDRESS_LIST_CODE]
}

export function usesOf (declaration: Integration): readonly EntryUse[] {
  return (declaration.uses ?? []).map(({ code, optional }) => optional === true ? { code, optional } : { code })
}

/** What a row provides: its pinned declaration's codes, or a built-in's own list. */
export function entryProvides (entry: IntegrationEntry): readonly StandardCode[] {
  return entry.declaration === undefined ? entry.provides ?? [] : providesOf(entry.declaration)
}

/** What a row uses, each with whether it can do without. */
export function entryUses (entry: Pick<IntegrationEntry, 'declaration' | 'uses'>): readonly EntryUse[] {
  return entry.declaration === undefined ? entry.uses ?? [] : usesOf(entry.declaration)
}

/** The nodes of the registry, one for each integration however many keys it is installed under. */
export function graphNodesOf (entries: readonly IntegrationEntry[]): GraphNode[] {
  const seen = new Set<string>()
  const nodes: GraphNode[] = []
  for (const entry of entries) {
    if (seen.has(entry.id)) continue
    seen.add(entry.id)
    nodes.push({ id: entry.id, provides: entryProvides(entry), uses: entryUses(entry).map((use) => use.code) })
  }
  return nodes
}

/** The node an integration would be, to check before it is added to the registry. */
export function declarationNode (id: string, declaration: Integration): GraphNode {
  return { id, provides: providesOf(declaration), uses: usesOf(declaration).map((use) => use.code) }
}

const successorsOf = (nodes: readonly GraphNode[]): number[][] => nodes.map((node) => nodes.flatMap((other, index) =>
  node.uses.some((used) => other.provides.some((provided) => satisfiesCode(provided, used))) ? [index] : []))

/** The ids along a cycle that runs through the node `id`, starting and ending at it, or null. Cycles beside it are not its business. */
export function findCycleThrough (nodes: readonly GraphNode[], id: string): readonly string[] | null {
  const origin = nodes.findIndex((node) => node.id === id)
  if (origin < 0) return null
  const successors = successorsOf(nodes)
  const seen = new Set<number>()
  const path = [origin]
  const next = [0]
  while (path.length > 0) {
    const top = path.length - 1
    const edges = successors[path[top] ?? 0] ?? []
    const at = next[top] ?? 0
    if (at >= edges.length) {
      path.pop()
      next.pop()
      continue
    }
    next[top] = at + 1
    const to = edges[at] ?? 0
    if (to === origin) return [...path, origin].map((index) => nodes[index]?.id ?? '')
    if (!seen.has(to)) {
      seen.add(to)
      path.push(to)
      next.push(0)
    }
  }
  return null
}

/**
 * The ids along a cycle, the first repeated at the end, or null. A use that the integration can do without still
 * counts: the call can be made, so the chain can close.
 */
export function findCycle (nodes: readonly GraphNode[]): readonly string[] | null {
  const successors = successorsOf(nodes)
  const visiting = 1
  const finished = 2
  const mark = new Uint8Array(nodes.length)
  for (let start = 0; start < nodes.length; start += 1) {
    if (mark[start] !== 0) continue
    const path = [start]
    const next = [0]
    mark[start] = visiting
    while (path.length > 0) {
      const top = path.length - 1
      const node = path[top] ?? 0
      const edges = successors[node] ?? []
      const at = next[top] ?? 0
      if (at >= edges.length) {
        mark[node] = finished
        path.pop()
        next.pop()
        continue
      }
      next[top] = at + 1
      const to = edges[at] ?? 0
      if (mark[to] === visiting) return [...path.slice(path.indexOf(to)), to].map((index) => nodes[index]?.id ?? '')
      if (mark[to] === 0) {
        mark[to] = visiting
        path.push(to)
        next.push(0)
      }
    }
  }
  return null
}
