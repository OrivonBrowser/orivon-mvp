import { describe, expect, it } from 'vitest'
import type { WebRequestFilter } from 'electron'
import { ProtocolAddresses } from '../../../protocols/address.js'
import { BUILTIN_PROTOCOLS } from '../../../protocols/builtin.js'
import { installedNamesDescriptor } from '../../../protocols/installed-names.js'
import type { BeforeRequestHandler, WebRequestHandlerHandle } from '../../sessions/web-request-owner.js'
import { createLoadRefusals } from '../load-refusals.js'
import type { LoadRefusals } from '../load-refusals.js'
import { createPendingGuard, HELD_LOADS_LOGGED_PER_MINUTE, heldHost, PENDING_FILTER_URLS, pendingNamespaceOf, pendingNamespaceOfHost } from '../pending-namespace-guard.js'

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

describe('which hosts are pending, whatever carries the request', () => {
  const mine = table()

  it('is a host under a namespace that is claimed and was not mapped, with or without root dots', () => {
    for (const host of ['id.orv', 'a.b.orv', 'id.orv.', 'id.orv..', 'id.orv....', 'id.orv..x', 'id.orv..x.', 'a..orv', 'ID.ORV']) expect(pendingNamespaceOfHost(host, mine), host).toBe('.orv')
  })

  it('is no host that is mapped, unclaimed or any other', () => {
    for (const host of ['site.fixturens', 'site.fixturens.', 'site.fixturens..x', 'vitalik.eth', 'vitalik.eth.', 'vitalik.eth..x', 'example.com', 'orv', '127.0.0.1', 'id.sol']) expect(pendingNamespaceOfHost(host, mine), host).toBeUndefined()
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
  it('are every scheme a page loads over, for any host, since the guard\'s test and no pattern tells a pending name', () => {
    expect(PENDING_FILTER_URLS).toEqual(['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'])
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

const refusalsOf = (): LoadRefusals<string> => createLoadRefusals<string>()

describe('the guard on a session', () => {
  it('registers nothing while no namespace is pending, and a handler for every page scheme once one is', () => {
    const mine = table(['.fixturens'], ['.fixturens'])
    const rec = recorder()
    const guard = createPendingGuard(mine, rec.ownerOf, refusalsOf())
    const session = {}
    guard.attach(session)
    expect(rec.live(session)).toHaveLength(0)
    guard.follow()
    mine.claimNamespaces(installedNamesDescriptor(['.fixturens', '.orv']))
    expect(rec.live(session)).toHaveLength(1)
    expect(rec.live(session)[0]?.filter.urls).toEqual([...PENDING_FILTER_URLS])
  })

  it('cancels a pending name before anything else, and notes a main-frame load for the sheet', () => {
    const mine = table()
    const refusals = refusalsOf()
    const rec = recorder()
    const guard = createPendingGuard(mine, rec.ownerOf, refusals, { log: () => {} })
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

  it('judges the spellings a pattern could not name: several root dots, a port, user information, and a socket', () => {
    const rec = recorder()
    const guard = createPendingGuard(table(), rec.ownerOf, refusalsOf(), { log: () => {} })
    const session = {}
    guard.attach(session)
    const [handler] = rec.live(session)
    for (const url of ['https://a.orv../', 'wss://a.orv../socket', 'ws://a.orv.:8080/s', 'https://user:pw@a.orv:444/x']) {
      expect(handler?.matches(url), url).toBe(true)
      expect(handler?.run(details(url, 'webSocket'), {}), url).toEqual({ cancel: true })
    }
  })

  it('lets a request through that is no longer pending by the time it is judged', () => {
    const mine = table()
    const rec = recorder()
    const guard = createPendingGuard(mine, rec.ownerOf, refusalsOf())
    const session = {}
    guard.attach(session)
    const [handler] = rec.live(session)
    mine.claimNamespaces(undefined)
    const current = { redirectURL: 'https://elsewhere.example/' }
    expect(handler?.run(details('https://id.orv/'), current)).toBe(current)
  })

  it('follows the claim on every session it holds: a handler while some namespace is pending, none once none is', () => {
    const mine = table(['.fixturens'], [])
    const rec = recorder()
    const guard = createPendingGuard(mine, rec.ownerOf, refusalsOf())
    const first = {}
    const second = {}
    guard.attach(first)
    guard.follow()
    mine.claimNamespaces(installedNamesDescriptor(['.orv']))
    guard.attach(second)
    expect(rec.live(first)).toHaveLength(1)
    expect(rec.live(second)).toHaveLength(1)

    mine.claimNamespaces(undefined)
    expect(rec.live(first)).toHaveLength(0)
    expect(rec.live(second)).toHaveLength(0)

    mine.claimNamespaces(installedNamesDescriptor(['.sol']))
    expect(rec.live(first)).toHaveLength(1)
    expect(rec.live(second)).toHaveLength(1)
  })

  it('does not touch a session again while the pending set stays as empty or as full as it was', () => {
    const mine = table(['.fixturens'], ['.orv'])
    const rec = recorder()
    const guard = createPendingGuard(mine, rec.ownerOf, refusalsOf())
    guard.attach({})
    guard.follow()
    expect(rec.registered).toHaveLength(1)
    mine.claimNamespaces(installedNamesDescriptor(['.orv', '.fixturens']))
    expect(rec.registered, 'a namespace that is mapped is not pending, so the set is the same').toHaveLength(1)
    mine.claimNamespaces(installedNamesDescriptor(['.orv', '.sol']))
    expect(rec.registered, 'a second pending namespace is judged by the handler already there').toHaveLength(1)
    expect(rec.registered[0]?.removed).toBe(false)
  })

  it('takes a session once: attaching it again changes nothing', () => {
    const mine = table()
    const rec = recorder()
    const guard = createPendingGuard(mine, rec.ownerOf, refusalsOf())
    const session = {}
    guard.attach(session)
    guard.attach(session)
    expect(rec.registered).toHaveLength(1)
  })
})

describe('the line a held load leaves in the log', () => {
  /** A guard on one session whose log lines and minute are the test's own. */
  function logged (): { lines: string[], run: (url: string, resourceType?: string) => unknown, advance: (ms: number) => void } {
    const lines: string[] = []
    let now = 0
    const timers: Array<{ at: number, callback: () => void }> = []
    const rec = recorder()
    const guard = createPendingGuard(table(), rec.ownerOf, refusalsOf(), {
      log: (line) => { lines.push(line) },
      clock: { now: () => now, setTimer: (callback, ms) => { timers.push({ at: now + ms, callback }); return undefined } }
    })
    const session = {}
    guard.attach(session)
    const [handler] = rec.live(session)
    return {
      lines,
      run: (url, resourceType = 'mainFrame') => handler?.run(details(url, resourceType), {}),
      advance: (ms) => {
        now += ms
        for (const timer of timers.splice(0).filter((entry) => entry.at <= now)) timer.callback()
      }
    }
  }

  it('names the namespace and never the host, once for each held main-frame load', () => {
    const { lines, run } = logged()
    run('https://secret-name.orv/page')
    run('https://secret-name.orv/a.png', 'image')
    run('wss://secret-name.orv/socket', 'webSocket')
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('.orv')
    expect(lines.join('\n')).not.toContain('secret-name')
  })

  it('writes no line for a load that is not held', () => {
    const { lines, run } = logged()
    run('https://example.com/')
    run('https://site.fixturens/')
    expect(lines).toEqual([])
  })

  it('writes at most a few lines a minute, and says how many were left out when the minute ends', () => {
    const { lines, run, advance } = logged()
    for (let load = 0; load < HELD_LOADS_LOGGED_PER_MINUTE + 3; load += 1) run('https://a.orv/')
    expect(lines).toHaveLength(HELD_LOADS_LOGGED_PER_MINUTE)
    advance(60_000)
    expect(lines).toHaveLength(HELD_LOADS_LOGGED_PER_MINUTE + 1)
    expect(lines.at(-1)).toContain('3 more loads')
  })
})

describe('a session that carries a pending name itself', () => {
  it('is not held where the session is released for the host, and is held again the moment it is not', () => {
    const rec = recorder()
    let onScript = true
    const guard = createPendingGuard<object>(table(), rec.ownerOf, refusalsOf(), { log: () => {}, releases: (_target, host) => onScript && host.endsWith('.orv') })
    const session = {}
    guard.attach(session)
    const [handler] = rec.live(session)
    expect(handler?.matches('https://id.orv/')).toBe(false)
    const current = { redirectURL: 'https://elsewhere.example/' }
    expect(handler?.run(details('https://id.orv/'), current)).toBe(current)
    onScript = false
    expect(handler?.matches('https://id.orv/')).toBe(true)
    expect(handler?.run(details('https://id.orv/'), {})).toEqual({ cancel: true })
  })

  it('is asked for the host of the URL in any spelling: the root dot, a port, user information', () => {
    const rec = recorder()
    const asked: string[] = []
    const guard = createPendingGuard<object>(table(), rec.ownerOf, refusalsOf(), { log: () => {}, releases: (_target, host) => { asked.push(host); return false } })
    const session = {}
    guard.attach(session)
    const [handler] = rec.live(session)
    for (const url of ['https://a.orv./', 'https://user:pw@a.orv:444/x', 'wss://A.ORV/s']) expect(handler?.run(details(url), {})).toEqual({ cancel: true })
    expect(asked).toEqual(['a.orv.', 'a.orv', 'a.orv'])
  })

  it('judges each session by itself', () => {
    const rec = recorder()
    const composed = {}
    const copied = {}
    const guard = createPendingGuard<object>(table(), rec.ownerOf, refusalsOf(), { log: () => {}, releases: (target) => target === composed })
    guard.attach(composed)
    guard.attach(copied)
    expect(rec.live(composed)[0]?.matches('https://id.orv/')).toBe(false)
    expect(rec.live(copied)[0]?.matches('https://id.orv/')).toBe(true)
  })

  it('holds a name on every session when nothing releases', () => {
    const rec = recorder()
    const guard = createPendingGuard<object>(table(), rec.ownerOf, refusalsOf(), { log: () => {} })
    const session = {}
    guard.attach(session)
    expect(rec.live(session)[0]?.matches('https://id.orv/')).toBe(true)
  })
})
