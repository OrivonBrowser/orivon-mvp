import { afterEach, describe, expect, it } from 'vitest'
import { upnpNat } from '@achingbrain/nat-port-mapper'
import type { Gateway, MapPortOptions, PortMapping } from '@achingbrain/nat-port-mapper'
import { CLOSE_MS, LEASE_MS, controlStaysOnGateway, createPortMapper } from '../port-mapper.js'
import type { FoundRouter, PortMapper } from '../port-mapper.js'
import { startFakeRouter } from './fake-router.test-helpers.js'
import type { FakeRouter } from './fake-router.test-helpers.js'

const PORT = 51_234
const PUBLIC = '93.184.216.34'

interface Calls { readonly asked: string[], readonly maps: Array<{ port: number, host: string, options: MapPortOptions | undefined }>, readonly unmapped: number[], stopped: number }

/** A gateway that is scripted, and the record of what it was asked. */
function scripted (script: { host?: string, external?: string | Error, mapped?: number | Error, hang?: boolean } = {}): { gateway: Gateway, calls: Calls } {
  const calls: Calls = { asked: [], maps: [], unmapped: [], stopped: 0 }
  const gateway: Gateway = {
    id: 'router',
    host: script.host ?? '192.168.1.1',
    port: 5351,
    family: 'IPv4',
    externalIp: async () => {
      calls.asked.push('externalIp')
      if (script.hang === true) return await new Promise<string>(() => {})
      if (script.external instanceof Error) throw script.external
      return script.external ?? PUBLIC
    },
    map: async (port, host, options): Promise<PortMapping> => {
      calls.maps.push({ port, host, options })
      if (script.mapped instanceof Error) throw script.mapped
      return { externalHost: PUBLIC, externalPort: script.mapped ?? port, internalHost: host, internalPort: port, protocol: 'TCP' }
    },
    mapAll: async function * () {},
    unmap: async (port) => { calls.unmapped.push(port) },
    stop: async () => { calls.stopped += 1 }
  }
  return { gateway, calls }
}

const routersOf = (...found: FoundRouter[]): ((signal: AbortSignal) => AsyncIterable<FoundRouter>) => async function * () { yield * found }

function mapperFor (found: FoundRouter[], over: { tunnel?: () => boolean, localAddress?: (gateway: string) => string | undefined } = {}): PortMapper {
  return createPortMapper({ tunnel: over.tunnel ?? (() => false), routers: routersOf(...found), localAddress: over.localAddress ?? (() => '192.168.1.17') })
}

