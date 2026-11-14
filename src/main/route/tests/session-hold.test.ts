// The hold on a new session as Electron sees it: a handler ahead of every other on the session, released by the first change of
// the session's proxy that ends, kept (and refusing) when that change fails, and not on a session that sets a proxy of its own.

import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Session } from 'electron'
import { webRequestOwnerFor } from '../../sessions/web-request-owner.js'
import { markOwnProxy } from '../own-proxy.js'
import { primingGate } from '../priming-gate.js'
import { trackProxySet } from '../proxy-answers.js'
import { holdNewSession, holdUntilSessionSet } from '../session-hold.js'

type Listener = (details: { url: string, resourceType: string, webContentsId?: number }, callback: (response: { cancel?: boolean }) => void) => void

function fakeSession () {
  const onBeforeRequest = vi.fn()
  const session = { webRequest: { onBeforeRequest, onBeforeSendHeaders: vi.fn(), onHeadersReceived: vi.fn() } } as unknown as Session
  /** The listener Electron holds now, or null when none. */
  const listener = (): Listener | null => (onBeforeRequest.mock.calls.at(-1)?.at(-1) ?? null) as Listener | null
  const filter = (): unknown => onBeforeRequest.mock.calls.at(-1)?.[0]
  /** Sends a request through whatever listener Electron holds: the answer, or undefined while it waits. */
  const send = (url = 'https://host.example/', webContentsId?: number): { readonly answer: () => { cancel?: boolean } | undefined } => {
    let answer: { cancel?: boolean } | undefined
    const held = listener()
    if (held === null) answer = {}
    else held({ url, resourceType: 'mainFrame', ...(webContentsId === undefined ? {} : { webContentsId }) }, (response) => { answer = response })
    return { answer: () => answer }
  }
  return { session, onBeforeRequest, listener, filter, send }
}

const flush = async (): Promise<void> => { await new Promise<void>((resolve) => { setTimeout(resolve, 0) }) }

afterEach(() => { vi.restoreAllMocks() })

describe('a session that was just made', () => {
  it('holds a request until its first change of proxy ends, then passes it and takes the handler off', async () => {
    const { session, send, listener } = fakeSession()
    holdNewSession(session)
    const request = send()
    await flush()
    expect(request.answer(), 'waits').toBeUndefined()
    await trackProxySet(session, async () => {}, undefined, { mode: 'system' })
    await flush()
    expect(request.answer()).toEqual({})
    expect(listener(), 'nothing is left to run for the next request').toBeNull()
  })

  it('holds every request that reaches DNS or a proxy, and no page scheme of Orivon\'s own', () => {
    const { session, filter } = fakeSession()
    holdNewSession(session)
    expect(filter()).toEqual({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] })
  })

  it('runs ahead of every other handler of the session', async () => {
    const { session, send } = fakeSession()
    const ran: string[] = []
    holdNewSession(session)
    webRequestOwnerFor(session).onBeforeRequest(-2, { urls: ['https://*/*'] }, () => true, (_details, current) => { ran.push('a guard'); return current })
    const request = send()
    await flush()
    expect(ran, 'the guard has not seen the request').toEqual([])
    await trackProxySet(session, async () => {}, undefined, { mode: 'system' })
    await flush()
    expect(ran).toEqual(['a guard'])
    expect(request.answer()).toEqual({})
  })

  it('refuses the requests while its first change failed, and passes them once a change goes through', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { session, send } = fakeSession()
    holdNewSession(session)
    const waiting = send()
    await expect(trackProxySet(session, async () => { throw new Error('refused') })).rejects.toThrow('refused')
    await flush()
    expect(waiting.answer()).toEqual({ cancel: true })
    const later = send()
    await flush()
    expect(later.answer(), 'a failed set does not release to the computer\'s own setting').toEqual({ cancel: true })
    await trackProxySet(session, async () => {}, undefined, { mode: 'system' })
    const after = send()
    await flush()
    expect(after.answer()).toEqual({})
  })

  it('is released by a change to anything, a front or the dead end included', async () => {
    const { session, send } = fakeSession()
    holdNewSession(session)
    const request = send()
    await trackProxySet(session, async () => {}, undefined, { mode: 'fixed_servers' })
    await flush()
    expect(request.answer()).toEqual({})
  })

  it('is held once: a second call after the release holds nothing', async () => {
    const { session, send, onBeforeRequest } = fakeSession()
    holdNewSession(session)
    await trackProxySet(session, async () => {}, undefined, { mode: 'system' })
    const calls = onBeforeRequest.mock.calls.length
    holdNewSession(session)
    expect(onBeforeRequest.mock.calls.length).toBe(calls)
    const request = send()
    await flush()
    expect(request.answer()).toEqual({})
  })

  it('does not let another session\'s change release it', async () => {
    const one = fakeSession()
    const two = fakeSession()
    holdNewSession(one.session)
    holdNewSession(two.session)
    const request = one.send()
    await trackProxySet(two.session, async () => {}, undefined, { mode: 'system' })
    await flush()
    expect(request.answer()).toBeUndefined()
    await trackProxySet(one.session, async () => {}, undefined, { mode: 'system' })
    await flush()
    expect(request.answer()).toEqual({})
  })
})

