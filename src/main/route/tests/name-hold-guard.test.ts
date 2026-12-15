import { describe, expect, it, vi } from 'vitest'
import type { WebRequestFilter } from 'electron'
import type { BeforeRequestHandler, WebRequestHandlerHandle } from '../../sessions/web-request-owner.js'
import { loadRefusals } from '../load-refusals.js'
import { createNameHoldGuard, HELD_LOADS_LOGGED_PER_MINUTE, HOLD_FILTER_URLS } from '../name-hold-guard.js'
import type { Hold } from '../name-hold-guard.js'

describe('the patterns a session is asked for', () => {
  it('are every scheme a page loads over, for any host, since the guard\'s test and no pattern tells a held name', () => {
    expect(HOLD_FILTER_URLS).toEqual(['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'])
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

const UNCARRIED: Hold = { kind: 'uncarried' }
const SIGN_IN: Hold = { kind: 'sign-in' }

describe('the guard on a session', () => {
  it('registers one handler for every page scheme when a session is attached, whether or not the session holds anything', () => {
    const rec = recorder()
    const guard = createNameHoldGuard<object>(() => undefined, rec.ownerOf, { log: () => {} })
    const session = {}
    guard.attach(session)
    expect(rec.live(session)).toHaveLength(1)
    expect(rec.live(session)[0]?.filter.urls).toEqual([...HOLD_FILTER_URLS])
    expect(rec.live(session)[0]?.matches('https://id.orv/'), 'nothing is held, so nothing is cancelled').toBe(false)
  })

  it('takes a session once: attaching it again changes nothing', () => {
    const rec = recorder()
    const guard = createNameHoldGuard<object>(() => UNCARRIED, rec.ownerOf, { log: () => {} })
    const session = {}
    guard.attach(session)
    guard.attach(session)
    expect(rec.registered).toHaveLength(1)
  })

  it('holds a name where the owner says and carries it where it does not, and holds it again the moment it does', () => {
    const rec = recorder()
    let onScript = true
    const guard = createNameHoldGuard<object>((_target, host) => onScript && host.endsWith('.orv') ? undefined : UNCARRIED, rec.ownerOf, { log: () => {} })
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
    const guard = createNameHoldGuard<object>((_target, host) => { asked.push(host); return UNCARRIED }, rec.ownerOf, { log: () => {} })
    const session = {}
    guard.attach(session)
    const [handler] = rec.live(session)
    for (const url of ['https://a.orv./', 'https://user:pw@a.orv:444/x', 'wss://A.ORV/s', 'https://a.orv../socket']) expect(handler?.run(details(url), {})).toEqual({ cancel: true })
    expect(asked).toEqual(['a.orv.', 'a.orv', 'a.orv', 'a.orv..'])
  })

  it('judges each session by itself', () => {
    const rec = recorder()
    const composed = {}
    const copied = {}
    const guard = createNameHoldGuard<object>((target) => target === composed ? undefined : UNCARRIED, rec.ownerOf, { log: () => {} })
    guard.attach(composed)
    guard.attach(copied)
    expect(rec.live(composed)[0]?.matches('https://id.orv/')).toBe(false)
    expect(rec.live(copied)[0]?.matches('https://id.orv/')).toBe(true)
  })

  it('reads only the schemes a page loads over, and a URL that is no URL holds nothing', () => {
    const rec = recorder()
    const guard = createNameHoldGuard<object>(() => UNCARRIED, rec.ownerOf, { log: () => {} })
    guard.attach({})
    const handler = rec.registered[0]
    for (const url of ['ftp://a.orv/', 'data:text/plain,a.orv', 'not a url', '']) expect(handler?.matches(url), url).toBe(false)
  })
})

describe('a name on the integration path that the session does not send to the name front', () => {
  it('is cancelled, and a main-frame load is remembered for the sheet as one whose proxy could not be told about', () => {
    const rec = recorder()
    const lines: string[] = []
    const guard = createNameHoldGuard<object>(() => UNCARRIED, rec.ownerOf, { log: (line) => { lines.push(line) } })
    const session = {}
    guard.attach(session)
    const [handler] = rec.live(session)
    expect(handler?.run(details('https://shop.anything/', 'mainFrame', 41), {})).toEqual({ cancel: true })
    expect(loadRefusals.claims(41, 'https://shop.anything/')).toBe('unsure')
    expect(handler?.run(details('https://shop.anything/a.png', 'image', 42), {})).toEqual({ cancel: true })
    expect(loadRefusals.claims(42, 'https://shop.anything/a.png')).toBeUndefined()
    expect(lines).toHaveLength(1)
    expect(lines[0]).not.toContain('shop.anything')
  })
})

describe('a name on the integration path held because the computer\'s proxy asks for a sign-in', () => {
  it('is cancelled, and a main-frame load is remembered for the sheet as the sign-in, with a line that names no host', () => {
    const rec = recorder()
    const lines: string[] = []
    const guard = createNameHoldGuard<object>(() => SIGN_IN, rec.ownerOf, { log: (line) => { lines.push(line) } })
    guard.attach({})
    expect(rec.registered[0]?.run(details('https://shop.anything/', 'mainFrame', 44), {})).toEqual({ cancel: true })
    expect(loadRefusals.claims(44, 'https://shop.anything/')).toBe('sign-in')
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('sign-in')
    expect(lines[0]).not.toContain('shop.anything')
  })
})

describe('the line a held load leaves in the log', () => {
  /** A guard on one session whose log lines and minute are the test's own. */
  function logged (holds: () => Hold | undefined = () => UNCARRIED): { lines: string[], run: (url: string, resourceType?: string) => unknown, advance: (ms: number) => void } {
    const lines: string[] = []
    let now = 0
    const timers: Array<{ at: number, callback: () => void }> = []
    const rec = recorder()
    const guard = createNameHoldGuard<object>(holds, rec.ownerOf, {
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

  it('names no host, once for each held main-frame load', () => {
    const { lines, run } = logged()
    run('https://secret-name.orv/page')
    run('https://secret-name.orv/a.png', 'image')
    run('wss://secret-name.orv/socket', 'webSocket')
    expect(lines).toHaveLength(1)
    expect(lines.join('\n')).not.toContain('secret-name')
  })

  it('writes no line for a load that is not held', () => {
    const { lines, run } = logged(() => undefined)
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

describe('a request the guard cannot judge', () => {
  it('is cancelled and said when the question of what is held throws, though the predicate throws as well', () => {
    const rec = recorder()
    const said = vi.spyOn(console, 'error').mockImplementation(() => {})
    const guard = createNameHoldGuard<object>(() => { throw new Error('the fence is unread') }, rec.ownerOf, { log: () => {} })
    guard.attach({})
    const [entry] = rec.registered
    expect(() => entry?.matches('https://id.orv/')).toThrow('the fence is unread')
    expect(entry?.run(details('https://id.orv/', 'script'), { passed: true } as never)).toEqual({ cancel: true })
    expect(said).toHaveBeenCalledTimes(1)
    said.mockRestore()
  })

  it('says so by a closed word, naming no host, since the guard\'s own line for a held load names none', () => {
    const rec = recorder()
    const said = vi.spyOn(console, 'error').mockImplementation(() => {})
    const guard = createNameHoldGuard<object>(() => { throw new TypeError('the hold of https://id.orv/ is unread') }, rec.ownerOf, { log: () => {} })
    guard.attach({})
    const [entry] = rec.registered
    expect(entry?.run(details('https://id.orv/', 'script'), { passed: true } as never)).toEqual({ cancel: true })
    expect(String(said.mock.calls[0]?.[0])).toContain('TypeError')
    expect(said.mock.calls.flat().join(' ')).not.toContain('id.orv')
    said.mockRestore()
  })
})
