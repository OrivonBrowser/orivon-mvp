// Transcribed from docs/architecture/capability-api.md's "v0 surface" section.
//
// app.ts - What an app can ask about itself
//
// Held in its own file so capability-api.ts stays under the source-size
// limit; `Orivon.app` and `Orivon.site` there are the only members that
// point here.

import type { Grant, Manifest, Pattern } from './manifest.js'
import type { ResourcesCapability } from './resources.js'

export interface OrivonApp {
  /**
   * `LIMITS.undeclaredResources`: what the app may use without declaring
   * `capabilities.resources`. Present means this browser has that capability;
   * absent, its own fixed limits apply.
   */
  readonly undeclaredResources?: Readonly<Required<ResourcesCapability>>
  /**
   * The version of the telemetry notice this browser asks people under, a whole
   * number that grows when the notice changes. It says what an acceptance could
   * have covered, never whether this person accepted. Absent in a browser older
   * than the member, whose notice is version 6 or earlier.
   */
  readonly telemetryNotice?: number
  manifest(): Promise<Manifest>
  /** What was ACTUALLY granted, which is a subset of what the manifest declares. */
  grants(): Promise<readonly Grant[]>
  /** May prompt the user. Resolves false if declined or not declared. */
  requestGrant(capability: CapabilityRequest): Promise<boolean>
  /**
   * Hears each link the person sent to THIS app: a URL whose scheme the
   * manifest declares in `protocols` and that the person chose to open here.
   * Every URL is delivered as the shell received it, after the shell checked
   * it against that scheme's grammar and the length bound; the app still
   * treats the string as untrusted input. The listener runs once per URL.
   *
   * URLs routed before the page registers a listener (the app was not open)
   * wait, and reach the first listener that registers, in the order they
   * were routed. A reload or a second listener does not deliver a URL again.
   * Returns a function that removes this listener.
   */
  onOpenUrl(listener: (url: string) => void): () => void
  /**
   * Asks the person to make this app the default for `scheme`, so a link of
   * that scheme opens here without the question each time. Needs transient
   * user activation (a click or a key press in the page). Resolves true when
   * the app is the default afterwards, which includes the person already
   * having chosen it, and false when the person declined, when `scheme` is
   * not in the manifest's `protocols`, or when it is a scheme Orivon never
   * routes to an app (`http`, `https`, `file`, `javascript`, `orivon*`).
   * Rejects `'invalid'` for a value that is not a scheme name.
   */
  requestSchemeHandler(scheme: string): Promise<boolean>
  /** Whether the person has chosen this app as the default for `scheme`. False for a scheme the manifest does not declare. */
  isSchemeHandler(scheme: string): Promise<boolean>
  /**
   * This computer's id for this site: 64 lower-case hex characters, the same on
   * every call, every restart, in every profile and every OS account of this
   * computer, after a reinstall, and after the person clears the site's data,
   * and different for every other site. It is made from the install id the
   * usage statistics already send and this origin alone, so no site can
   * recover the install id or match its id with another site's; the statistics
   * server, which receives the install id, can compute any site's value, to
   * confirm that an id belongs to an install that sends usage statistics.
   * Needs the `install.id` grant.
   *
   * Rejects `'denied'` with no live `install.id` grant, and `'unavailable'`
   * while the person has usage statistics off (they never turned them on, or
   * turned them off later), and in a private window: the id exists only where
   * usage statistics run.
   */
  clientId(): Promise<string>
  /**
   * Shows how far a long piece of work is, on the app's tab and on the
   * browser's icon in the taskbar where the system has a place for it: a
   * number from 0 to 1, `'busy'` for work of unknown length, `null` to take it
   * away. A page that reloads, navigates or closes takes its own away. Nothing
   * is shown on the taskbar for a private window. Rejects `'invalid'` for any
   * other value.
   *
   * A count (unread messages) is the web's own `navigator.setAppBadge`, which
   * works for an app here as it does for one installed in another browser.
   *
   * `undefined` in a browser that does not offer it.
   */
  setProgress(value: number | 'busy' | null): Promise<void>
  /**
   * Opens the browser's own developer tools for this tab, as the person's F12
   * does, for an app that has a menu item for them. Needs transient user
   * activation. The app learns nothing of what they show and cannot close or
   * drive them. Resolves false when nothing was opened: no activation, or
   * developer tools are off in this browser.
   *
   * `undefined` in a browser that does not offer it.
   */
  openDevTools(): Promise<boolean>
}

export interface CapabilityRequest {
  readonly capability: string
  readonly patterns?: readonly Pattern[]
}

/**
 * The object `orivon.site` names: in a page, the very object `orivon.app` is,
 * under the name of the Web3site it describes; inside a Worker each name
 * forwards to that same object. A page may use either name.
 */
export type OrivonSite = OrivonApp
