// The one port a publishing node dials from, so that a visitor who dials it back at the same moment meets it through the router (hole punching).
// Chosen when publishing starts, held for as long as it lasts and let go when it stops. Nothing listens on it: the system answers a stranger who
// sends to it with a reset, and a packet reaches the node only after the node itself sent to that visitor from it. Durable: the trial bind and the
// random source come in.

/** The private range, which no service is assigned and a router keeps a port in when it maps a connection from it; it ends where the package's `router` grant ends (`declaration.ts`), since a dial from a port is made under that grant. */
export const FIRST_PUNCH_PORT = 49_152
export const PUNCH_PORTS = 16_000
/** How many random ports are tried before there is none to hold. */
const TRIES = 64

export interface PunchPortDeps {
  /** Whether a trial bind of the port, on every interface, succeeded. It is let go at once: a port held bound would be one a listener holds, and a dial cannot come from that. */
  readonly binds: (port: number) => boolean
  readonly random?: () => number
}

export interface PunchPort {
  /** The port held now, or none. */
  readonly current: () => number | undefined
  /** The port held, chosen first if there is none or the one held is among `avoid` (the ports the node listens on): none when no port could be found. */
  readonly hold: (avoid: readonly number[]) => number | undefined
  /** Lets the port go: the next hold chooses another. */
  readonly release: () => void
}

export function createPunchPort (deps: PunchPortDeps): PunchPort {
  let held: number | undefined

  function free (port: number): boolean {
    try {
      return deps.binds(port)
    } catch {
      return false
    }
  }

  return {
    current: () => held,

    hold: (avoid) => {
      if (held !== undefined && !avoid.includes(held)) return held
      held = undefined
      for (let attempt = 0; attempt < TRIES; attempt++) {
        const port = FIRST_PUNCH_PORT + Math.floor((deps.random ?? Math.random)() * PUNCH_PORTS)
        if (!avoid.includes(port) && free(port)) {
          held = port
          break
        }
      }
      return held
    },

    release: () => { held = undefined }
  }
}
