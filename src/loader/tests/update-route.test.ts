// The facts an update carries about the integrations a site declares: what is new, what asks for more,
// and what differs at all (`integrationsChangedBetween`), and that `load()` hands them to the result.

import { describe, expect, it } from 'vitest'
import type { Integration, Manifest } from '../../contracts/index.js'
import { createLoader } from '../index.js'
import type { LoadContext, LoadResult } from '../index.js'
import { integrationsChangedBetween } from '../update-route.js'
import { MANIFEST_URL, ORIGIN, PUBLIC_RESOLVER, manifestJson, memoryStorage, stubFetch, utf8 } from './test-helpers.js'

const NO_GRANTS: LoadContext = { grantedPatterns: {}, versionFloor: '0.0.0', acknowledgedRollbackVersion: undefined }

const node: Integration = { type: 'network-node', id: 'node', name: 'Node', codes: ['BTC_NET_0_1'], uses: [{ code: 'BTC_0_1', optional: true, why: 'Sign.' }] }
const dashboard: Integration = { type: 'dashboard', id: 'home', name: 'Home' }

function manifestWith (integrations?: readonly Integration[]): Manifest {
  return { orivonApiVersion: 0, id: 'app.test', name: 'Test', version: '1.0.0', entry: 'index.html', capabilities: {}, ...(integrations === undefined ? {} : { integrations }) }
}

describe('integrationsChangedBetween', () => {
  it.each([
    ['nothing declared either time', undefined, undefined],
    ['the same declaration', [node], [node]],
    ['a declaration written with its keys in another order', [node], [{ uses: node.uses, codes: ['BTC_NET_0_1'], name: 'Node', id: 'node', type: 'network-node' } as Integration]],
    ['an integration taken away', [node, dashboard], [node]]
  ])('reports nothing for %s', (_label, before, after) => {
    expect(integrationsChangedBetween(manifestWith(before), manifestWith(after))).toBeUndefined()
  })

  it('names an integration under a new id as added, whether or not the site declared any before', () => {
    expect(integrationsChangedBetween(manifestWith(), manifestWith([node]))).toEqual({ added: [{ id: 'node', type: 'network-node' }], widened: [], hashChanged: [] })
    expect(integrationsChangedBetween(manifestWith([node]), manifestWith([node, dashboard]))?.added).toEqual([{ id: 'home', type: 'dashboard' }])
  })

  it('names background execution newly asked for', () => {
    const facts = integrationsChangedBetween(manifestWith([node]), manifestWith([{ ...node, background: true }]))
    expect(facts).toEqual({ added: [], widened: [{ id: 'node', background: true }], hashChanged: ['node'] })
  })

  it('names a code newly used, and an optional one made mandatory', () => {
    const more: Integration = { ...node, uses: [{ code: 'BTC_0_1', why: 'Sign.' }, { code: 'XMR_0_1', optional: true, why: 'Pay.' }] }
    expect(integrationsChangedBetween(manifestWith([node]), manifestWith([more]))?.widened).toEqual([{ id: 'node', uses: ['BTC_0_1', 'XMR_0_1'] }])
  })

  it('does not count a code made optional or dropped as asking for more, but still reports the hash', () => {
    const less: Integration = { ...node, uses: [{ code: 'BTC_0_1', optional: true, why: 'Another reason.' }] }
    expect(integrationsChangedBetween(manifestWith([node]), manifestWith([less]))).toEqual({ added: [], widened: [], hashChanged: ['node'] })
  })

  it('names an integration whose type changed under the same id as added and as a hash change', () => {
    const turned: Integration = { type: 'dashboard', id: 'node', name: 'Node' }
    expect(integrationsChangedBetween(manifestWith([node]), manifestWith([turned]))).toEqual({ added: [{ id: 'node', type: 'dashboard' }], widened: [], hashChanged: ['node'] })
  })

  it('names a device filter an account newly lists', () => {
    const account: Integration = { type: 'account', id: 'ledger', name: 'Ledger', descriptors: [{ algorithm: { mode: 'ecdsa', scheme: 'secp256k1', capabilities: ['sign'] }, key: { keyList: ['m/{*}'], held: 'device' }, context: { maxPayloadSize: 4096 } }], hid: [{ vendorId: 0x2c97 }] }
    const more: Integration = { ...account, hid: [{ vendorId: 0x2c97 }, { vendorId: 0x1209 }] }
    expect(integrationsChangedBetween(manifestWith([account]), manifestWith([more]))?.widened).toEqual([{ id: 'ledger', hid: true }])
    expect(integrationsChangedBetween(manifestWith([more]), manifestWith([account]))?.widened).toEqual([])
  })

  it('names another hosting', () => {
    const facts = integrationsChangedBetween(manifestWith([node]), manifestWith([{ ...node, hosting: 'data' }]))
    expect(facts?.widened).toEqual([{ id: 'node', hosting: true }])
  })

  it('reports a changed declaration that widens nothing as a hash change alone', () => {
    const facts = integrationsChangedBetween(manifestWith([node]), manifestWith([{ ...node, name: 'Bitcoin node' }]))
    expect(facts).toEqual({ added: [], widened: [], hashChanged: ['node'] })
  })
})

describe('load() hands an update the integration facts', () => {
  const declared = [{ type: 'dashboard', id: 'home', name: 'Home' }]
  const widened = [{ type: 'dashboard', id: 'home', name: 'Home', background: true }]

  async function load (storage: ReturnType<typeof memoryStorage>, integrations: unknown, page = '<!doctype html>'): Promise<LoadResult> {
    const routes = { [MANIFEST_URL]: { body: utf8(manifestJson({ integrations })) }, [`${ORIGIN}/index.html`]: { body: utf8(page) } }
    return await createLoader({ fetch: stubFetch(routes), storage, now: () => 1, resolve: PUBLIC_RESOLVER }).load(ORIGIN, NO_GRANTS)
  }

  it('carries none on a first install or on an unchanged re-install', async () => {
    const storage = memoryStorage()
    const first = await load(storage, declared)
    expect(first.outcome).toBe('installed')
    expect('integrationsChanged' in first).toBe(false)
    const again = await load(storage, declared)
    expect(again.outcome).toBe('installed')
    expect('integrationsChanged' in again).toBe(false)
  })

  it('carries them on an update that changed only the declaration, which is a changed bundle and so asks again', async () => {
    const storage = memoryStorage()
    await load(storage, declared)
    const updated = await load(storage, widened)
    expect(updated.outcome).toBe('needs-reconsent')
    expect(updated.outcome === 'needs-reconsent' && updated.integrationsChanged).toEqual({ added: [], widened: [{ id: 'home', background: true }], hashChanged: ['home'] })
  })

  it('carries them when the page changed too', async () => {
    const storage = memoryStorage()
    await load(storage, declared)
    const updated = await load(storage, widened, '<!doctype html><!-- changed -->')
    expect(updated.outcome).toBe('needs-reconsent')
    expect(updated.outcome === 'needs-reconsent' && updated.integrationsChanged?.hashChanged).toEqual(['home'])
  })
})
