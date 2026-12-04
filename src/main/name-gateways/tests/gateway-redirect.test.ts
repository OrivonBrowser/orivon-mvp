import type { App } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NAME_ROUTER } from '../../../protocols/name-router.js'
import type { ShellServices } from '../../shell/shell-services.js'

const owner = { onBeforeRequest: vi.fn(), onHeadersReceived: vi.fn() }
let active = 0
let activeHeaders = 0
let lastRun: ((details: unknown, current: unknown) => unknown) | undefined
let lastHeaders: ((details: unknown, current: unknown) => unknown) | undefined
// The installer listens to the one table of the process for good; a test ends its own listeners so the next rig does not hear them.
const listening: Array<() => void> = []
beforeEach(() => {
  const realOnChange = GATEWAY_TABLE.onChange
  vi.spyOn(GATEWAY_TABLE, 'onChange').mockImplementation((listener) => {
    const stop = realOnChange(listener)
    listening.push(stop)
    return stop
  })
  GATEWAY_TABLE.set([{ host: 'eth.limo', namespace: '.eth' }, { host: 'eth.link', namespace: '.eth' }])
  active = 0
  activeHeaders = 0
  lastRun = undefined
  lastHeaders = undefined
  owner.onBeforeRequest.mockReset()
  owner.onHeadersReceived.mockReset()
  owner.onBeforeRequest.mockImplementation((_order: number, _filter: unknown, _matches: unknown, run: (details: unknown, current: unknown) => unknown) => {
    active += 1
    lastRun = run
    let removed = false
    return { remove: () => { if (!removed) { removed = true; active -= 1 } } }
  })
  owner.onHeadersReceived.mockImplementation((_order: number, _filter: unknown, _matches: unknown, run: (details: unknown, current: unknown) => unknown) => {
    activeHeaders += 1
    lastHeaders = run
    let removed = false
    return { remove: () => { if (!removed) { removed = true; activeHeaders -= 1 } } }
  })
})
vi.mock('electron', () => ({ session: { defaultSession: { name: 'default' } } }))
vi.mock('../../sessions/web-request-owner.js', () => ({ webRequestOwnerFor: vi.fn(() => owner) }))

const { installNameGatewayRedirect } = await import('../gateway-redirect.js')
const { GATEWAY_TABLE } = await import('../gateway-table.js')
const { webRequestOwnerFor } = await import('../../sessions/web-request-owner.js')
const { provideVerifierAccess } = await import('../../verifier/verifier-access.js')
const provideServing = (serving: boolean): void => { provideVerifierAccess({ start: () => {}, ready: async () => {}, ...(serving ? { servesName: () => true } : {}) }) }
afterEach(() => {
  provideServing(false)
  for (const stop of listening.splice(0)) stop()
  vi.mocked(GATEWAY_TABLE.onChange).mockRestore()
  GATEWAY_TABLE.set([])
  NAME_ROUTER.setGroups([])
})

function rig (on: boolean) {
  const current: Record<string, boolean> = { 'web3.ethGatewayRedirect': on }
  const listeners: Array<(change: { key: string }) => void> = []
  const services = {
    settings: { get: (key: string) => current[key], onChange: (listener: (change: { key: string }) => void) => { listeners.push(listener); return () => {} } }
  } as unknown as ShellServices
  installNameGatewayRedirect.install({} as App, services, {} as never, {} as never)
  return { current, change: () => { for (const listener of listeners) listener({ key: 'web3.ethGatewayRedirect' }) } }
}

