import { describe, expect, it } from 'vitest'
import type { App } from 'electron'
import type { OverlayWindow } from '../../overlays/overlay-types.js'
import { SANDBOX_NOTICE_OVERLAY, SandboxNotices, runsUnsandboxed } from '../sandbox-notice.js'
import { TabLifecycle } from '../tab-lifecycle.js'
import type { ShellWindow } from '../window-registry.js'

const app = (packaged: boolean, switches: string[]): Pick<App, 'isPackaged' | 'commandLine'> =>
  ({ isPackaged: packaged, commandLine: { hasSwitch: (name: string) => switches.includes(name) } }) as never

function window (): { window: ShellWindow, open: Set<string>, shows: () => number } {
  const open = new Set<string>()
  let shows = 0
  const entry = {
    window: { isDestroyed: () => false },
    overlays: {
      show: (name: string) => { open.add(name); shows++ },
      close: (name: string) => { open.delete(name) }
    }
  } as unknown as ShellWindow
  return { window: entry, open, shows: () => shows }
}

function rig (): { notices: SandboxNotices, tabIn: (entry: ShellWindow) => void, windows: ShellWindow[] } {
  const windows: ShellWindow[] = []
  const lifecycle = new TabLifecycle()
  const notices = new SandboxNotices()
  notices.follow(lifecycle, () => windows)
  return { notices, windows, tabIn: (entry) => { lifecycle.tabCreated({} as never, entry.window) } }
}

describe('runsUnsandboxed', () => {
  it('is a packaged program started with --no-sandbox, and nothing else', () => {
    expect(runsUnsandboxed(app(true, ['no-sandbox']))).toBe(true)
    expect(runsUnsandboxed(app(true, []))).toBe(false)
    expect(runsUnsandboxed(app(false, ['no-sandbox']))).toBe(false)
  })
})

describe('the notice that the sandbox is off', () => {
  it('shows in each window, once, however many tabs it gets', () => {
    const { tabIn, windows } = rig()
    const one = window()
    const two = window()
    windows.push(one.window, two.window)
    tabIn(one.window)
    tabIn(one.window)
    tabIn(two.window)
    expect([one.shows(), two.shows()]).toEqual([1, 1])
    expect(one.open.has(SANDBOX_NOTICE_OVERLAY)).toBe(true)
  })

  it('goes from every window when dismissed, and shows in no later one this run', () => {
    const { notices, tabIn, windows } = rig()
    const one = window()
    const two = window()
    const later = window()
    windows.push(one.window, two.window)
    tabIn(one.window)
    tabIn(two.window)
    const handler = notices.overlay.attach({ window: one.window } as unknown as OverlayWindow)
    handler.request({ type: 'something-else' })
    expect(one.open.size).toBe(1)
    handler.request({ type: 'dismiss' })
    expect([one.open.size, two.open.size]).toEqual([0, 0])
    windows.push(later.window)
    tabIn(later.window)
    expect(later.shows()).toBe(0)
  })

  it('stays through tab switches and navigations', () => {
    expect(new SandboxNotices().overlay.closeOn).toEqual({ blur: false, tabSwitch: false, navigation: false, layout: false })
  })
})
