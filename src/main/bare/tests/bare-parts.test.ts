import { describe, expect, it } from 'vitest'
import { workerDeclarationOf } from '../declaration.js'
import { routeRefusal } from '../route-gate.js'
import type { RouteFacts } from '../route-gate.js'

const open: RouteFacts = { isRouted: () => false, everywhere: () => false, systemProxy: async () => 'DIRECT' }

describe('routeRefusal', () => {
  it('lets a worker start when nothing routes it and no proxy applies', async () => {
    expect(await routeRefusal(open, 'https://k.ipns.orivon')).toBeUndefined()
  })

  it('refuses an app that goes through a tunnel, and the whole browser being on one, for any origin', async () => {
    expect(await routeRefusal({ ...open, isRouted: (origin) => origin === 'https://k.ipns.orivon' }, 'https://k.ipns.orivon')).toContain('goes through a tunnel')
    expect(await routeRefusal({ ...open, everywhere: () => true }, 'http://127.0.0.1:5173')).toContain('whole browser')
  })

  it('refuses when a proxy applies, and when it cannot be said whether one does', async () => {
    expect(await routeRefusal({ ...open, systemProxy: async () => 'PROXY 10.0.0.1:3128' }, 'http://127.0.0.1:5173')).toContain('a proxy applies')
    expect(await routeRefusal({ ...open, systemProxy: async () => { throw new Error('not asked yet') } }, 'http://127.0.0.1:5173')).toContain('could not be read')
  })

  it('refuses when the routes themselves cannot be read', async () => {
    const broken: RouteFacts = { ...open, isRouted: () => { throw new Error('routes are not running') } }
    expect(await routeRefusal(broken, 'https://k.ipns.orivon')).toContain('could not be read')
  })
})

describe('workerDeclarationOf', () => {
  it('reads the pack folder and the entries', () => {
    expect(workerDeclarationOf({ capabilities: { bare: { worker: { pack: 'workers/', entries: ['main.js'] } } } })).toEqual({ pack: 'workers/', entries: ['main.js'] })
  })

  it.each([undefined, null, 3, {}, { capabilities: {} }, { capabilities: { bare: {} } }, { capabilities: { bare: { worker: { pack: 'w/' } } } }, { capabilities: { bare: { worker: { pack: 1, entries: [] } } } }, { capabilities: { bare: { worker: { pack: 'w/', entries: [1] } } } }, { capabilities: { bare: { worker: [] } } }])('reads none from %j', (manifest) => {
    expect(workerDeclarationOf(manifest)).toBeUndefined()
  })
})