describe('the name-gateway-redirect installer', () => {
  it('registers nothing while the setting is off, and a handler once it is on', () => {
    const { current, change } = rig(false)
    expect(webRequestOwnerFor).toHaveBeenCalledWith({ name: 'default' })
    expect(active).toBe(0)
    current['web3.ethGatewayRedirect'] = true
    change()
    expect(active).toBe(1)
    expect(activeHeaders).toBe(1)
    change()
    expect(active).toBe(1)
    expect(activeHeaders).toBe(1)
  })

  it('registers at order 5, for every type of request to both gateway suffixes over http and https', () => {
    rig(true)
    expect(owner.onBeforeRequest).toHaveBeenCalledWith(
      5,
      { urls: ['http://*.eth.limo/*', 'https://*.eth.limo/*', 'http://*.eth.link/*', 'https://*.eth.link/*'] },
      expect.any(Function),
      expect.any(Function)
    )
    const matches = owner.onBeforeRequest.mock.calls[0]?.[2] as (url: string) => boolean
    expect(matches('https://vitalik.eth.limo/')).toBe(true)
    expect(matches('http://vitalik.eth.link/')).toBe(true)
    expect(matches('wss://vitalik.eth.limo/')).toBe(false)
    expect(matches('https://vitalik.eth.limo.evil.example/')).toBe(false)
    expect(matches('https://evil-eth.limo/')).toBe(false)
    expect(matches('https://eth.limo/')).toBe(false)
    expect(matches('https://example.com/')).toBe(false)
    expect(matches('not a url')).toBe(false)
    expect(owner.onHeadersReceived).toHaveBeenCalledWith(5, { urls: ['http://*.eth/*', 'https://*.eth/*'] }, expect.any(Function), expect.any(Function))
  })

  it('registers nothing while no gateway is in force, and a handler once one is', () => {
    GATEWAY_TABLE.set([])
    rig(true)
    expect(active).toBe(0)
    GATEWAY_TABLE.set([{ host: 'eth.limo', namespace: '.eth' }])
    expect(active).toBe(1)
    GATEWAY_TABLE.set([])
    expect(active).toBe(0)
    expect(activeHeaders).toBe(0)
  })

  it('replaces the handler when the hosts in force change, and keeps it when they do not', () => {
    rig(true)
    expect(owner.onBeforeRequest).toHaveBeenCalledTimes(1)
    GATEWAY_TABLE.set([{ host: 'eth.limo', namespace: '.eth' }, { host: 'eth.link', namespace: '.eth' }])
    expect(owner.onBeforeRequest).toHaveBeenCalledTimes(1)
    GATEWAY_TABLE.set([{ host: 'names.example', namespace: '.test' }])
    expect(active).toBe(1)
    expect(activeHeaders).toBe(1)
    expect(owner.onBeforeRequest).toHaveBeenLastCalledWith(5, { urls: ['http://*.names.example/*', 'https://*.names.example/*'] }, expect.any(Function), expect.any(Function))
    expect(owner.onHeadersReceived).toHaveBeenLastCalledWith(5, { urls: ['http://*.test/*', 'https://*.test/*'] }, expect.any(Function), expect.any(Function))
  })

  it('redirects an address under a gateway an installed resolver declared, once the table holds it', () => {
    provideServing(true)
    NAME_ROUTER.setGroups([{ key: '.test', rows: [{ kind: 'integration', id: 'fixture', state: 'on' }] }])
    GATEWAY_TABLE.set([{ host: 'names.example', namespace: '.test' }])
    rig(true)
    expect(lastRun?.({ id: 1, url: 'https://alice.names.example/a?b=1', resourceType: 'mainFrame' }, {})).toEqual({ redirectURL: 'https://alice.test/a?b=1' })
    expect(lastRun?.({ id: 2, url: 'https://vitalik.eth.limo/', resourceType: 'mainFrame' }, { cancel: false })).toEqual({ cancel: false })
  })

  it('takes the handler out when the setting goes off', () => {
    const { current, change } = rig(true)
    expect(active).toBe(1)
    current['web3.ethGatewayRedirect'] = false
    change()
    expect(active).toBe(0)
    expect(activeHeaders).toBe(0)
  })

  it('redirects a main frame and what a page loads to the .eth name, and leaves frames, objects, sockets, pings and reports alone', () => {
    provideServing(true)
    rig(true)
    const unchanged = { cancel: false }
    const details = (resourceType: string) => ({ id: 1, url: 'https://site.eth.limo/a?b=1#c', resourceType })
    for (const type of ['mainFrame', 'stylesheet', 'script', 'image', 'font', 'xhr', 'media', 'other']) {
      expect(lastRun?.(details(type), unchanged), type).toEqual({ redirectURL: 'https://site.eth/a?b=1#c' })
    }
    for (const type of ['subFrame', 'object', 'webSocket', 'ping', 'cspReport']) expect(lastRun?.(details(type), unchanged), type).toBe(unchanged)
  })

  it('gives the gateway CORS headers back to the answer of a moved page-content request, and to no other', () => {
    provideServing(true)
    rig(true)
    const unchanged = { responseHeaders: { 'content-type': ['text/plain'] } }
    const respond = (id: number, statusCode = 200) => lastHeaders?.({ id, url: 'https://site.eth/a', statusCode }, unchanged) as { responseHeaders: Record<string, string[]> }
    lastRun?.({ id: 11, url: 'https://site.eth.limo/a', resourceType: 'xhr' }, {})
    lastRun?.({ id: 12, url: 'https://site.eth.limo/', resourceType: 'mainFrame' }, {})
    expect(respond(10)).toBe(unchanged)
    expect(respond(12)).toBe(unchanged)
    const answered = respond(11)
    expect(answered.responseHeaders['access-control-allow-origin']).toEqual(['*'])
    expect(answered.responseHeaders['content-type']).toEqual(['text/plain'])
    expect(respond(11)).toBe(unchanged)
  })

  it('keeps an id across a redirect answer of the .eth name, and drops it at the final one', () => {
    provideServing(true)
    rig(true)
    const unchanged = { responseHeaders: {} }
    lastRun?.({ id: 21, url: 'https://site.eth.limo/a', resourceType: 'image' }, {})
    expect(lastHeaders?.({ id: 21, url: 'https://site.eth/a', statusCode: 302 }, unchanged)).not.toBe(unchanged)
    expect(lastHeaders?.({ id: 21, url: 'https://site.eth/b', statusCode: 200 }, unchanged)).not.toBe(unchanged)
    expect(lastHeaders?.({ id: 21, url: 'https://site.eth/b', statusCode: 200 }, unchanged)).toBe(unchanged)
  })

  it('leaves a main frame alone when the name cannot load', () => {
    rig(true)
    const unchanged = { cancel: false }
    expect(lastRun?.({ url: 'https://site.eth.limo/', resourceType: 'mainFrame' }, unchanged)).toBe(unchanged)
  })
})
