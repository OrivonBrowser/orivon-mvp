import { describe, expect, it } from 'vitest'
import type { WebRequestFilter } from 'electron'
import { ProtocolAddresses } from '../../../protocols/address.js'
import { BUILTIN_PROTOCOLS } from '../../../protocols/builtin.js'
import { installedNamesDescriptor } from '../../../protocols/installed-names.js'
import type { BeforeRequestHandler, WebRequestHandlerHandle } from '../../sessions/web-request-owner.js'
import { createPendingGuard, createPendingRefusals, heldHost, pendingFilterUrls, pendingNamespaceOf } from '../pending-namespace-guard.js'

/** A table that mapped `.fixturens` at launch and has been told `.orv` and `.fixturens` are claimed now. */
function table (mapped: readonly string[] = ['.fixturens'], claimed: readonly string[] = ['.orv', '.fixturens']): ProtocolAddresses {
  const mine = new ProtocolAddresses(BUILTIN_PROTOCOLS)
  mine.mapNamespaces(installedNamesDescriptor(mapped))
  mine.claimNamespaces(installedNamesDescriptor(claimed))
  return mine
}

describe('which requests are for a name that opens only after a restart', () => {
  const mine = table()

  it('is a name under a namespace that is claimed and was not mapped at launch', () => {
    expect(pendingNamespaceOf('https://id.orv/', mine)).toBe('.orv')
    expect(pendingNamespaceOf('http://a.b.orv:8080/x?y#z', mine)).toBe('.orv')
    expect(pendingNamespaceOf('wss://id.orv/socket', mine)).toBe('.orv')
    expect(pendingNamespaceOf('ws://ID.ORV/socket', mine)).toBe('.orv')
  })

  it('is the root-dot spelling too, which Chromium would look up on its own account', () => {
    expect(pendingNamespaceOf('https://id.orv./', mine)).toBe('.orv')
    expect(pendingNamespaceOf('http://a.b.orv./', mine)).toBe('.orv')
  })

  it('leaves a mapped name, an unclaimed name and every other address to its own path', () => {
    expect(pendingNamespaceOf('https://site.fixturens/', mine)).toBeUndefined()
    expect(pendingNamespaceOf('https://vitalik.eth/', mine)).toBeUndefined()
    expect(pendingNamespaceOf('https://abc.ipfs.orivon/', mine)).toBeUndefined()
    expect(pendingNamespaceOf('https://example.com/orv', mine)).toBeUndefined()
    expect(pendingNamespaceOf('https://orv/', mine)).toBeUndefined()
    expect(pendingNamespaceOf('https://id.sol/', mine)).toBeUndefined()
    expect(pendingNamespaceOf('https://[::1]/', mine)).toBeUndefined()
    expect(pendingNamespaceOf('https://127.0.0.1/', mine)).toBeUndefined()
  })

  it('reads only the schemes a page loads over, and a URL that is not one is no name', () => {
    expect(pendingNamespaceOf('ftp://id.orv/', mine)).toBeUndefined()
    expect(pendingNamespaceOf('data:text/plain,id.orv', mine)).toBeUndefined()
    expect(pendingNamespaceOf('not a url', mine)).toBeUndefined()
    expect(pendingNamespaceOf('', mine)).toBeUndefined()
  })

  it('follows the claim: a namespace claimed later is held from then, one released is not', () => {
    const live = table(['.fixturens'], [])
    expect(pendingNamespaceOf('https://id.orv/', live)).toBeUndefined()
    live.claimNamespaces(installedNamesDescriptor(['.orv']))
    expect(pendingNamespaceOf('https://id.orv/', live)).toBe('.orv')
    live.claimNamespaces(undefined)
    expect(pendingNamespaceOf('https://id.orv/', live)).toBeUndefined()
  })
})

describe('which hosts no tunnel carries and no lookup is made for', () => {
  const mine = table()

  it('is every host the verifier serves or is to serve, with or without the root dot', () => {
    for (const host of ['id.orv', 'id.orv.', 'site.fixturens', 'site.fixturens.', 'vitalik.eth', 'vitalik.eth.', 'abc.ipfs.orivon']) expect(heldHost(host, mine), host).toBe(true)
  })

  it('is no other host', () => {
    for (const host of ['example.com', 'example.com.', 'orv', 'id.sol', '127.0.0.1', 'localhost']) expect(heldHost(host, mine), host).toBe(false)
  })
})

