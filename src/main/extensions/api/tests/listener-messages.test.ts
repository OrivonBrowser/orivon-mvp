import { describe, expect, it, vi } from 'vitest'
import type { Session } from 'electron'

// The two listener channels are plain `on` listeners in the main process, where a throw has nothing above it to
// catch it. Both names in the message are the sender's to choose.
const listeners = new Map<string, (...args: any[]) => unknown>()

vi.mock('electron', () => ({
  app: { on: vi.fn() },
  ipcMain: { handle: vi.fn(), on: vi.fn((channel: string, fn: (...args: any[]) => unknown) => { listeners.set(channel, fn) }) }
}))

const { ExtensionRouter } = await import('../../../../../vendor/electron-chrome-extensions/src/browser/router.js')

const ID = 'a'.repeat(32)
const session = {
  extensions: { on: vi.fn(), getExtension: (id: string) => id === ID ? { id, manifest: {} } : null },
  serviceWorkers: { on: vi.fn() }
} as unknown as Session
const router = new ExtensionRouter(session)
const event = { type: 'frame', sender: { id: 1, session, once: vi.fn() }, senderFrame: {} }
// Structured clone carries it, and no string can be made of it.
const nameless = { toString: 0, valueOf: 0 }

describe.each(['crx-add-listener', 'crx-remove-listener'])('%s', (channel) => {
  it.each([
    ['event name', [ID, nameless]],
    ['extension id', [nameless, 'tabs.onUpdated']],
    ['both', [undefined, 7]]
  ])('drops a message whose %s is not a string', (_name, args) => {
    const add = vi.spyOn(router, 'addListener').mockClear()
    expect(() => listeners.get(channel)?.(event, ...args)).not.toThrow()
    expect(add).not.toHaveBeenCalled()
  })

  it('takes a message that names both', () => {
    expect(() => listeners.get(channel)?.(event, ID, 'tabs.onUpdated')).not.toThrow()
  })
})
