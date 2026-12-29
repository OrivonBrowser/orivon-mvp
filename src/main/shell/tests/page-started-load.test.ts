import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import type { WebContents } from 'electron'

let handler: ((details: unknown, current: unknown) => Promise<{ requestHeaders: Record<string, string> }>) | undefined
const remove = vi.fn()
vi.mock('../../sessions/web-request-owner.js', () => ({
  webRequestOwnerFor: () => ({ onBeforeSendHeaders: (_o: number, _f: unknown, _m: unknown, run: typeof handler) => { handler = run; return { remove } } })
}))

const { fromAnotherSite, loadForPage, withoutStrictCookies } = await import('../page-started-load.js')

const TARGET = 'https://shop.example/account'

describe('a load main makes for a page of another site', () => {
  it('is one another registrable domain or scheme started, and nothing typed or of the same site', () => {
    expect(fromAnotherSite('https://news.example/a', TARGET)).toBe(true)
    expect(fromAnotherSite('http://shop.example/a', TARGET)).toBe(true)
    expect(fromAnotherSite('https://www.shop.example/a', TARGET)).toBe(false)
    expect(fromAnotherSite(undefined, TARGET)).toBe(false)
    expect(fromAnotherSite('orivon-shell://renderer/newtab/index.html', TARGET)).toBe(false)
  })

  it('keeps every cookie but the Strict ones', () => {
    expect(withoutStrictCookies('s=1; l=2; s=3', [{ name: 's', value: '1' }])).toBe('l=2; s=3')
  })

  it('takes them off that load and its redirects only, and then leaves the session alone', async () => {
    const jar = [{ name: 's', value: '1', sameSite: 'strict' }, { name: 'l', value: '1', sameSite: 'lax' }]
    const wc = Object.assign(new EventEmitter(), { id: 7, session: { cookies: { get: async () => jar } } })
    loadForPage(wc as unknown as WebContents, 'https://news.example/', TARGET)
    const sent = async (id: number): Promise<string | undefined> => (await handler?.({ id, webContentsId: 7, resourceType: 'mainFrame', url: TARGET }, { requestHeaders: { Cookie: 's=1; l=1' } }))?.requestHeaders['Cookie']
    expect(await sent(1)).toBe('l=1')
    expect(await sent(1)).toBe('l=1')
    expect(await sent(2)).toBe('s=1; l=1')
    wc.emit('did-navigate')
    expect(remove).toHaveBeenCalledOnce()
  })
})
