// The bar a window shows when this process runs without Chromium's sandbox: the Linux launch script of the AppImage and
// the one-line install adds --no-sandbox where the system allows no other way, and the person is to know. It belongs to
// the window, stays through tabs and pages, and Dismiss puts it away for this run.
import type { App } from 'electron'
import type { OverlayDef } from '../overlays/overlay-types.js'
import type { ShellInstaller } from './shell-installers.js'
import type { TabLifecycle } from './tab-lifecycle.js'
import type { ShellWindow } from './window-registry.js'

export const SANDBOX_NOTICE_OVERLAY = 'sandbox-notice'
const BAR_WIDTH = 560
const BAR_HEIGHT = 44

/** A run from source without the sandbox is a developer's own choice; only an installed program warns. */
export function runsUnsandboxed (app: Pick<App, 'isPackaged' | 'commandLine'>): boolean {
  return app.isPackaged && app.commandLine.hasSwitch('no-sandbox')
}

export class SandboxNotices {
  private readonly told = new WeakSet<ShellWindow>()
  private dismissed = false
  private windows: () => readonly ShellWindow[] = () => []

  /** Every window has a tab from its first moment, so its first one is when it is told. */
  follow (lifecycle: TabLifecycle, windows: () => readonly ShellWindow[]): void {
    this.windows = windows
    lifecycle.subscribe({
      tabCreated: (_contents, base) => {
        const window = windows().find((entry) => entry.window === base)
        if (window === undefined || this.dismissed || this.told.has(window)) return
        this.told.add(window)
        window.overlays.show(SANDBOX_NOTICE_OVERLAY)
      }
    })
  }

  private dismiss (): void {
    this.dismissed = true
    for (const window of this.windows()) window.overlays.close(SANDBOX_NOTICE_OVERLAY)
  }

  readonly overlay: OverlayDef = {
    name: SANDBOX_NOTICE_OVERLAY,
    placement: { kind: 'area', at: 'top-center', width: BAR_WIDTH },
    surface: 'panel',
    focus: 'never',
    layer: 'bar',
    closeOn: { blur: false, tabSwitch: false, navigation: false, layout: false },
    keep: 'fresh',
    height: { initial: BAR_HEIGHT, min: BAR_HEIGHT, max: BAR_HEIGHT },
    attach: () => ({
      show: () => ({}),
      request: (command) => {
        if ((command as { type?: unknown } | null)?.type === 'dismiss') this.dismiss()
        return undefined
      }
    })
  }
}

export const sandboxNotices = new SandboxNotices()

export const installSandboxNotice: ShellInstaller = {
  name: 'sandbox-notice',
  install: (app, services) => {
    // A kiosk shows no chrome, and whoever stands at it can do nothing about this.
    if (!runsUnsandboxed(app) || services.kiosk) return
    sandboxNotices.follow(services.tabLifecycle, () => services.windows.all())
  }
}
