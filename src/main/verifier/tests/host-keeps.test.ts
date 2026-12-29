import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NameRouter } from '../../../protocols/name-router.js'
import { keepNamesCarriedOutside } from '../host-keeps.js'
import { onNameSchemeChange } from '../name-scheme-events.js'
import { VerifierStore } from '../verifier-store.js'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'

// A `.eth` name is the browser's own while a name resolver of `.eth` is on the integration path.
beforeEach(() => { routeDomains('eth') })
afterEach(() => { routeNothing() })

const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

function rig (): { router: NameRouter, store: VerifierStore, changed: () => number, stop: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'orivon-host-keeps-'))
  dirs.push(dir)
  const store = new VerifierStore(join(dir, 'verifier'))
  const router = new NameRouter()
  router.setGroups([{ key: '.eth', rows: [{ kind: 'integration', id: 'builtin:ens', state: 'on' }, { kind: 'engine', id: 'builtin:engine', state: 'on' }] }])
  let count = 0
  const unsubscribe = onNameSchemeChange(() => { count++ })
  const stopKeeping = keepNamesCarriedOutside(router, () => store)
  return { router, store, changed: () => count, stop: () => { stopKeeping(); unsubscribe() } }
}

describe('a name a front carried outside the verifier', () => {
  it('is kept as shown by its own URL when the chain gave an address or the engine answered, and announced once', () => {
    const { router, store, changed, stop } = rig()
    router.record('addr.eth', 'address', undefined)
    router.record('addr.eth', 'address', undefined)
    router.record('engine.eth', 'engine', undefined)
    expect(store.nameScheme('addr.eth')).toBe('https')
    expect(store.nameScheme('engine.eth')).toBe('https')
    expect(changed()).toBe(2)
    stop()
  })

  it('replaces the scheme it was shown under, since the page that loads now is not served by the verifier', () => {
    const { router, store, changed, stop } = rig()
    store.saveNameScheme('moved.eth', 'ipfs')
    router.record('moved.eth', 'address', undefined)
    expect(store.nameScheme('moved.eth')).toBe('https')
    expect(changed()).toBe(1)
    stop()
  })

  it('keeps nothing for a name the verifier serves, which says what it was found under itself', () => {
    const { router, store, changed, stop } = rig()
    router.record('page.eth', 'content', undefined)
    expect(store.nameScheme('page.eth')).toBeUndefined()
    expect(changed()).toBe(0)
    stop()
  })

  it('keeps nothing for a host that is no top-level-domain name, and nothing once stopped', () => {
    const { router, store, changed, stop } = rig()
    router.record('example.com', 'address', undefined)
    expect(store.nameScheme('example.com')).toBeUndefined()
    stop()
    router.record('late.eth', 'address', undefined)
    expect(store.nameScheme('late.eth')).toBeUndefined()
    expect(changed()).toBe(0)
  })
})
