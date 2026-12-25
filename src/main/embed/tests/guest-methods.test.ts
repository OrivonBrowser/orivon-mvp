import { describe, expect, it, vi } from 'vitest'
import { restrictGuest } from '../guest-methods.js'
import type { ElementCalls, ElementRules } from '../guest-methods.js'

// What an app's `<webview>` methods may do to the page it shows: they run in the
// main process, so what they carry is judged there.

const RULES: ElementRules = { baseAllowed: async (url) => url === 'https://granted.example/', mayPaste: () => false }

function guestWith (rules: ElementRules = RULES): { loadURL: (url: string, options?: unknown) => Promise<void>, loaded: ReturnType<typeof vi.fn> } {
  const loaded = vi.fn(async (_url: string, _options?: unknown) => {})
  const guest: ElementCalls = { loadURL: loaded as ElementCalls['loadURL'], print: vi.fn(), paste: vi.fn(), pasteAndMatchStyle: vi.fn(), sendInputEvent: vi.fn() }
  restrictGuest(guest, rules)
  return { loadURL: (url, options) => guest.loadURL(url, options as never), loaded }
}

describe('a shown page\'s loadURL', () => {
  it('passes a plain load, and the request\'s own shape, as they are', async () => {
    const { loadURL, loaded } = guestWith()
    await loadURL('https://site.example/')
    await loadURL('https://site.example/', { httpReferrer: 'https://app.example/', userAgent: 'app', extraHeaders: 'x-a: 1' })
    expect(loaded.mock.calls).toEqual([
      ['https://site.example/'],
      ['https://site.example/', { httpReferrer: 'https://app.example/', userAgent: 'app', extraHeaders: 'x-a: 1' }]
    ])
  })

  it('passes a body made only of bytes the app holds', async () => {
    const { loadURL, loaded } = guestWith()
    const postData = [{ type: 'rawData', bytes: new Uint8Array([1, 2]) }]
    await loadURL('https://site.example/', { postData })
    expect(loaded).toHaveBeenCalledWith('https://site.example/', { postData })
  })

  it('refuses a body that names a file of this computer, or anything that is not bytes', async () => {
    const { loadURL, loaded } = guestWith()
    const bytes = { type: 'rawData', bytes: new Uint8Array() }
    for (const postData of [[{ type: 'file', filePath: '/home/person/notes.txt' }], [bytes, { type: 'file', filePath: '/a' }], [{ type: 'blob', blobUUID: 'u' }], 'text']) {
      await expect(loadURL('https://site.example/', { postData })).rejects.toThrow('loadURL')
    }
    expect(loaded).not.toHaveBeenCalled()
  })

  it('keeps a base URL the grant shows, and refuses one it does not', async () => {
    const { loadURL, loaded } = guestWith()
    await loadURL('data:text/html,hi', { baseURLForDataURL: 'https://granted.example/' })
    expect(loaded).toHaveBeenCalledWith('data:text/html,hi', { baseURLForDataURL: 'https://granted.example/' })
    await expect(loadURL('data:text/html,hi', { baseURLForDataURL: 'http://127.0.0.1:8080/' })).rejects.toThrow('baseURLForDataURL')
    expect(loaded).toHaveBeenCalledTimes(1)
  })

  it('leaves no unhandled rejection when nobody waits for a refused load', async () => {
    const unhandled = vi.fn()
    process.on('unhandledRejection', unhandled)
    const { loadURL } = guestWith()
    void loadURL('https://site.example/', { postData: 'text' })
    await new Promise((resolve) => { setTimeout(resolve, 10) })
    process.off('unhandledRejection', unhandled)
    expect(unhandled).not.toHaveBeenCalled()
  })

  it('passes on no option it does not know', async () => {
    const { loadURL, loaded } = guestWith()
    await loadURL('https://site.example/', { somethingElse: true })
    expect(loaded).toHaveBeenCalledWith('https://site.example/', {})
  })
})

// A silent print reaches the printer with nothing on screen, so the person is always asked.
describe('a shown page\'s print', () => {
  function printing (): { guest: ElementCalls, printed: ReturnType<typeof vi.fn> } {
    const printed = vi.fn()
    const guest: ElementCalls = { loadURL: async () => {}, print: printed, paste: vi.fn(), pasteAndMatchStyle: vi.fn(), sendInputEvent: vi.fn() }
    restrictGuest(guest, RULES)
    return { guest, printed }
  }

  it('asks the person even when the app asked for silence, keeping what else it asked', () => {
    const { guest, printed } = printing()
    guest.print({ silent: true, deviceName: 'Office', landscape: true })
    expect(printed.mock.calls).toEqual([[{ silent: false, deviceName: 'Office', landscape: true }]])
  })

  it('prints with no options at all, and keeps a callback', () => {
    const { guest, printed } = printing()
    const done = vi.fn()
    guest.print()
    guest.print(undefined, done)
    expect(printed.mock.calls).toEqual([[{ silent: false }], [{ silent: false }, done]])
  })
})

// A paste reads this computer's clipboard into the shown page, where the app can read it, so it needs the person's own input.
describe('a shown page\'s paste', () => {
  function pasting (may: boolean): { guest: ElementCalls, pasted: ReturnType<typeof vi.fn>, sent: ReturnType<typeof vi.fn>, asked: ReturnType<typeof vi.fn> } {
    const pasted = vi.fn()
    const sent = vi.fn()
    const asked = vi.fn(() => may)
    const guest: ElementCalls = { loadURL: async () => {}, print: vi.fn(), paste: pasted, pasteAndMatchStyle: pasted, sendInputEvent: sent as ElementCalls['sendInputEvent'] }
    restrictGuest(guest, { baseAllowed: async () => false, mayPaste: asked })
    return { guest, pasted, sent, asked }
  }
  const PASTES = [
    { type: 'keyDown', keyCode: 'v', modifiers: ['control'] },
    { type: 'keyDown', keyCode: 'V', modifiers: ['shift', 'meta'] },
    { type: 'rawKeyDown', keyCode: 'Insert', modifiers: ['shift'] },
    { type: 'keyDown', keyCode: 'Paste' },
    { type: 'mouseDown', x: 1, y: 1, button: 'middle' }
  ]

  it('does nothing without the person\'s own input', () => {
    const { guest, pasted, sent } = pasting(false)
    guest.paste()
    guest.pasteAndMatchStyle()
    for (const event of PASTES) void guest.sendInputEvent(event as never)
    expect(pasted).not.toHaveBeenCalled()
    expect(sent).not.toHaveBeenCalled()
  })

  it('pastes after the person\'s own input', () => {
    const { guest, pasted, sent } = pasting(true)
    guest.paste()
    guest.pasteAndMatchStyle()
    void guest.sendInputEvent(PASTES[0] as never)
    expect(pasted).toHaveBeenCalledTimes(2)
    expect(sent).toHaveBeenCalledTimes(1)
  })

  it('sends every other input as it is, asking nothing', () => {
    const { guest, sent, asked } = pasting(false)
    const others = [{ type: 'keyDown', keyCode: 'v' }, { type: 'keyDown', keyCode: 'c', modifiers: ['control'] }, { type: 'mouseDown', x: 1, y: 1, button: 'left' }, { type: 'mouseWheel', x: 1, y: 1 }]
    for (const event of others) void guest.sendInputEvent(event as never)
    expect(sent).toHaveBeenCalledTimes(others.length)
    expect(asked).not.toHaveBeenCalled()
  })
})
