// Whether a local node is still starting, which a loading screen says of an address it serves. No imports, so either
// side may take it.

type Listener = () => void

/** What a node serves, as the code that ships it says it: the network a person knows it by, and the schemes of the addresses it reads (`bzz:`). */
export interface NodeReads { readonly network: string, readonly schemes: readonly string[] }

const listeners = new Set<Listener>()
const starting = new Map<string, NodeReads>()

export function announceNodeStarting (node: string, now: boolean, reads: NodeReads | undefined): void {
  if (now === starting.has(node)) return
  if (!now) starting.delete(node)
  else if (reads === undefined) return
  else starting.set(node, reads)
  for (const listener of listeners) listener()
}

/** The network a node that is starting reads addresses of `scheme` from, if one is. */
export function startingNetworkOf (scheme: string): string | undefined {
  return [...starting.values()].find((reads) => reads.schemes.includes(scheme))?.network
}

/** Returns the function that stops listening. */
export function onNodeStartingChange (listener: Listener): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
