import { describe, expect, it, vi } from 'vitest'
import { runShellAfterStart, runShellInstallers, SHELL_INSTALLERS, type ShellInstaller } from '../shell-installers.js'

const NONE = {} as never

describe('SHELL_INSTALLERS', () => {
  it('names each installer once', () => {
    const names = SHELL_INSTALLERS.map((installer) => installer.name)
    expect(new Set(names).size).toBe(names.length)
    expect(names).toEqual([
      'agent-asks', 'agent-panel', 'app-setup', 'auth', 'browser-identity', 'choosers', 'confirmations', 'content-settings', 'default-browser-ask', 'display-capture', 'display-capture-ui', 'name-gateway-redirect',
      'focus', 'form-watch', 'gui-links', 'integration-host-seal-seam', 'launcher-menu', 'load-errors', 'loading-screen', 'marks', 'media-grants', 'memory-saver', 'navigation-notes', 'page-doors-list', 'page-install', 'page-tabs', 'privacy-net', 'questions', 'reader', 'referrer-policy-watch', 'sandbox-notice', 'score-filter-gate', 'score-marks', 'session-storage-handoff', 'side-panel',
      'site-permissions', 'site-sessions', 'site-storage-seam', 'tab-groups', 'tab-marks', 'tab-slots', 'tab-tunnel', 'tab-visibility', 'telemetry-sites', 'update-notice', 'widgets'
    ])
  })

  it('registers the app media asker before the per-site asker, which refuses every app origin', () => {
    const names = SHELL_INSTALLERS.map((installer) => installer.name)
    expect(names.indexOf('media-grants')).toBeGreaterThanOrEqual(0)
    expect(names.indexOf('media-grants')).toBeLessThan(names.indexOf('site-permissions'))
  })

  it('runs every reserved installer without touching the app, the services or the context', () => {
    const untouched = new Proxy({}, { get: () => { throw new Error('an installer touched its arguments') } })
    expect(() => { runShellInstallers(untouched as never, untouched as never, untouched as never, untouched as never) }).not.toThrow()
  })
})

describe('runShellInstallers', () => {
  it('passes the app, the services, the context and the runtime, in registration order', () => {
    const order: string[] = []
    const make = (name: string): ShellInstaller => ({ name, install: (...args) => { order.push(name); expect(args).toHaveLength(4) } })
    runShellInstallers(NONE, NONE, NONE, NONE, [make('a'), make('b')])
    expect(order).toEqual(['a', 'b'])
  })

  it('logs an installer that throws by name and still runs the ones after it', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      const later = vi.fn()
      runShellInstallers(NONE, NONE, NONE, NONE, [{ name: 'broken', install: () => { throw new Error('boom') } }, { name: 'fine', install: later }])
      expect(later).toHaveBeenCalledOnce()
      expect(error.mock.calls[0]?.[0]).toContain('broken')
    } finally {
      error.mockRestore()
    }
  })
})

describe('runShellAfterStart', () => {
  it('runs only what an installer set to run after the start, in registration order, and not at install', () => {
    const order: string[] = []
    const make = (name: string): ShellInstaller => ({ name, install: () => { order.push(`${name} installs`) }, afterStart: (...args) => { order.push(`${name} after`); expect(args).toHaveLength(4) } })
    const plain: ShellInstaller = { name: 'plain', install: () => { order.push('plain installs') } }
    runShellAfterStart(NONE, NONE, NONE, NONE, [make('a'), plain, make('b')])
    expect(order).toEqual(['a after', 'b after'])
  })

  it('logs an installer that throws by name and still runs the ones after it', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      const later = vi.fn()
      runShellAfterStart(NONE, NONE, NONE, NONE, [{ name: 'broken', install: () => {}, afterStart: () => { throw new Error('boom') } }, { name: 'fine', install: () => {}, afterStart: later }])
      expect(later).toHaveBeenCalledOnce()
      expect(error.mock.calls[0]?.[0]).toContain('broken')
    } finally {
      error.mockRestore()
    }
  })
})
