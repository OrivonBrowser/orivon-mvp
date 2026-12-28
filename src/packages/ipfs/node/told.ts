// Whether the node holds something it announces or names, as the node's page knows it: the node is held awake while it does, and a launch that finds it held starts the node with its port. The publish port
// (`publish-port.ts`) asks the router for its port only for a node that holds something or just heard a yes, so until the page has said either, no port is asked for. Durable: no clock and no browser in it.

export interface ToldOfPublishing {
  /** Whether the node holds something it announces or names, as this page knows it. False until the page has said so. */
  readonly held: () => boolean
  /** The same word, as the lifecycle reads it to keep the node awake. */
  readonly holds: () => boolean
  /** What this page knows of what the node holds now (`publishing`'s roots and names, and the names sites keep); true when what `holds` says changed. */
  readonly hold: (now: boolean) => boolean
}

export function createToldOfPublishing (): ToldOfPublishing {
  let own = false
  return {
    held: () => own,
    holds: () => own,
    hold: (now) => {
      const before = own
      own = now
      return own !== before
    }
  }
}
