// Whether a worker may start given how this computer reaches the network. A worker dials the network itself, outside the broker
// and outside every tunnel (`docs/architecture/egress.md`, threat T84), so a start while a tunnel or a proxy applies would
// show the person's own address. Electron-free: `main` supplies the three facts.

export interface RouteFacts {
  /** Whether the app or website at `origin` goes through a tunnel (its own switch, the whole browser's, a tab that shows it, or a route list that cannot be read). */
  readonly isRouted: (origin: string) => boolean
  /** Whether the whole browser is on a tunnel, which holds for a page on this computer too. */
  readonly everywhere: () => boolean
  /** Chromium's answer for a public address on the system's own proxy settings: `DIRECT`, or the proxy it names. Rejects when it cannot be asked. */
  readonly systemProxy: () => Promise<string>
}

/** The sentence that says why a worker may not run for `origin` now, or undefined when nothing routes it. Fails closed. */
export async function routeRefusal (facts: RouteFacts, origin: string): Promise<string | undefined> {
  try {
    if (facts.isRouted(origin)) return 'this app goes through a tunnel, and a worker reaches the network itself, outside it, so it would show this computer\'s own address'
    if (facts.everywhere()) return 'the whole browser goes through a tunnel, and a worker reaches the network itself, outside it, so it would show this computer\'s own address'
  } catch {
    return 'the routes of this computer could not be read, and a worker reaches the network itself, outside any tunnel'
  }
  try {
    if ((await facts.systemProxy()) !== 'DIRECT') return 'a proxy applies on this computer, and a worker reaches the network itself, around it'
  } catch {
    return 'whether a proxy applies on this computer could not be read, and a worker reaches the network itself, around one'
  }
  return undefined
}
