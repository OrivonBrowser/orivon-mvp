// What a cold start opens. The one place that decides it: a feature that changes the first window
// (a session to restore, a home page, an address on the command line) is a line here, not in index.ts.
import { localFileKey } from '../../broker/policy/origin.js'
import { launchAddresses, operandsOf } from '../launch/launch-request.js'
import type { OperandDisk } from '../launch/launch-request.js'
import { placementFor } from '../window-state/placement.js'
import type { Rect } from '../window-state/placement.js'
import { fillFirst, restoreWindows, takeOffStack } from '../session-restore/startup-open.js'
import { planOpensLocalFile, planStartup } from '../session-restore/startup-plan.js'
import { homeAddress } from './home.js'
import { openNowFromBrowser } from './open-from-browser.js'
import type { ShellServices } from './shell-services.js'
import type { ShellWindowOptions } from './window-options.js'
import type { TabManager } from './tabs.js'

export interface FirstWindowInput {
  readonly services: ShellServices
  readonly isPrivate: boolean
  /** The process's own command line. */
  readonly argv: readonly string[]
  /** Whether this is a packaged build: a source run's command line starts with the app's own path, which is no operand. */
  readonly packaged?: boolean
  /** Where a path operand is read from, and how the disk is asked: the current directory and the real disk unless a test says. */
  readonly disk?: OperandDisk
  /** The screens the window may open on; needed only to restore the window's last place. */
  readonly displays?: readonly { readonly bounds: Rect }[]
  /** This start follows a restart for an update: the last session comes back whatever the start-up setting says. */
  readonly restoreSession?: boolean
  /** Opens a window; needed only to bring back the windows after the first one. */
  readonly openWindow?: (options: ShellWindowOptions) => void
  /** Fills a window whose addresses all read as nothing, when a start with no address shows something else than the new-tab page. */
  readonly empty?: (tabs: TabManager) => void
}

/**
 * How the first window is to open. The addresses a start was given (the command line, the listed pages, a kiosk's home page) are read by `first`, which the
 * window runs once web pages may load: a scheme or a name that a package of the build adds is then known. A local file reads the same before and after.
 */
export function firstWindowOptions ({ services, isPrivate, argv, packaged = true, disk, displays = [], restoreSession = false, openWindow, empty }: FirstWindowInput): ShellWindowOptions {
  const options: { -readonly [K in keyof ShellWindowOptions]: ShellWindowOptions[K] } = {}

  // A private session records no place, so it has none to restore; a kiosk fills the screen whatever was saved.
  if (!isPrivate && !services.kiosk) {
    const { place, maximized } = placementFor(services.windowState.get(), displays)
    if (place !== undefined) options.place = place
    if (maximized) options.maximized = true
  }

  // What the start-up choice opens, with the addresses on the command line after it: a person who clicked a link
  // wants that page in front, however the last session ended. A kiosk shows the launch address or the home page instead.
  const given = (): string[] => launchAddresses(argv, packaged, disk)
  const asked = operandsOf(argv, packaged).length > 0
  const isFile = (url: string): boolean => localFileKey(url) !== null
  if (services.kiosk) {
    if (given().some(isFile)) options.localFiles = true
    if (asked || services.settings.get('home.url').trim() !== '') {
      options.first = (tabs) => {
        const operands = given()
        const home = operands.length > 0 ? null : homeAddress(services.settings)
        const addresses = home === null ? operands : [home]
        if (addresses.length === 0) tabs.createTab()
        addresses.forEach((address, index) => { openNowFromBrowser(tabs, address, index === 0) })
      }
    }
    return options
  }
  // Taken once: the windows placed below and the tabs filled later come from the same choice, whatever is changed in Settings meanwhile.
  const mode = restoreSession ? 'continue' : services.settings.get('startup.mode')
  const pages = services.settings.get('startup.pages')
  const previous = services.session.previous()
  const planFor = (argvUrls: readonly string[]): ReturnType<typeof planStartup> => planStartup({ mode, pages, argvUrls, previous, isPrivate })
  const plan = planFor(given())
  const { first } = plan
  if (planOpensLocalFile(plan)) options.localFiles = true
  const listed = !isPrivate && mode === 'pages' && pages.trim() !== ''
  if (asked || listed || first.tabs.length > 0) {
    options.first = (tabs) => {
      const now = planFor(given()).first
      if (empty !== undefined && now.tabs.length === 0 && now.urls.length === 0) empty(tabs)
      else fillFirst(now)(tabs)
    }
  }
  if (first.saved !== undefined) {
    if (restoreSession) options.sessionRestored = true
    // The saved window's own size and place replace the last-used window's: they are the ones the session had.
    const saved = placementFor({ bounds: first.saved.bounds, maximized: first.saved.maximized }, displays)
    if (saved.place !== undefined) options.place = saved.place
    options.maximized = saved.maximized
    takeOffStack(services.closedTabs, openWindow === undefined ? [first.saved] : [first.saved, ...plan.more])
  }
  if (plan.more.length > 0 && openWindow !== undefined) {
    // A person who clicked a link wants that page in front: the other windows come up behind it, and it gets the
    // focus back once they are all there.
    options.after = (first) => {
      restoreWindows(plan.more, openWindow, displays, { allShown: () => { if (!first.isDestroyed()) first.focus() } })
    }
  }
  return options
}
