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
   * Where the browser installed it from: the address of the content it was
   * fetched from, else the origin of the site that offered it. Absent for a
   * built-in package.
   */
  readonly source?: string
  /** True for a package the browser ships (`orivon.*`). */
  readonly builtIn: boolean
}

/**
 * What a page asks `orivon.integrations.install` to add: one package, named by
 * where its files are and by their hash, so the browser fetches exactly what
 * the page was told and nothing else.
 */
export interface InstallRequest {
  /**
   * An immutable address of the package's files: the address of content by its
   * own identifier. A name, a path, a query and a fragment are refused.
   */
  readonly address: string
  /**
   * The root hash of the package's files, as `sha256:` and 64 lower-case hex
   * characters. The browser reads it back from what it fetched and refuses a
   * package whose root is another.
   */
  readonly sha256: string
  /**
   * The package name the page expects (`com.example.tools`). When given, it
   * must be the `id` of the manifest the browser fetched.
   */
  readonly package?: string
}

/**
 * How an install ended: `installed` and `updated` are what the person chose
 * in the browser's own sheet; `cancelled` is a Cancel or a closed sheet, or
 * of the notice the browser shows when what was asked for cannot be added to
 * what it holds (the package is added already, its name is another's);
 * `refused` is every other end, with no reason given, so the call cannot be
 * used to probe the browser.
 */
export type InstallOutcome = 'installed' | 'updated' | 'cancelled' | 'refused'

/**
 * `orivon.integrations`: what is installed in this browser, and a way to ask
 * for one more. `installed` needs the `integrations.list` grant; ungranted, a
 * call rejects `'denied'`. `install` needs no grant: the person's answer in
 * the browser's sheet is the consent.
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

  /**
   * Asks the person to add a package to this browser. The browser fetches
   * `request.address`, checks it against `request.sha256` and `request.package`,
   * and shows its own sheet: what the package is, who asked and what it can
   * do. Nothing is added until the person presses Add.
   *
   * A USER ACTIVATION IS REQUIRED, as the web's own pickers require one: a
   * click or key press in the calling page a moment before, which the call
   * spends. Called without one, or a second time from the same press, it
   * resolves `'refused'` and shows nothing.
   *
   * It resolves `'refused'` and shows nothing as well when: the page is not
   * a secure one, the window is private, another sheet is open in the tab, the
   * address is not an immutable one, the hash or the name does not match what
   * was fetched, a name starting `orivon.` is asked for, or the page's earlier
   * sheets were dismissed three times (it is then refused until the browser
   * restarts).
   * What this browser holds can also stand in the way: the package is added
   * already, its name belongs to a package another page added, or the version
   * is older than the one held. The browser then shows the person a notice
   * that says so, and the call resolves `'cancelled'` when they close it,
   * which counts as a dismissal.
   * `'updated'` is the answer when the same page had added the package
   * before and the person pressed Update; the version the sheet replaces goes,
   * with what it stored, and the new one keeps what the person set for it.
   */
  install(request: InstallRequest): Promise<InstallOutcome>
}
