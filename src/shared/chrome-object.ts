// What Chromium's browser layer puts on every page's `window.chrome` and Electron's build leaves out: `loadTimes()`, `csi()`
// and `app`. Websites read them, and some players stop a video when they are missing. Every answer is the document's own or
// a plain fact: the times come from its Performance API, and `app` says that no Chrome app is installed, which is true here.

/**
 * Runs in a page's main world, from its source text, so it closes over nothing in this module. The tab's preload gives it to
 * the top frame before any page script (src/preload/chrome-object.ts); a frame below has no preload, and gets it from the
 * browser process when its document commits (src/main/shell/frame-chrome-object.ts). A member that is already there stays.
 *
 * Two things Chromium answers from its network stack are not told to a page: a form's navigation reads `Other` here, and
 * `wasNpnNegotiated` is true for HTTP/2 and HTTP/3 only.
 */
export function installChromeObject (): void {
  const page = window as unknown as { chrome?: Record<string, unknown> }
  // Chromium's are native. A Proxy's source text reads as native code; name, length and `prototype` stay the target's.
  const native = <F extends Function>(fn: F): F => new Proxy(fn, {})
  const navigation = (): PerformanceNavigationTiming | undefined =>
    performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined

  const members = {
    // Passed as arguments, so that they have no name, as Chromium's have none.
    loadTimes: native(function () {
      const { timing } = performance
      const { type, nextHopProtocol: protocol = '' } = navigation() ?? {}
      const paint = performance.getEntriesByName('first-paint')[0]
      const multiplexed = protocol === 'h2' || protocol === 'h3'
      return {
        requestTime: timing.navigationStart / 1000,
        startLoadTime: timing.navigationStart / 1000,
        commitLoadTime: timing.responseStart / 1000,
        finishDocumentLoadTime: timing.domContentLoadedEventEnd / 1000,
        finishLoadTime: timing.loadEventEnd / 1000,
        firstPaintTime: paint === undefined ? 0 : Math.round(timing.navigationStart + paint.startTime) / 1000,
        firstPaintAfterLoadTime: 0,
        navigationType: type === 'reload' ? 'Reload' : type === 'back_forward' ? 'BackForward' : 'Other',
        wasFetchedViaSpdy: multiplexed,
        wasNpnNegotiated: multiplexed,
        npnNegotiatedProtocol: multiplexed ? protocol : 'unknown',
        wasAlternateProtocolAvailable: false,
        connectionInfo: protocol === '' ? 'unknown' : protocol
      }
    }),
    csi: native(function () {
      const { timing } = performance
      const type = navigation()?.type
      // The transition numbers Chromium gives: 16 a reload, 6 back or forward, 15 any other load.
      return {
        startE: timing.navigationStart,
        onloadT: timing.domContentLoadedEventEnd,
        pageT: performance.now(),
        tran: type === 'reload' ? 16 : type === 'back_forward' ? 6 : 15
      }
    }),
    app: {
      isInstalled: false,
      getDetails () { return null },
      getIsInstalled () { return false },
      installState (...args: unknown[]) {
        const [callback] = args
        if (callback === undefined || callback === null) return
        if (typeof callback !== 'function') throw new TypeError('Error in invocation of app.installState(optional function callback): ')
        setTimeout(() => { (callback as (state: string) => void)('not_installed') }, 0)
      },
      runningState () { return 'cannot_run' },
      InstallState: { DISABLED: 'disabled', INSTALLED: 'installed', NOT_INSTALLED: 'not_installed' },
      RunningState: { CANNOT_RUN: 'cannot_run', READY_TO_RUN: 'ready_to_run', RUNNING: 'running' }
    }
  }

  const app = members.app as unknown as Record<string, Function>
  for (const name of ['getDetails', 'getIsInstalled', 'installState', 'runningState']) app[name] = native(app[name] as Function)

  if (typeof page.chrome !== 'object' || page.chrome === null) {
    Object.defineProperty(window, 'chrome', { value: {}, writable: true, enumerable: true, configurable: true })
  }
  for (const [name, value] of Object.entries(members)) {
    if (page.chrome !== undefined && !Object.hasOwn(page.chrome, name)) page.chrome[name] = value
  }
}
