// What tells the wallet that the ground under it moved: the registry's rows, the keystore's accounts, the addresses
// given out. Each source calls `changed`; whoever keeps something derived from them (the codes that are answered now)
// listens. A listener that throws does not stop the others.
export interface WalletEvents {
  changed: () => void
  onChange: (listener: () => void) => () => void
}

export function createWalletEvents (log: (message: string) => void = (message) => { console.warn(message) }): WalletEvents {
  const listeners = new Set<() => void>()
  return {
    changed () {
      for (const listener of [...listeners]) {
        try {
          listener()
        } catch (error) {
          log(`[wallet] a listener of a change failed: ${(error as Error).message}`)
        }
      }
    },
    onChange (listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    }
  }
}
