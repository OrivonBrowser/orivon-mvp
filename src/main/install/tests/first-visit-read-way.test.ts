// The files kept for an app a page was let into are read as that page leaves, also when another tab opens the same address meanwhile.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { setTabTunnelSource, tabKindShowing } from '../../route/tab-tunnel.js'
import type { TunnelKind } from '../../route/route-state.js'
import { createFirstVisit } from '../first-visit.js'
import { bundle, depsOf, harness, LATE, present, settled } from './first-visit.test-helpers.js'

afterEach(() => { setTabTunnelSource(undefined) })

describe('the reads of a first visit', () => {
  it.each([['socks5', undefined, 'socks5'], ['own', 'socks5', undefined]] as const)('leave by the way of the page the visit is in (%s) while tabs show the site otherwise, the download after its answer too', async (way, shown, expected) => {
    let showing: TunnelKind | undefined = way === 'own' ? undefined : way
    setTabTunnelSource({ choiceOfContents: () => undefined, kindShowing: () => showing })
    const h = harness()
    const ways: Array<string | undefined> = []
    vi.mocked(h.loader.fetchForInstall).mockImplementation(async () => { ways.push(tabKindShowing(h.origin)); return bundle(h.origin) })
    const visit = createFirstVisit({ deps: { ...depsOf(h, LATE), wayOf: () => way } as ReturnType<typeof depsOf>, untouched: () => false, servedFromCache: () => false })
    const result = await visit.run(h.origin, h.url, present, h.host)
    expect(result.outcome).toBe('entered')
    // The tab went elsewhere, and another opens the app its own way, before its files are kept.
    showing = shown
    expect(ways).toEqual([])
    expect(await settled(result)).toBe('pinned')
    expect(ways).toEqual([expected])
  })
})
