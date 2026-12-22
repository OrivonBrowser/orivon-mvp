// Two things about the Ethereum light client that features outside the verifier hear of or tell it: whether it is
// still connecting, which a loading screen says, and that the computer is back online. No imports, so either side
// may take it.

type Listener = () => void

const connectingListeners = new Set<Listener>()
const returnListeners = new Set<Listener>()
let connecting = false

export function announceEthereumConnecting (now: boolean): void {
  if (now === connecting) return
  connecting = now
  for (const listener of connectingListeners) listener()
}

export function ethereumConnecting (): boolean {
  return connecting
}

/** Returns the function that stops listening. */
export function onEthereumConnectingChange (listener: Listener): () => void {
  connectingListeners.add(listener)
  return () => { connectingListeners.delete(listener) }
}

export function announceNetworkReturn (): void {
  for (const listener of returnListeners) listener()
}

export function onNetworkReturn (listener: Listener): void {
  returnListeners.add(listener)
}
