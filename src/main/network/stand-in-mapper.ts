// A mapper for a test build: it asks no router, and says what the suite says, for the port it was asked for. Durable: the word comes in.
import type { MappingState } from '../../protocols/ipfs-node/reach.js'
import type { PortMapper } from './port-mapper.js'

export function standInMapper (said: () => 'mapped' | 'none' | 'not-public' | undefined): PortMapper {
  let current: MappingState = { state: 'off' }
  const listeners = new Set<() => void>()
  const set = (state: MappingState): void => { current = state; for (const listener of [...listeners]) listener() }
  return {
    open: async (port) => {
      // The answer comes after the ask has returned, as a router's does: a listener that acts on it must find the start that asked already recorded.
      set({ state: 'searching' })
      await Promise.resolve()
      const word = said() ?? 'none'
      set(word === 'mapped' ? { state: 'mapped', port } : { state: word })
      return current
    },
    close: async () => { set({ state: 'off' }) },
    state: () => current,
    onChange: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } }
  }
}
