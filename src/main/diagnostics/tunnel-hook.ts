// How a report reads where the tunnels stand, without importing the folders that know: src/main/networks/ fills the reader once, when it is built. Before that, and in a unit test, there is
// nothing to read.
import { isTunnelKind } from '../route/route-state.js'
import type { TunnelReading } from './diagnostics-facts.js'

/** What a report calls a tunnel it cannot name: the key of an installed one is a hash of the site it came from, which a list of tunnel sites turns back. */
const UNNAMED = 'installed'

let reader: () => readonly TunnelReading[] = () => []
let wordOf: (key: string) => string = () => UNNAMED

/** `nextWord` gives a tunnel's key the word its reading has for `id`. */
export function setTunnelReader (next: typeof reader, nextWord: typeof wordOf = () => UNNAMED): void {
  reader = next
  wordOf = nextWord
}

/**
 * What stands for the tunnel `key` anywhere in a report, never the key itself: `proxy` for the person's own address, else the word of the `tunnels` block. A word that is no tunnel's key (`direct`, `own`) stays as
 * it is. It never throws, and what cannot be named is `installed`.
 */
export function tunnelWord (key: string): string {
  if (!isTunnelKind(key)) return key
  if (key === 'socks5') return 'proxy'
  try {
    return wordOf(key)
  } catch {
    return UNNAMED
  }
}

/** The tunnels as of now, for the `diagnostics` block of a report. It never throws: a report that cannot read the tunnels is still a report. */
export function tunnelReadings (): readonly TunnelReading[] {
  try {
    return reader()
  } catch {
    return []
  }
}
