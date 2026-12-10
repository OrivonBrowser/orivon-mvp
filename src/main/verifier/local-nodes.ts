// The local nodes the shell knows by name. Each is an installed integration's page read at the loopback port its declaration lists (`page-node.ts`); the code
// that ships a node adds it here (`addLocalNode`), and what the shell does for every node it knows (ask for it, follow its state, put the verifier host to sleep when
// its endpoint moves, show where it listens) reads this list, so nothing here names a node. Tied to Electron through nothing: plain TypeScript.

import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { EthTestSeam } from './test-seam.js'
import type { PageNode, PortHolder } from './page-node.js'

export interface LocalNodeEntry {
  /** The name the verifier host asks the node by. */
  readonly name: string
  readonly node: PageNode
  /** The row the Settings section and the popover give the node's endpoint, when they show it ("Name, on this computer"). */
  readonly endpointRow?: string
  /** What a site's evidence calls the node when it names the endpoint it was read from. */
  readonly endpointName?: string
  /** Reads the person's choice about the node again and says whether it flipped since it was last read here; the node's own controller decides what a flip does to the node. */
  readonly choiceFlipped?: () => boolean
}

/** What the nodes read of the shell: the registry's rows, which say whether each node is installed, on, and where it listens, and who listens on a port. */
export interface LocalNodeInputs {
  readonly entries: () => readonly IntegrationEntry[]
  readonly holder: (principal: string, port: number) => PortHolder | undefined
}

const entries = new Map<string, LocalNodeEntry>()
const nodes = new Map<string, PageNode>()
const followers = new Set<(name: string, node: PageNode) => void>()
let inputs: Partial<LocalNodeInputs> = {}

/** The rows and the port holders the nodes read, as the shell last gave them: no rows and no holder until it has. */
export const localNodeInputs: LocalNodeInputs = {
  entries: () => inputs.entries?.() ?? [],
  holder: (principal, port) => inputs.holder?.(principal, port)
}

/** The nodes by the name the verifier host asks them by: a live view, so a node added later is asked for too. */
export const localNodes: ReadonlyMap<string, PageNode> = nodes

/** Sets what the nodes read, and reads every node again. Anything not given stays as it was. */
export function configureLocalNodes (next: Partial<LocalNodeInputs>): void {
  inputs = { ...inputs, ...next }
  refreshLocalNodes()
}

/** Adds a node, tells whoever follows the nodes, and reads it once. A name added again replaces its node, and its followers hear of it only when the node is another one. */
export function addLocalNode (entry: LocalNodeEntry): void {
  const known = nodes.get(entry.name) === entry.node
  entries.set(entry.name, entry)
  nodes.set(entry.name, entry.node)
  if (!known) for (const follow of [...followers]) follow(entry.name, entry.node)
  entry.node.refresh()
}

/** Calls `follow` for every node known now and for each one added later. Returns the removal. */
export function followLocalNodes (follow: (name: string, node: PageNode) => void): () => void {
  for (const [name, node] of [...nodes]) follow(name, node)
  followers.add(follow)
  return () => { followers.delete(follow) }
}

/** Reads every node again, and answers whether what any of them says of its state or endpoint changed. */
export function refreshLocalNodes (): boolean {
  let changed = false
  for (const node of [...nodes.values()]) if (node.refresh()) changed = true
  return changed
}

/** Reads the person's choice again for every node that keeps one, and answers whether any flipped. */
export function localNodeChoicesFlipped (): boolean {
  let flipped = false
  for (const entry of [...entries.values()]) if (entry.choiceFlipped?.() === true) flipped = true
  return flipped
}

/** The popover's rows for the nodes that give one: the row's words and the node's endpoint. A test build runs no node, so it shows the row with none. */
export function lentEndpointRows (seam: EthTestSeam | undefined): ReadonlyArray<{ readonly label: string, readonly urls: readonly string[] }> {
  return [...entries.values()].flatMap((entry) => entry.endpointRow === undefined ? [] : [{ label: entry.endpointRow, urls: seam === undefined ? [entry.node.endpoint()] : [] }])
}

/** What a site's evidence calls each node's endpoint: only an ordinary build runs the nodes (a test build's endpoints are fixtures and keep their own address). */
export function lentEndpointNames (): Readonly<Record<string, string>> {
  return Object.fromEntries([...entries.values()].flatMap((entry) => entry.endpointName === undefined ? [] : [[entry.node.endpoint(), entry.endpointName] as const]))
}

/** Forgets every node: for a test that starts from nothing. */
export function resetLocalNodes (): void {
  entries.clear()
  nodes.clear()
  followers.clear()
  inputs = {}
}
