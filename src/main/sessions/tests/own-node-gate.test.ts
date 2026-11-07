import { beforeEach, describe, expect, it, vi } from 'vitest'
import { LOOPBACK_URL_PATTERNS } from '../local-node-ports.js'
import { onOwnNodePlaceChanged, ownNodePatterns, reachesOwnNode, setOwnNodePlace } from '../own-node-place.js'

interface Registered { readonly filter: { urls: string[] }, readonly run: (details: { url: string }, current: object) => Promise<object>, readonly remove: ReturnType<typeof vi.fn> }
const registered = vi.hoisted(() => ({ all: [] as Registered[] }))

vi.mock('electron', () => ({ app: { on: vi.fn() }, session: { defaultSession: {} } }))
vi.mock('../../../loader/electron/serve.js', () => ({ forEachAppSession: vi.fn() }))
vi.mock('../web-request-owner.js', () => ({
  webRequestOwnerFor: () => ({
    onBeforeRequest: (_order: number, filter: { urls: string[] }, _matches: unknown, run: Registered['run']) => {
      const remove = vi.fn()
      registered.all.push({ filter, run, remove })
      return { remove }
    }
  })
}))

const LAN = { host: '192.168.1.20', port: 1633 }
const LOOPBACK = { host: '127.0.0.1', port: 1633 }

beforeEach(() => {
  registered.all.length = 0
  setOwnNodePlace(undefined)
})

describe('which requests reach a node on a home network', () => {
  it.each([
    'http://192.168.1.20:1633/health',
    'https://192.168.1.20:1633/',
    'ws://192.168.1.20:1633/',
    'http://[::ffff:c0a8:114]:1633/stamps',
    'http://[::ffff:192.168.1.20]:1633/',
    'http://0xc0a80114:1633/',
    'http://3232235796:1633/',
    'HTTP://192.168.1.20:1633/'
  ])('is true for %s', (url) => {
    expect(reachesOwnNode(url, LAN)).toBe(true)
  })

  it.each([
    'http://192.168.1.20:1634/',
    'http://192.168.1.20/',
    'http://192.168.1.21:1633/',
    'http://127.0.0.1:1633/',
    'https://example.com:1633/',
    'not a url',
    ''
  ])('is false for %s', (url) => {
    expect(reachesOwnNode(url, LAN)).toBe(false)
  })

  it('takes the scheme\'s own port when the address names none', () => {
    expect(reachesOwnNode('http://192.168.1.20/', { host: '192.168.1.20', port: 80 })).toBe(true)
    expect(reachesOwnNode('https://192.168.1.20/', { host: '192.168.1.20', port: 443 })).toBe(true)
    expect(reachesOwnNode('https://192.168.1.20/', { host: '192.168.1.20', port: 80 })).toBe(false)
  })

  it('matches an IPv6 address on any spelling of it', () => {
    const place = { host: '[fd00::5]', port: 1633 }
    expect(reachesOwnNode('http://[fd00::5]:1633/', place)).toBe(true)
    expect(reachesOwnNode('http://[FD00:0:0:0:0:0:0:5]:1633/', place)).toBe(true)
    expect(reachesOwnNode('http://[fd00::6]:1633/', place)).toBe(false)
  })

  it('has a pattern for the address, and for the IPv4-mapped spelling of it, under each scheme', () => {
    const patterns = ownNodePatterns(LAN)
    expect(patterns).toContain('http://192.168.1.20/*')
    expect(patterns).toContain('wss://192.168.1.20/*')
    expect(patterns).toContain('https://[::ffff:c0a8:114]/*')
    expect(patterns).toHaveLength(8)
  })
})

describe('which requests reach a node on this computer', () => {
  it.each([
    'http://127.0.0.1:1633/',
    'http://localhost:1633/',
    'http://[::1]:1633/',
    'http://[::ffff:7f00:1]:1633/',
    'http://2130706433:1633/'
  ])('is true for %s, on every spelling of loopback', (url) => {
    expect(reachesOwnNode(url, LOOPBACK)).toBe(true)
  })

  it('is false for another port, and for an address that is not this computer', () => {
    expect(reachesOwnNode('http://127.0.0.1:1634/', LOOPBACK)).toBe(false)
    expect(reachesOwnNode('http://192.168.1.20:1633/', LOOPBACK)).toBe(false)
  })

  it('is looked at under every loopback pattern', () => {
    expect(ownNodePatterns(LOOPBACK)).toEqual([...LOOPBACK_URL_PATTERNS])
    expect(ownNodePatterns({ host: 'localhost', port: 1633 })).toEqual([...LOOPBACK_URL_PATTERNS])
  })
})

describe('the place of the node', () => {
  it('tells whoever listens when it changes', () => {
    const heard = vi.fn()
    onOwnNodePlaceChanged(heard)
    setOwnNodePlace(LAN)
    setOwnNodePlace(undefined)
    expect(heard).toHaveBeenCalledTimes(2)
  })
})

/** The gate and the place it reads, as modules loaded afresh, so the sessions another test covered are not covered again. */
async function fresh (): Promise<{ install: (target: never) => void, place: typeof setOwnNodePlace }> {
  vi.resetModules()
  const gate = await import('../own-node-gate.js')
  const place = await import('../own-node-place.js')
  await gate.ownNodeGateSubsystem.beforeReady?.()
  return { install: gate.installOwnNodeGate, place: place.setOwnNodePlace }
}

describe('the own node gate', () => {
  it('registers nothing while no node is named, and cancels a request to the node once one is', async () => {
    const { install, place } = await fresh()
    install({} as never)
    expect(registered.all).toHaveLength(0)
    place(LAN)
    expect(registered.all).toHaveLength(1)
    const { filter, run } = registered.all[0]!
    expect(filter.urls).toEqual([...ownNodePatterns(LAN)])
    expect(await run({ url: 'http://192.168.1.20:1633/bzz/x' }, { marker: 1 })).toEqual({ marker: 1, cancel: true })
    expect(await run({ url: 'http://192.168.1.20:8080/' }, { marker: 2 })).toEqual({ marker: 2 })
  })

  it('takes the old registration back out and registers the new place, and takes it out when the node is forgotten', async () => {
    const { install, place } = await fresh()
    place(LAN)
    install({} as never)
    expect(registered.all).toHaveLength(1)
    place(LOOPBACK)
    expect(registered.all[0]!.remove).toHaveBeenCalledTimes(1)
    expect(registered.all).toHaveLength(2)
    expect(registered.all[1]!.filter.urls).toEqual([...LOOPBACK_URL_PATTERNS])
    place(undefined)
    expect(registered.all[1]!.remove).toHaveBeenCalledTimes(1)
    expect(registered.all).toHaveLength(2)
  })

  it('covers a session once, however often it is installed, and every session when the place changes', async () => {
    const { install, place } = await fresh()
    place(LAN)
    const target = {} as never
    install(target)
    install(target)
    expect(registered.all).toHaveLength(1)
    install({} as never)
    expect(registered.all).toHaveLength(2)
    place(LOOPBACK)
    expect(registered.all).toHaveLength(4)
  })
})
