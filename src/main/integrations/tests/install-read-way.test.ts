// The way everything an install reads leaves: the one of the page or tab that asked for it, whatever tabs show the same address, and for as long as that install runs.

import { afterEach, describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import type { DialogCaller } from '../../consent/request-grant.js'
import { setTabTunnelSource, tabKindShowing } from '../../route/tab-tunnel.js'
import { createIntegrationInstall } from '../integration-install.js'
import type { InstallRunDeps } from '../install-runner.js'
import { createRig, ORIGIN, standardDeclaration, tradeFile } from './install-rig.js'
import type { Rig } from './install-rig.js'

const FEED = `ipfs://bafy${'f'.repeat(50)}`
const catalogue = { type: 'catalogue', id: 'cat', name: 'Cat', feed: FEED } as unknown as Integration
const rigs: Rig[] = []
afterEach(() => { setTabTunnelSource(undefined); for (const made of rigs.splice(0)) made.dispose() })

/** What a tab shows the site in, for a read that belongs to no page. */
const tabsShow = (tunnel: string | undefined): void => {
  setTabTunnelSource({ choiceOfContents: () => undefined, choiceOfPage: () => undefined, isInTab: () => true, kindShowing: (origin) => origin === ORIGIN ? tunnel : undefined, choiceShowing: () => undefined } as Parameters<typeof setTabTunnelSource>[0])
}
const callers = new Map<DialogCaller, string>()
const callerIn = (way: string): DialogCaller => { const caller: DialogCaller = { window: () => undefined, stillOn: () => true }; callers.set(caller, way); return caller }

/** The install of a profile, with the way of every read it makes: the manifest, the files, the site's score, the feed, the publisher. */
function world (declarations: readonly Integration[] = [catalogue, standardDeclaration()]) {
  const made = createRig({ site: { integrations: declarations, files: { 'trade.json': tradeFile() } } })
  rigs.push(made)
  const ways: Array<readonly [string, string | undefined]> = []
  const note = (what: string): void => { ways.push([what, tabKindShowing(ORIGIN)]) }
  const feedsFor: Array<string | undefined> = []
  const deps: InstallRunDeps = {
    ...made.deps,
    loader: { ...made.deps.loader, readManifest: async (...asked) => { note('manifest'); return await made.deps.loader.readManifest(...asked) } },
    bundles: { ...made.deps.bundles, stage: async (...asked) => { note('files'); return await made.deps.bundles.stage(...asked) } },
    softeningFor: async (...asked) => { note('score'); return await made.deps.softeningFor(...asked) },
    provider: { fetchJson: async (_url: string, origin?: string) => { note('feed'); feedsFor.push(origin); return { kind: 'ok', body: { format: 'orivon-catalogue/1', name: 'Cat', entries: [{ address: 'node.eth', name: 'A node' }] } } } },
    publisher: async () => { note('publisher'); return { ok: true, publisher: { kind: 'unobservable' } } }
  }
  const service = createIntegrationInstall({ ...deps, wayOf: (caller: DialogCaller | undefined) => caller === undefined ? undefined : callers.get(caller), endHost: async () => {}, refuseStarts: () => {}, allowStarts: () => {}, forgetKept: async () => {}, forgetFiles: async () => {}, forgetWallet: () => 'forgotten' as const } as Parameters<typeof createIntegrationInstall>[0])
  return { made, service, ways, feedsFor }
}

describe('the reads of an install', () => {
  it('leave by the tunnel of the page that asked, a catalogue\'s feed and the publisher\'s name among them, though a direct tab shows the site', async () => {
    tabsShow(undefined)
    const { service, ways, feedsFor } = world()
    expect(await service.install({ hintedUrl: ORIGIN, caller: callerIn('socks5') })).toMatchObject({ outcome: 'installed' })
    expect(new Set(ways.map(([what]) => what))).toEqual(new Set(['manifest', 'files', 'score', 'feed', 'publisher']))
    expect(ways.filter(([, way]) => way !== 'socks5')).toEqual([])
    expect(feedsFor, 'the feed is read about the site that names it, so by its route').toEqual([ORIGIN])
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(tabKindShowing(ORIGIN), 'and the way ends with the install').toBeUndefined()
  })

  it('leave directly for a page in no tunnel, though a tab in one shows the site', async () => {
    tabsShow('socks5')
    const { service, ways } = world()
    expect(await service.install({ hintedUrl: ORIGIN, caller: callerIn('own') })).toMatchObject({ outcome: 'installed' })
    expect(ways.filter(([, way]) => way !== undefined)).toEqual([])
  })

  it('follow what tabs show for an install no page asked for', async () => {
    tabsShow('socks5')
    const { service, ways } = world()
    await service.install({ hintedUrl: ORIGIN })
    expect(new Set(ways.map(([, way]) => way))).toEqual(new Set(['socks5']))
  })

  it('are not made for a page that is gone, whose way nobody can tell', async () => {
    tabsShow(undefined)
    const { service, ways } = world()
    expect(await service.install({ hintedUrl: ORIGIN, caller: callerIn('unknown') })).toEqual({ outcome: 'cancelled' })
    expect(ways).toEqual([])
  })

  it('keep each install to its own way when two pages ask for the same site at once, and neither ends the other\'s', async () => {
    tabsShow(undefined)
    const one = world()
    const other = world()
    const done = await Promise.all([
      one.service.install({ hintedUrl: ORIGIN, caller: callerIn('socks5') }),
      other.service.install({ hintedUrl: ORIGIN, caller: callerIn('t-0123456789abcdef') })
    ])
    expect(done.map((result) => result.outcome)).toEqual(['installed', 'installed'])
    expect(new Set(one.ways.map(([, way]) => way))).toEqual(new Set(['socks5']))
    expect(new Set(other.ways.map(([, way]) => way))).toEqual(new Set(['t-0123456789abcdef']))
  })
})
