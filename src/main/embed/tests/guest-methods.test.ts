import { describe, expect, it, vi } from 'vitest'
import { restrictGuest } from '../guest-methods.js'
import type { ElementRules } from '../guest-methods.js'

// What an app's `<webview>` methods may do to the page it shows: they run in the
// main process, so what they carry is judged there.

const RULES: ElementRules = { baseAllowed: async (url) => url === 'https://granted.example/' }

function guestWith (rules: ElementRules = RULES): { loadURL: (url: string, options?: unknown) => Promise<void>, loaded: ReturnType<typeof vi.fn> } {
  const loaded = vi.fn(async (_url: string, _options?: unknown) => {})
  const guest = { loadURL: loaded as (url: string, options?: unknown) => Promise<void> }
  restrictGuest(guest, rules)
  return { loadURL: (url, options) => guest.loadURL(url, options), loaded }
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

  it('passes on no option it does not know', async () => {
    const { loadURL, loaded } = guestWith()
    await loadURL('https://site.example/', { somethingElse: true })
    expect(loaded).toHaveBeenCalledWith('https://site.example/', {})
  })
})
