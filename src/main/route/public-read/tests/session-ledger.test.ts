import { describe, expect, it, vi } from 'vitest'
import type { Session } from 'electron'
import { createConnectLedger } from '../connection-watch.js'
import { proxyAnswerOf, watchConnections } from '../session-ledger.js'

type Listener = (details: { url: string, ip?: string }) => void

/** A session whose two reporting events keep the listener Electron would be given, and whose proxy answer is `answer`. */
function fakeSession (answer: string | Error = 'DIRECT'): { session: Session, started: () => Listener | null, redirected: () => Listener | null, resolveProxy: ReturnType<typeof vi.fn>, urls: () => string[] } {
  const listeners: Record<string, Listener | null> = { onResponseStarted: null, onBeforeRedirect: null }
  const filters: Record<string, string[]> = {}
  const register = (event: string) => vi.fn((...args: unknown[]) => {
    listeners[event] = args.length === 1 ? null : args[1] as Listener
    if (args.length > 1) filters[event] = (args[0] as { urls: string[] }).urls
  })
  const resolveProxy = vi.fn(async () => { if (answer instanceof Error) throw answer; return answer })
  const webRequest = { onResponseStarted: register('onResponseStarted'), onBeforeRedirect: register('onBeforeRedirect') }
  return { session: { webRequest, resolveProxy } as unknown as Session, started: () => listeners.onResponseStarted ?? null, redirected: () => listeners.onBeforeRedirect ?? null, resolveProxy, urls: () => [...new Set(Object.values(filters).flat())] }
}

describe('watching the connections of sessions', () => {
  it('listens only while a request is watched, on every session it is given, and hands what they report to the ledger', async () => {
    const one = fakeSession()
    const two = fakeSession()
    const ledger = createConnectLedger({ attach: () => watchConnections(ledger, () => [one.session, two.session]), waitMs: 20 })
    expect(one.started(), 'nothing listens before a read').toBeNull()
    const watch = ledger.watch('https://pages.example/a')
    expect(one.started()).not.toBeNull()
    expect(two.redirected()).not.toBeNull()
    one.started()?.({ url: 'https://pages.example/a', ip: '93.184.216.34' })
    two.redirected()?.({ url: 'https://pages.example/a', ip: '10.0.0.5' })
    expect(await watch.verdict()).toEqual({ kind: 'inside' })
    watch.stop()
    expect(one.started(), 'and nothing listens once the last read is let go').toBeNull()
    expect(two.redirected()).toBeNull()
  })

  it('passes a report only for an address the ledger watches, and reads a report with no address as none', async () => {
    const one = fakeSession()
    const ledger = createConnectLedger({ attach: () => watchConnections(ledger, () => [one.session]), waitMs: 20 })
    const watch = ledger.watch('https://pages.example/a')
    one.started()?.({ url: 'https://other.example/b', ip: '10.0.0.5' })
    one.started()?.({ url: 'https://pages.example/a' })
    expect(await watch.verdict()).toEqual({ kind: 'unobserved' })
    watch.stop()
  })

  it('listens to https alone unless a caller names http as well, so a read of a web address a tab opens over http is reported too', async () => {
    const plain = fakeSession()
    const ledger = createConnectLedger({ attach: () => watchConnections(ledger, () => [plain.session]), waitMs: 20 })
    ledger.watch('https://pages.example/a').stop()
    expect(plain.urls()).toEqual(['https://*/*'])

    const both = fakeSession()
    const wide = createConnectLedger({ attach: () => watchConnections(wide, () => [both.session], ['http', 'https']), waitMs: 20 })
    const watch = wide.watch('http://pages.example/a')
    expect(both.urls()).toEqual(['http://*/*', 'https://*/*'])
    both.started()?.({ url: 'http://pages.example/a', ip: '10.0.0.5' })
    expect(await watch.verdict()).toEqual({ kind: 'inside' })
    watch.stop()
  })

  it('asks for the sessions when the first request is watched, not before', () => {
    const one = fakeSession()
    const sessions = vi.fn(() => [one.session])
    const ledger = createConnectLedger({ attach: () => watchConnections(ledger, sessions), waitMs: 20 })
    expect(sessions).not.toHaveBeenCalled()
    ledger.watch('https://pages.example/a').stop()
    expect(sessions).toHaveBeenCalledTimes(1)
  })
})

describe('the proxy a session names for an address', () => {
  it('is the session\'s own answer', async () => {
    const { session, resolveProxy } = fakeSession('PROXY proxy.example.net:8080; DIRECT')
    expect(await proxyAnswerOf(session)('https://pages.example/')).toBe('PROXY proxy.example.net:8080; DIRECT')
    expect(resolveProxy).toHaveBeenCalledWith('https://pages.example/')
  })

  it('is undefined when the session cannot say, or there is no session', async () => {
    expect(await proxyAnswerOf(fakeSession(new Error('gone')).session)('https://pages.example/')).toBeUndefined()
    expect(await proxyAnswerOf(undefined)('https://pages.example/')).toBeUndefined()
  })
})