describe('the port mapper', () => {
  it('asks the router for the port the node listens on, for an hour, renewed, and says so', async () => {
    const { gateway, calls } = scripted()
    const mapper = mapperFor([{ kind: 'pmp', gateway }])
    expect(await mapper.open(PORT)).toEqual({ state: 'mapped', port: PORT })
    expect(calls.maps).toEqual([{ port: PORT, host: '192.168.1.17', options: expect.objectContaining({ protocol: 'tcp', externalPort: PORT, ttl: LEASE_MS, autoRefresh: true }) as MapPortOptions }])
    expect(LEASE_MS).toBe(3_600_000)
    expect(mapper.state()).toEqual({ state: 'mapped', port: PORT })
  })

  it('removes the mapping when it is closed, and says nothing was asked afterwards', async () => {
    const { gateway, calls } = scripted()
    const mapper = mapperFor([{ kind: 'pmp', gateway }])
    await mapper.open(PORT)
    await mapper.close()
    expect(calls.stopped).toBe(1)
    expect(mapper.state()).toEqual({ state: 'off' })
  })

  it('does not ask twice for the port it holds, and lets go of the old mapping for another port', async () => {
    const { gateway, calls } = scripted()
    const mapper = mapperFor([{ kind: 'pmp', gateway }])
    await mapper.open(PORT)
    await mapper.open(PORT)
    expect(calls.maps).toHaveLength(1)
    await mapper.open(PORT + 1)
    expect(calls.stopped).toBeGreaterThanOrEqual(1)
    expect(calls.maps.map((entry) => entry.port)).toEqual([PORT, PORT + 1])
  })

  it('says none when no router answers, and when the router refuses', async () => {
    expect(await mapperFor([]).open(PORT)).toEqual({ state: 'none' })
    const refused = scripted({ mapped: new Error('Not Authorized/Refused') })
    expect(await mapperFor([{ kind: 'pmp', gateway: refused.gateway }]).open(PORT)).toEqual({ state: 'none' })
    expect(refused.calls.stopped).toBe(1)
  })

  it('goes on to the next router when one does not map', async () => {
    const broken = scripted({ external: new Error('timed out') })
    const working = scripted()
    const mapper = mapperFor([{ kind: 'pmp', gateway: broken.gateway }, { kind: 'pmp', gateway: working.gateway }])
    expect(await mapper.open(PORT)).toEqual({ state: 'mapped', port: PORT })
    expect(broken.calls.stopped).toBe(1)
    expect(working.calls.stopped).toBe(0)
  })

  it.each(['192.168.1.5', '10.0.0.3', '100.64.12.9', '169.254.1.1', '127.0.0.1', '172.20.0.2'])('says the router is not public when its own address is %s, and maps nothing', async (external) => {
    const { gateway, calls } = scripted({ external })
    expect(await mapperFor([{ kind: 'pmp', gateway }]).open(PORT)).toEqual({ state: 'not-public' })
    expect(calls.maps).toEqual([])
    expect(calls.stopped).toBe(1)
  })

  it('maps through a second router when the first one sits behind another', async () => {
    const behind = scripted({ external: '192.168.0.9' })
    const front = scripted()
    expect(await mapperFor([{ kind: 'pmp', gateway: behind.gateway }, { kind: 'pmp', gateway: front.gateway }]).open(PORT)).toEqual({ state: 'mapped', port: PORT })
  })

  it.each(['203.0.113.7', '8.8.8.8', '93.184.216.34', '::1'])('asks only a router on the local network, never %s', async (host) => {
    const { gateway, calls } = scripted({ host })
    expect(await mapperFor([{ kind: 'pmp', gateway }]).open(PORT)).toEqual({ state: 'none' })
    expect(calls.asked).toEqual([])
    expect(calls.maps).toEqual([])
  })

  it('refuses an external port other than the one asked for, because the node announces the port it listens on', async () => {
    const { gateway, calls } = scripted({ mapped: PORT + 7 })
    expect(await mapperFor([{ kind: 'pmp', gateway }]).open(PORT)).toEqual({ state: 'none' })
    expect(calls.unmapped).toEqual([PORT])
  })

  it('asks no router while the node follows a tunnel, and answers off', async () => {
    const { gateway, calls } = scripted()
    let tunnel = true
    let searched = 0
    const mapper = createPortMapper({ tunnel: () => tunnel, localAddress: () => '192.168.1.17', routers: async function * () { searched += 1; yield { kind: 'pmp', gateway } } })
    expect(await mapper.open(PORT)).toEqual({ state: 'off' })
    expect(searched).toBe(0)
    tunnel = false
    expect(await mapper.open(PORT)).toEqual({ state: 'mapped', port: PORT })
    expect(calls.maps).toHaveLength(1)
  })

  it('gives a mapping back that a close overtook while the router was still answering', async () => {
    let release: () => void = () => {}
    const slow = scripted()
    const gate = new Promise<void>((resolve) => { release = resolve })
    const original = slow.gateway.map
    slow.gateway.map = async (...args) => { await gate; return await original.call(slow.gateway, ...args) }
    const mapper = mapperFor([{ kind: 'pmp', gateway: slow.gateway }])
    const opening = mapper.open(PORT)
    await new Promise((resolve) => setTimeout(resolve, 10))
    await mapper.close()
    release()
    await opening
    expect(mapper.state()).toEqual({ state: 'off' })
    expect(slow.calls.stopped).toBeGreaterThanOrEqual(1)
  })

  it('lets go of a router that never answers when the time to find one is over', async () => {
    const { gateway } = scripted({ hang: true })
    const mapper = createPortMapper({ tunnel: () => false, localAddress: () => '192.168.1.17', routers: async function * (signal) { yield { kind: 'pmp', gateway }; await new Promise((_, reject) => { signal.addEventListener('abort', () => { reject(new Error('over')) }) }) } })
    const opening = mapper.open(PORT)
    await mapper.close()
    expect(await opening).toEqual({ state: 'off' })
  }, CLOSE_MS * 3)

  it('tells a listener each change of state', async () => {
    const { gateway } = scripted()
    const mapper = mapperFor([{ kind: 'pmp', gateway }])
    const seen: string[] = []
    const stop = mapper.onChange(() => { seen.push(mapper.state().state) })
    await mapper.open(PORT)
    await mapper.close()
    stop()
    await mapper.open(PORT)
    expect(seen).toEqual(['searching', 'mapped', 'off'])
  })
})

