// Whether a local node is still starting, which a loading screen says of an address it serves. No imports, so either
// side may take it.

type Listener = () => void

const listeners = new Set<Listener>()
const starting = new Set<string>()

export function announceNodeStarting (node: string, now: boolean): void {
  if (now === starting.has(node)) return
  if (now) starting.add(node)
  else starting.delete(node)
  for (const listener of listeners) listener()
}

export function nodeStarting (node: string): boolean {
  return starting.has(node)
}

/** Returns the function that stops listening. */
export function onNodeStartingChange (listener: Listener): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
