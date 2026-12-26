import { createContext, runInContext } from 'node:vm'
import { describe, expect, it } from 'vitest'
import { closeWorld } from '../world/close.js'
import { PLATFORM_WORLD_APIS } from '../world/index.js'

// Each script reaches the page as its source text alone, so each is rebuilt here from that text, in a realm with only the
// language's own objects, `console`, `chrome` and `location`: installing needs no document, URL or queueMicrotask.
describe('the platform\'s page-side scripts', () => {
  const manifest = {
    manifest_version: 3, action: {},
    permissions: ['cookies', 'notifications', 'offscreen', 'tabCapture', 'webNavigation'], devtools_page: 'devtools.html'
  }

  it('each run from their own text, in order, and leave only chrome', () => {
    const errors: unknown[] = []
    const bridge = { call: async () => undefined, on: () => 1, off: () => {} }
    const realm: any = createContext({ console: { error: (e: unknown) => errors.push(e), warn: () => {} } })
    realm.chrome = { runtime: { id: 'a'.repeat(32), getManifest: () => manifest } }
    realm.location = { href: 'chrome-extension://x/page.html', pathname: '/page.html' }
    realm.__crxBridge = bridge
    for (const script of [...PLATFORM_WORLD_APIS, closeWorld]) {
      expect(() => runInContext(`(${script.toString()})()`, realm), script.name).not.toThrow()
    }
    expect(errors).toEqual([])
    expect(realm.__crx).toBeUndefined()
    expect(Object.isFrozen(realm.chrome)).toBe(true)
  })
})