describe('the patterns a session is asked for', () => {
  it('names each pending namespace over every scheme a page loads over, with and without the root dot', () => {
    expect(pendingFilterUrls(['.orv'])).toEqual([
      'http://*.orv/*', 'http://*.orv./*', 'https://*.orv/*', 'https://*.orv./*', 'ws://*.orv/*', 'ws://*.orv./*', 'wss://*.orv/*', 'wss://*.orv./*'
    ])
    expect(pendingFilterUrls(['.orv', '.sol'])).toHaveLength(16)
    expect(pendingFilterUrls([])).toEqual([])
  })
})

describe('the loads a tab was refused, which the sheet over it explains', () => {
  it('claims the namespace of the address that was refused in that tab, once', () => {
    const refusals = createPendingRefusals()
    refusals.note(7, 'https://id.orv/', '.orv')
    expect(refusals.claims(8, 'https://id.orv/')).toBeUndefined()
    expect(refusals.claims(7, 'https://other.orv/')).toBeUndefined()
    expect(refusals.claims(7, 'https://id.orv/')).toBe('.orv')
    expect(refusals.claims(7, 'https://id.orv/')).toBeUndefined()
  })

  it('remembers the newest refusal of a tab, a bounded number of tabs, and nothing for a request that belongs to no tab', () => {
    const refusals = createPendingRefusals(2)
    refusals.note(1, 'https://a.orv/', '.orv')
    refusals.note(1, 'https://b.orv/', '.orv')
    expect(refusals.claims(1, 'https://a.orv/')).toBeUndefined()
    expect(refusals.claims(1, 'https://b.orv/')).toBe('.orv')
    refusals.note(1, 'https://a.orv/', '.orv')
    refusals.note(2, 'https://a.orv/', '.orv')
    refusals.note(3, 'https://a.orv/', '.orv')
    expect(refusals.claims(1, 'https://a.orv/')).toBeUndefined()
    expect(refusals.claims(3, 'https://a.orv/')).toBe('.orv')
    refusals.note(undefined, 'https://a.orv/', '.orv')
    expect(refusals.claims(0, 'https://a.orv/')).toBeUndefined()
  })
})

interface Registered { readonly target: object, readonly filter: WebRequestFilter, readonly matches: (url: string) => boolean, readonly run: BeforeRequestHandler, removed: boolean }

/** An owner per target that only records what is added and taken away, in order. */
function recorder (): { registered: Registered[], ownerOf: (target: object) => { onBeforeRequest: (order: number, filter: WebRequestFilter, matches: (url: string) => boolean, run: BeforeRequestHandler) => WebRequestHandlerHandle }, live: (target: object) => Registered[] } {
  const registered: Registered[] = []
  return {
    registered,
    ownerOf: (target) => ({
      onBeforeRequest: (_order, filter, matches, run) => {
        const entry: Registered = { target, filter, matches, run, removed: false }
        registered.push(entry)
        return { remove: () => { entry.removed = true } }
      }
    }),
    live: (target) => registered.filter((entry) => entry.target === target && !entry.removed)
  }
}

const details = (url: string, resourceType = 'mainFrame', webContentsId: number | undefined = 5): Parameters<BeforeRequestHandler>[0] => ({ url, resourceType, webContentsId }) as unknown as Parameters<BeforeRequestHandler>[0]

