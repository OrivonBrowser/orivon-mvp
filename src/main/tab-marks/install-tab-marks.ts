// Publishes the tab surface to the control channel (`ctx.tabSurface`) once the shell exists. Tied to Electron.
import { app, nativeImage, type BaseWindow, type WebContents } from 'electron'
import type { TabProgress } from '../../broker/transport/tab-surface.js'
import { publishTabSurface } from '../registry.js'
import { notificationDecisions } from '../sessions/permission-gate.js'
import type { ShellInstaller } from '../shell/shell-installers.js'
import { BADGE_PIXELS, dotBitmap } from './badge-image.js'
import { connectSurface, redrawTab, tabMarks, takeActivation } from './marks-signal.js'
import { createTabSurface } from './tab-surface-host.js'

/** Above 1 is Windows' and Linux's way of saying the length is unknown; `mode` says it to Windows. */
function setProgressBar (window: BaseWindow, value: TabProgress | null): void {
  if (window.isDestroyed()) return
  if (value === null) window.setProgressBar(-1)
  else if (value === 'busy') window.setProgressBar(2, { mode: 'indeterminate' })
  else window.setProgressBar(value)
}

/** The dock and the Linux launcher take a number; Windows takes a picture over each window's entry. */
function setBadge (count: number | 'dot', windows: readonly BaseWindow[]): void {
  if (process.platform === 'win32') {
    const overlay = count === 0 ? null : nativeImage.createFromBitmap(dotBitmap(), { width: BADGE_PIXELS, height: BADGE_PIXELS })
    for (const window of windows) if (!window.isDestroyed()) window.setOverlayIcon(overlay, count === 'dot' || count === 0 ? '' : `${String(count)} unread`)
    return
  }
  if (count === 'dot') app.setBadgeCount()
  else app.setBadgeCount(count)
}

export const installTabMarks: ShellInstaller = {
  name: 'tab-marks',
  install: (_app, services, ctx, runtime) => {
    const surface = createTabSurface<WebContents, BaseWindow>({
      marks: tabMarks,
      windowOf: (page) => page.isDestroyed() ? null : services.windows.findTab(page)?.window.window ?? null,
      redraw: (page) => { if (!page.isDestroyed()) redrawTab(page) },
      setProgressBar,
      setBadge,
      allWindows: () => services.windows.all().map((entry) => entry.window).filter((window) => !window.isDestroyed()),
      isPrivate: runtime.isPrivate,
      notificationsAllowed: (origin) => notificationDecisions().get(origin) === 'allow',
      takeActivation: (page) => takeActivation(page),
      openDevTools: async (page) => {
        if (services.windows.findTab(page)?.window.shortcutsSuspended() !== false) return false
        return await services.devtools.open(page)
      }
    })
    connectSurface(surface)
    publishTabSurface(ctx, surface)
  }
}
