// How core reads the two settings of the node it publishes through that the host's lookup and the report still read, without holding them: the package that owns them (src/packages/ipfs/)
// fills the hook once, when the standards are installed. Until then, and in a unit test, the defaults answer. Core names no setting key: what an earlier version kept in the browser's
// own settings reaches the node's page once through the listing's carry (`../integration-host/carry-offer.ts`), and a change the person makes on the package's page is the package's.

export interface NodeSettingsPort {
  /** Whether the node may ask a lookup service, as well as its network, who holds a site. */
  readonly lookupService: () => boolean
  /** The circuit relay a published site is reached through, empty for none. */
  readonly publishRelay: () => string
}

const NONE: NodeSettingsPort = {
  lookupService: () => true,
  publishRelay: () => ''
}

let current: NodeSettingsPort = NONE

export function setNodeSettings (next: NodeSettingsPort): void {
  current = next
}

/** The settings of the node, as the package that owns them gives them. */
export function nodeSettings (): NodeSettingsPort {
  return current
}

/** Takes the package's settings away; for a test. */
export function clearNodeSettings (): void {
  current = NONE
}