describe('a UPnP router, through the library', () => {
  const routers: FakeRouter[] = []
  afterEach(async () => { await Promise.all(routers.splice(0).map(async (router) => { await router.close() })) })

  async function mapperAt (router: FakeRouter): Promise<PortMapper> {
    const gateway = await upnpNat().getGateway(router.descriptor)
    return createPortMapper({ tunnel: () => false, isLan: () => true, localAddress: () => '192.168.1.17', routers: routersOf({ kind: 'upnp', gateway }) })
  }
  const started = async (options?: Parameters<typeof startFakeRouter>[0]): Promise<FakeRouter> => {
    const router = await startFakeRouter(options)
    routers.push(router)
    return router
  }

  it('finds the external address, maps the port the node listens on, and removes the mapping when closed', async () => {
    const router = await started()
    const mapper = await mapperAt(router)
    expect(await mapper.open(PORT)).toEqual({ state: 'mapped', port: PORT })
    // The library asks for the external address once more after the mapping, to name it in its answer.
    expect(router.actions.map((entry) => entry.action)).toEqual(['GetExternalIPAddress', 'AddAnyPortMapping', 'GetExternalIPAddress'])
    expect(router.actions[1]?.args).toMatchObject({ NewExternalPort: String(PORT), NewInternalPort: String(PORT), NewInternalClient: '192.168.1.17', NewProtocol: 'TCP', NewLeaseDuration: '3600' })
    await mapper.close()
    expect(router.actions.at(-1)).toEqual({ action: 'DeletePortMapping', args: expect.objectContaining({ NewExternalPort: String(PORT) }) as Record<string, string> })
  })

  it('says the router is not public when it reports a private address', async () => {
    const mapper = await mapperAt(await started({ externalIp: '10.20.30.40' }))
    expect(await mapper.open(PORT)).toEqual({ state: 'not-public' })
  })

  it('says none when the router answers every action with a fault', async () => {
    const mapper = await mapperAt(await started({ refuse: true }))
    expect(await mapper.open(PORT)).toEqual({ state: 'none' })
  })

  it('never posts to a control URL that names another host, a loopback service or the internet', async () => {
    const victim = await started()
    for (const lie of [`${victim.origin}/control`, 'http://203.0.113.9:8080/control', 'https://127.0.0.1/control', 'http://user:pass@127.0.0.1/control']) {
      const liar = await started({ controlURL: () => lie })
      const gateway = await upnpNat().getGateway(liar.descriptor)
      expect(controlStaysOnGateway(gateway), lie).toBe(false)
    }
    const liar = await started({ controlURL: () => `${victim.origin}/control` })
    const mapper = await mapperAt(liar)
    expect(await mapper.open(PORT)).toEqual({ state: 'none' })
    expect(victim.actions).toEqual([])
    expect(liar.actions).toEqual([])
  })

  it('follows no redirect of the router\'s: nothing is posted to the address it names', async () => {
    const elsewhere = await started()
    const router = await started({ redirect: `${elsewhere.origin}/control` })
    const mapper = await mapperAt(router)
    expect(await mapper.open(PORT)).toEqual({ state: 'none' })
    expect(router.actions.length).toBeGreaterThan(0)
    expect(elsewhere.actions).toEqual([])
  })

  it('removes the mapping at the description it checked, after the library would have searched again', async () => {
    const router = await started()
    const gateway = await upnpNat().getGateway(router.descriptor)
    const mapper = createPortMapper({ tunnel: () => false, isLan: () => true, localAddress: () => '192.168.1.17', routers: routersOf({ kind: 'upnp', gateway }) })
    await mapper.open(PORT)
    expect((gateway as unknown as { gateway: { service: { expires: number } } }).gateway.service.expires).toBe(Number.MAX_SAFE_INTEGER)
    await mapper.close()
  })

  it('accepts a control URL given as a path or as the router\'s own full address', async () => {
    const own = await started({ controlURL: (origin) => `${origin}/control` })
    expect(controlStaysOnGateway(await upnpNat().getGateway(own.descriptor))).toBe(true)
    const relative = await started()
    expect(controlStaysOnGateway(await upnpNat().getGateway(relative.descriptor))).toBe(true)
  })

  it('refuses a gateway object whose description cannot be read, instead of trusting it', () => {
    expect(controlStaysOnGateway({ host: '192.168.1.1', port: 80 })).toBe(false)
  })
})
