// What the person can choose about the mixnet tunnels, and what each choice means to the client. Pure, read by the hidden page, the
// package's own page and the browser's side.

/** How much of Nym's decoy traffic a tunnel sends, which is what an observer of the connection learns about when the person is active (DESIGN.md says what each costs). */
export type NymPrivacy = 'balanced' | 'strongest'
export const NYM_PRIVACY_LEVELS: readonly NymPrivacy[] = ['balanced', 'strongest']
export const DEFAULT_NYM_PRIVACY: NymPrivacy = 'balanced'

export function isNymPrivacy (value: unknown): value is NymPrivacy {
  return NYM_PRIVACY_LEVELS.includes(value as NymPrivacy)
}

/** The module's `setupMixTunnel` options for each level. */
export interface MixPrivacyOptions {
  readonly disablePoissonTraffic: boolean
  readonly disableCoverTraffic: boolean
}

/** Balanced drops the steady stream of packets and keeps the loop cover traffic; strongest is Nym's own default. A value that is neither is read as strongest, the one that hides more. */
export function mixOptionsFor (privacy: NymPrivacy): MixPrivacyOptions {
  return { disablePoissonTraffic: privacy === 'balanced', disableCoverTraffic: false }
}

/** The key the level is kept and told under: in the page's storage, in what the browser lends and in what the page reports. */
export const PRIVACY_KEY = 'privacy'
/** The setting an earlier version kept the level under. */
export const EARLIER_SETTING = 'network.nym.privacy'
/** The file the browser's side keeps in `package-preferences/`, which a private window copies. */
export const PREFERENCE_FILE = 'nym-privacy.json'
