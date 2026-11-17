// Transcribed from docs/architecture/capability-api.md's "v0 surface" section.
//
// installed.ts - Reading what is installed in this browser
//
// Held in its own file so capability-api.ts stays under the source-size
// limit; `Orivon.integrations` there is the only member that points here.

import type { IntegrationType } from './integrations.js'

/**
 * One package, or one integration a site offers on its own, as this browser
 * holds it now. A built-in package is the browser's own; an installed one is
 * what one site offered, under the name its manifest's `id` gives it.
 */
export interface InstalledPackage {
  /**
   * The package's name: the reverse-DNS `id` of the manifest that offered it
   * (`com.example.tools`), or `orivon.<name>` for a built-in package. One
   * browser holds a name for one site at a time.
   */
  readonly package: string
  /** What a person reads for the package: its title. Self-asserted by the site that offered it, so show it as claimed. */
  readonly name: string
  /** `Manifest.version` of the bundle the browser holds for it. Absent for a built-in package, which moves with the browser, and for an installed one whose manifest the browser did not keep. */
  readonly version?: string
  /**
   * The root hash of the bundle the browser holds for it, as 64 lower-case hex
   * characters. Absent for a built-in package, and for an installed one whose
   * files the browser did not pin.
   */
  readonly sha256?: string
  /** The distinct integration types the package's members implement, in the order of `INTEGRATION_TYPES`. */
  readonly types: readonly IntegrationType[]
  /** How many integrations the package holds, counting each member its page lists. */
  readonly members: number
  /**
   * Where the browser installed it from: `ipfs://<cid>` or `bzz://<reference>`
   * when it was fetched from content, else the origin of the site that offered
   * it. Absent for a built-in package.
   */
  readonly source?: string
  /** True for a package the browser ships (`orivon.*`). */
  readonly builtIn: boolean
}

/**
 * `orivon.integrations`: what is installed in this browser. Needs the
 * `integrations.list` grant; ungranted, a call rejects `'denied'`.
 */
export interface OrivonIntegrations {
  /**
   * The packages and the integrations installed in this browser, built-ins
   * included, one entry for each. Nothing else about the person is in the
   * answer: no grant, no setting, no data a site holds and no order the person
   * chose. The list is as long as what the browser holds, so a page that
   * shows it should expect a long one. The same list is given to every site
   * that holds the grant, so two of them can tell they see the same person
   * from it.
   *
   * Rejects `'denied'` with no live `integrations.list` grant, and
   * `'unavailable'` in a private window: its integrations are the profile's,
   * so the list would link the private session to the profile.
   */
  installed(): Promise<readonly InstalledPackage[]>
}
