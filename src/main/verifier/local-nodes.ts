// The local nodes the shell knows by name. Each is an installed integration's page read at the loopback port its declaration lists (`page-node.ts`); the code
// that ships a node adds it here (`addLocalNode`), and what the shell does for every node it knows (follow its state, put the verifier host to sleep when
// its endpoint moves, show where it listens) reads this list, so nothing here names a node. Tied to Electron through nothing: plain TypeScript.

import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { EthTestSeam } from './test-seam.js'
import type { NodeReads } from './node-signals.js'
import type { PageNode, PortHolder } from './page-node.js'

export interface LocalNodeEntry {
  /** The name the node is known by. */
  readonly name: string
  readonly node: PageNode
  /** The row the Settings section and the popover give the node's endpoint, when they show it ("Name, on this computer"). */
  readonly endpointRow?: string
  /** What a site's evidence calls the node when it names the endpoint it was read from. */
  readonly endpointName?: string
  /** The id of the load order's row that reads through the node, so that typing an address the row would serve can start it. */
  readonly row?: string
  /** The network and the schemes the node reads, which a loading screen says while it starts (`node-signals.ts`). */
  readonly reads?: NodeReads
  /** Reads the person's choice about the node again and says whether it flipped since it was last read here; the node's own controller decides what a flip does to the node. */
  readonly choiceFlipped?: () => boolean
}

/** What the nodes read of the shell: the registry's rows, which say whether each node is installed, on, and where it listens, and who listens on a port. */
export interface LocalNodeInputs {
  readonly entries: () => readonly IntegrationEntry[]
  readonly holder: (principal: string, port: number) => PortHolder | undefined
}

/** Hears of a node, and gives back what stops it hearing of that node's changes: asked again when the name is added with another node, and when the follower is removed. */
export type NodeFollower = (name: string, node: PageNode) => (() => void) | void

const known = new Map<string, LocalNodeEntry>()
/** Each follower with the removal it was given for each name. */
const followers = new Map<NodeFollower, Map<string, () => void>>()
let inputs: Partial<LocalNodeInputs> = {}

/** The rows and the port holders the nodes read, as the shell last gave them: no rows and no holder until it has. */
export const localNodeInputs: LocalNodeInputs = {
  entries: () => inputs.entries?.() ?? [],
  holder: (principal, port) => inputs.holder?.(principal, port)
}

/** The node the load order's row `row` reads through, as the code that added it said. */
export const localNodeOfRow = (row: string): PageNode | undefined => [...known.values()].find((entry) => entry.row === row)?.node

/** Whether any node known now has a stand-in: all the load order asks of one. */
export const localNodeStandsIn = (): boolean => [...known.values()].some((entry) => entry.node.standsIn())

/** What the node of `name` reads, as the code that added it said. */
export const localNodeReads = (name: string): NodeReads | undefined => known.get(name)?.reads

/** Every node known now. */
export const eachLocalNode = (): PageNode[] => [...known.values()].map((entry) => entry.node)

/** Sets what the nodes read, and reads every node again. Anything not given stays as it was. */
export function configureLocalNodes (next: Partial<LocalNodeInputs>): void {
  inputs = { ...inputs, ...next }
  refreshLocalNodes()
}

/** Hands `follow` the node of `name`, after taking back what the follower held for the node it had under that name. */
function followedBy (follow: NodeFollower, held: Map<string, () => void>, name: string, node: PageNode): void {
  held.get(name)?.()
  const stop = follow(name, node)
  if (typeof stop === 'function') held.set(name, stop)
  else held.delete(name)
}

/** Adds a node, tells whoever follows the nodes, and reads it once. A name added again replaces its node, and its followers are moved to it only when the node is another one. */
export function addLocalNode (entry: LocalNodeEntry): void {
  const same = known.get(entry.name)?.node === entry.node
  known.set(entry.name, entry)
  if (!same) for (const [follow, held] of [...followers]) followedBy(follow, held, entry.name, entry.node)
  entry.node.refresh()
}

/** Calls `follow` for every node known now and for each one added later, and again for a name whose node is replaced. Returns the removal, which also stops what the follower was given for each node. */
export function followLocalNodes (follow: NodeFollower): () => void {
  const held = new Map<string, () => void>()
  followers.set(follow, held)
  for (const [name, entry] of [...known]) followedBy(follow, held, name, entry.node)
  return () => {
    followers.delete(follow)
    for (const stop of held.values()) stop()
    held.clear()
  }
}

/** Reads every node again, and answers whether what any of them says of its state or endpoint changed. */
export function refreshLocalNodes (): boolean {
  let changed = false
  for (const node of eachLocalNode()) if (node.refresh()) changed = true
  return changed
}

/** Reads the person's choice again for every node that keeps one, and answers whether any flipped. */
export function localNodeChoicesFlipped (): boolean {
  let flipped = false
  for (const entry of [...known.values()]) if (entry.choiceFlipped?.() === true) flipped = true
  return flipped
}

/** The popover's rows for the nodes that give one: the row's words and the node's endpoint. A test build runs no node, so it shows the row with none. */
export function lentEndpointRows (seam: EthTestSeam | undefined): ReadonlyArray<{ readonly label: string, readonly urls: readonly string[] }> {
  return [...known.values()].flatMap((entry) => entry.endpointRow === undefined ? [] : [{ label: entry.endpointRow, urls: seam === undefined ? [entry.node.endpoint()] : [] }])
}

/** What a site's evidence calls each node's endpoint: only an ordinary build runs the nodes (a test build's endpoints are fixtures and keep their own address), so a test build's seam gives none. */
export function lentEndpointNames (seam: EthTestSeam | undefined): Readonly<Record<string, string>> {
  if (seam !== undefined) return {}
  return Object.fromEntries([...known.values()].flatMap((entry) => entry.endpointName === undefined ? [] : [[entry.node.endpoint(), entry.endpointName] as const]))
}

/** Forgets every node: for a test that starts from nothing. */
export function resetLocalNodes (): void {
  known.clear()
  followers.clear()
  inputs = {}
}