describe('the guard on a session', () => {
  it('registers nothing while no namespace is pending, and a handler for exactly the pending ones once one is', () => {
    const mine = table(['.fixturens'], ['.fixturens'])
    const rec = recorder()
    const guard = createPendingGuard(mine, rec.ownerOf, createPendingRefusals())
    const session = {}
    guard.attach(session)
    expect(rec.live(session)).toHaveLength(0)
    guard.follow()
    mine.claimNamespaces(installedNamesDescriptor(['.fixturens', '.orv']))
    expect(rec.live(session)).toHaveLength(1)
    expect(rec.live(session)[0]?.filter.urls).toEqual(pendingFilterUrls(['.orv']))
  })

  it('cancels a pending name before anything else, and notes a main-frame load for the sheet', () => {
    const mine = table()
    const refusals = createPendingRefusals()
    const rec = recorder()
    const guard = createPendingGuard(mine, rec.ownerOf, refusals)
    const session = {}
    guard.attach(session)
    const [handler] = rec.live(session)
    expect(handler?.matches('https://id.orv/')).toBe(true)
    expect(handler?.matches('https://example.com/')).toBe(false)
    expect(handler?.run(details('https://id.orv/'), { cancel: false })).toEqual({ cancel: true })
    expect(refusals.claims(5, 'https://id.orv/')).toBe('.orv')
    expect(handler?.run(details('https://id.orv/a.png', 'image'), {})).toEqual({ cancel: true })
    expect(refusals.claims(5, 'https://id.orv/a.png')).toBeUndefined()
  })

  it('lets a request through that is no longer pending by the time it is judged', () => {
    const mine = table()
    const rec = recorder()
    const guard = createPendingGuard(mine, rec.ownerOf, createPendingRefusals())
    const session = {}
    guard.attach(session)
    const [handler] = rec.live(session)
    mine.claimNamespaces(undefined)
    const current = { redirectURL: 'https://elsewhere.example/' }
    expect(handler?.run(details('https://id.orv/'), current)).toBe(current)
  })

  it('follows each change of the claim on every session it holds, putting the new handler in before the old one goes', () => {
    const mine = table(['.fixturens'], [])
    const rec = recorder()
    const guard = createPendingGuard(mine, rec.ownerOf, createPendingRefusals())
    const first = {}
    const second = {}
    guard.attach(first)
    guard.follow()
    mine.claimNamespaces(installedNamesDescriptor(['.orv']))
    guard.attach(second)
    expect(rec.live(first)).toHaveLength(1)
    expect(rec.live(second)).toHaveLength(1)

    mine.claimNamespaces(installedNamesDescriptor(['.orv', '.sol']))
    for (const session of [first, second]) {
      expect(rec.live(session), 'one handler per session').toHaveLength(1)
      expect(rec.live(session)[0]?.filter.urls).toEqual(pendingFilterUrls(['.orv', '.sol']))
    }
    const order = rec.registered.map((entry) => entry.removed)
    expect(order.filter(Boolean)).toHaveLength(2)

    mine.claimNamespaces(undefined)
    expect(rec.live(first)).toHaveLength(0)
    expect(rec.live(second)).toHaveLength(0)
  })

  it('registers the replacement before it takes the old handler out, so no request meets a session with neither', () => {
    const mine = table(['.fixturens'], [])
    const events: string[] = []
    const guard = createPendingGuard(mine, () => ({
      onBeforeRequest: (_order, filter) => {
        const label = filter.urls[0] ?? ''
        events.push(`add ${label}`)
        return { remove: () => { events.push(`remove ${label}`) } }
      }
    }), createPendingRefusals())
    guard.attach({})
    guard.follow()
    mine.claimNamespaces(installedNamesDescriptor(['.orv']))
    mine.claimNamespaces(installedNamesDescriptor(['.sol']))
    expect(events).toEqual(['add http://*.orv/*', 'add http://*.sol/*', 'remove http://*.orv/*'])
  })

  it('does not touch a session again for a change that leaves the pending set as it was', () => {
    const mine = table(['.fixturens'], ['.orv'])
    const rec = recorder()
    const guard = createPendingGuard(mine, rec.ownerOf, createPendingRefusals())
    guard.attach({})
    guard.follow()
    expect(rec.registered).toHaveLength(1)
    mine.claimNamespaces(installedNamesDescriptor(['.orv', '.fixturens']))
    expect(rec.registered, 'a namespace that is mapped is not pending, so the set is the same').toHaveLength(1)
  })

  it('takes a session once: attaching it again changes nothing', () => {
    const mine = table()
    const rec = recorder()
    const guard = createPendingGuard(mine, rec.ownerOf, createPendingRefusals())
    const session = {}
    guard.attach(session)
    guard.attach(session)
    expect(rec.registered).toHaveLength(1)
  })
})