describe('a session whose first setting is the bridge', () => {
  it('lets a request of main\'s own go on only once the bridge\'s sign-in has been given to the session too, and a page\'s as soon as the setting is applied', async () => {
    const { session, send } = fakeSession()
    holdNewSession(session)
    const leave = primingGate.enter(session)
    const own = send()
    const page = send('https://host.example/', 7)
    await trackProxySet(session, async () => {}, undefined, { mode: 'fixed_servers' })
    await flush()
    expect(page.answer(), 'a page signs in to the bridge itself').toEqual({})
    expect(own.answer(), 'main\'s own request has no sign-in yet').toBeUndefined()
    leave()
    await flush()
    expect(own.answer()).toEqual({})
  })

  it('never makes the priming request itself wait', async () => {
    const { session, send } = fakeSession()
    holdNewSession(session)
    const leave = primingGate.enter(session)
    await trackProxySet(session, async () => {}, undefined, { mode: 'fixed_servers' })
    const priming = send('http://priming.bridge.orivon.invalid/')
    await flush()
    expect(priming.answer()).toBeDefined()
    leave()
  })
})

describe('a session that its maker marks as setting a proxy of its own', () => {
  it('is let go one microtask on, once it is marked, and holds nothing', async () => {
    const { session, send } = fakeSession()
    holdNewSession(session)
    markOwnProxy(session)
    await Promise.resolve()
    await Promise.resolve()
    const request = send()
    await flush()
    expect(request.answer()).toEqual({})
  })

  it('is held while it is not marked, whatever else it does', async () => {
    const { session, send } = fakeSession()
    holdNewSession(session)
    await flush()
    const request = send()
    await flush()
    expect(request.answer()).toBeUndefined()
  })
})

describe('a session that registers its own request listener and reserves the event', () => {
  it('waits on the hold in its own listener, and passes once the first change ends', async () => {
    const { session } = fakeSession()
    holdNewSession(session)
    let passed = false
    holdUntilSessionSet(session).then(() => { passed = true }, () => {})
    await flush()
    expect(passed).toBe(false)
    await trackProxySet(session, async () => {}, undefined, { mode: 'system' })
    await flush()
    expect(passed).toBe(true)
  })

  it('is refused there while the first change failed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { session } = fakeSession()
    holdNewSession(session)
    await expect(trackProxySet(session, async () => { throw new Error('refused') })).rejects.toThrow('refused')
    await expect(holdUntilSessionSet(session)).rejects.toThrow('first change of the session')
  })

  it('waits for nothing on a session that was never held', async () => {
    const { session } = fakeSession()
    await expect(holdUntilSessionSet(session)).resolves.toBeUndefined()
  })
})
