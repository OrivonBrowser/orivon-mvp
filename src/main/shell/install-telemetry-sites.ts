// Registered in `./shell-installers.ts`: tells telemetry which site the tab in front shows, from the
// tab events the shell already raises, when telemetry runs in this process at all. The deciding is in
// `../../telemetry/site-tracker.ts`; this file only listens.
import type { BaseWindow, WebContents } from 'electron'
import { BUILTIN_ADDRESSES } from '../../protocols/builtin.js'
import { noteSite, telemetryOff } from '../../telemetry/runner.js'
import { testOverrides } from '../../telemetry/mode.js'
import { CHECKPOINT_INTERVAL_MS } from '../../telemetry/schedule.js'
import { SiteTracker } from '../../telemetry/site-tracker.js'
import { siteFactsOf } from './site-facts.js'
import type { ShellInstaller } from './shell-installers.js'

export const installTelemetrySites: ShellInstaller = {
  name: 'telemetry-sites',
  install: (_app, services) => {
    if (telemetryOff() !== undefined) return
    const tracker = new SiteTracker({
      classify: async (url) => {
        const trust = await services.windows.focused()?.siteTrustFor?.(url)
        return siteFactsOf(trust)
      },
      emit: noteSite,
      // A page of any scheme an integration serves counts as a site, as one of the web does: the address table knows which are served now.
      serves: (scheme) => BUILTIN_ADDRESSES.servesScheme(scheme),
      now: () => Date.now()
    })
    /** The tab in front in the window the person is using; cheap, because an origin is asked about once. */
    const refresh = (): void => {
      const contents = services.windows.focused()?.tabs.activeWebContents()
      tracker.show(contents === undefined || contents.isDestroyed() ? '' : contents.getURL())
    }
    const watchedPages = new WeakSet<WebContents>()
    const watchedWindows = new WeakSet<BaseWindow>()
    const watch = (contents: WebContents, window: BaseWindow | undefined): void => {
      if (!watchedPages.has(contents)) {
        watchedPages.add(contents)
        contents.on('did-navigate', refresh)
        contents.on('did-navigate-in-page', refresh)
      }
      if (window !== undefined && !watchedWindows.has(window)) {
        watchedWindows.add(window)
        window.on('focus', refresh)
      }
    }
    // A higher level that appears after the page opened (the loader coming up, a provider's verdict) is picked up here.
    setInterval(() => { tracker.refresh() }, testOverrides().tickMs ?? CHECKPOINT_INTERVAL_MS).unref()
    services.tabLifecycle.subscribe({
      tabCreated: (contents, window) => { watch(contents, window) },
      tabActivated: refresh,
      tabClosed: refresh,
      viewReplaced: (_old, contents, window) => { watch(contents, window); refresh() }
    })
  }
}
