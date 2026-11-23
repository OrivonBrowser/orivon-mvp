import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'

beforeEach(() => { routeDomains('eth') })
afterEach(() => { routeNothing() })

const { served } = vi.hoisted(() => ({ served: new Set<string>() }))
vi.mock('../../../loader/electron/serve.js', () => ({
  isOriginServedFromCacheSync: (origin: string) => served.has(origin)
}))

const { storageMayCrossSwap } = await import('../tab-partition.js')
const { setSiteRoutes } = await import('../../route/site-routes.js')
const { partitionFor } = await import('../../../broker/grants/origin-hash.js')
const { profilePartitionFor } = await import('../../route/site-partition.js')
const { LOCAL_FILES_PARTITION } = await import('../../local-files/partition.js')

const SITE = 'https://site.example'
const OWN = partitionFor(SITE)
const NYM = profilePartitionFor('nym', SITE)
const TEMPORARY = 'orivon-route-tab-0123456789abcdef01'

afterEach(() => {
  served.clear()
  setSiteRoutes(undefined)
})

describe('storageMayCrossSwap: the sessions a page\'s sessionStorage may cross', () => {
  it('carries when the tab\'s session does not change, whatever it is', () => {
    expect(storageMayCrossSwap(`${SITE}/a`, undefined, undefined, undefined)).toBe(true)
    setSiteRoutes({ profileFor: () => 'nym' })
    expect(storageMayCrossSwap(`${SITE}/a`, NYM, NYM, undefined)).toBe(true)
  })

  it('carries between the website session a tab\'s choice gives the origin and the app\'s own partition, in both directions', () => {
    served.add(SITE)
    expect(storageMayCrossSwap(`${SITE}/a`, undefined, OWN, undefined)).toBe(true)
    expect(storageMayCrossSwap(`${SITE}/a`, OWN, undefined, undefined)).toBe(true)
    // A tab that chose the tunnel runs the website in the tunnel's profile, so that is the session the app is entered from.
    setSiteRoutes({ profileFor: () => undefined })
    expect(storageMayCrossSwap(`${SITE}/a`, NYM, OWN, 'nym')).toBe(true)
    expect(storageMayCrossSwap(`${SITE}/a`, OWN, NYM, 'nym')).toBe(true)
  })

  it('refuses a page that was loaded in a session the tab\'s choice no longer gives the website: another route saw it', () => {
    served.add(SITE)
    setSiteRoutes({ profileFor: () => undefined })
    // The tab chose Nym after the page loaded in the shared session.
    expect(storageMayCrossSwap(`${SITE}/a`, undefined, OWN, 'nym')).toBe(false)
    // The page loaded in Nym's profile and the tab has since chosen no tunnel.
    expect(storageMayCrossSwap(`${SITE}/a`, NYM, OWN, undefined)).toBe(false)
  })

  it('refuses a move of a website between sessions that differ by tunnel, which is a route boundary', () => {
    setSiteRoutes({ profileFor: () => 'nym' })
    expect(storageMayCrossSwap(`${SITE}/a`, undefined, NYM, undefined)).toBe(false)
    setSiteRoutes({ profileFor: () => undefined })
    expect(storageMayCrossSwap(`${SITE}/a`, NYM, undefined, undefined)).toBe(false)
  })

  it('refuses a temporary routed session, from it and into it, even where both ends are the same', () => {
    expect(storageMayCrossSwap(`${SITE}/a`, TEMPORARY, undefined, undefined)).toBe(false)
    expect(storageMayCrossSwap(`${SITE}/a`, undefined, TEMPORARY, undefined)).toBe(false)
    expect(storageMayCrossSwap(`${SITE}/a`, TEMPORARY, TEMPORARY, undefined)).toBe(false)
    served.add(SITE)
    expect(storageMayCrossSwap(`${SITE}/a`, TEMPORARY, OWN, undefined)).toBe(false)
    expect(storageMayCrossSwap(`${SITE}/a`, OWN, TEMPORARY, undefined)).toBe(false)
  })

  it('refuses a local file\'s session, from it and into it', () => {
    expect(storageMayCrossSwap(`${SITE}/a`, LOCAL_FILES_PARTITION, undefined, undefined)).toBe(false)
    expect(storageMayCrossSwap(`${SITE}/a`, undefined, LOCAL_FILES_PARTITION, undefined)).toBe(false)
    expect(storageMayCrossSwap(`${SITE}/a`, LOCAL_FILES_PARTITION, LOCAL_FILES_PARTITION, undefined)).toBe(false)
  })

  it('refuses an address with no origin', () => {
    expect(storageMayCrossSwap('about:blank', undefined, undefined, undefined)).toBe(false)
  })
})
