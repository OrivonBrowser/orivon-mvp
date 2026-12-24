// Watches every tab for a navigation to an address whose protocol has a loading screen (loading-screen-watch.ts).
import { isOriginPinnedSync, isOriginServedFromCacheSync } from '../../loader/electron/app-partitions.js'
import { watchAppRequests } from '../../loader/electron/app-request-watch.js'
import { ADDRESSES } from '../../protocols/address.js'
import { requestSlot } from '../overlays/tab-slots.js'
import { loadRouteOf } from '../verifier/verifier-subsystem.js'
import { originOf } from '../verifier/partition.js'
import { webRequestOwnerFor } from '../sessions/web-request-owner.js'
import { callsServing } from '../shell/state/integration-wait.js'
import type { ShellInstaller } from '../shell/shell-installers.js'
import { isCoverClaimed } from './claim.js'
import { LOADING_SCREEN_OVERLAY, watchLoadingScreen, type LoadingScreenDeps } from './loading-screen-watch.js'
import { pageActivities } from './page-activity.js'
import { watchPage } from './page-watch.js'

export const installLoadingScreen: ShellInstaller = {
  name: 'loading-screen',
  install: (_app, services) => {
    const deps: LoadingScreenDeps = {
      findTab: (contents) => services.windows.findTab(contents),
      ask: requestSlot,
      screenFor: (url) => ADDRESSES.loadingScreenFor(url),
      prewarm: (window) => { window.overlays.prewarm(LOADING_SCREEN_OVERLAY) },
      routeOf: (url, contents) => { const origin = originOf(url); return origin === undefined ? 'direct' : loadRouteOf(origin, contents.id) },
      watchPage: (contents) => watchPage(contents, {
        activities: pageActivities,
        requestsOf: (page) => webRequestOwnerFor(page.session),
        servingOf: (origin) => isOriginPinnedSync(origin) ? 'saved' : isOriginServedFromCacheSync(origin) ? 'checked' : undefined,
        watchApp: watchAppRequests,
        askingOf: (page) => callsServing(services.callWaits.list(), { committed: page.getURL(), pending: undefined }).at(0)?.waitWords,
        onAskingChange: services.callWaits.onChange
      }),
      claimed: isCoverClaimed
    }
    services.tabLifecycle.subscribe({
      tabCreated: (contents) => { watchLoadingScreen(contents, deps) },
      viewReplaced: (_old, contents) => { watchLoadingScreen(contents, deps) }
    })
  }
}
