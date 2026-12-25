import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { INTEGRATION_HOST_AGENT_ARGUMENT, INTEGRATION_HOST_ENTRY_ARGUMENT, INTEGRATION_HOST_NET_ARGUMENT, INTEGRATION_HOST_PORT_CHANNEL, INTEGRATION_HOST_READY_CHANNEL, INTEGRATION_HOST_TUNNEL_ARGUMENT, INTEGRATION_HOST_TUNNEL_PORT_CHANNEL } from '../../main/channels.js'
import { componentLaunchArgument } from '../../main/integration-host/component-launch.js'
import { installHostNet } from '../integration-host-net-world.js'
import { installHostSecrets } from '../integration-host-secrets-world.js'
import { installHostApi } from '../integration-host-world.js'
import { createHostRuntime } from '../integration-host-surface.js'
import { installSurfaceCodeStream } from '../surface/main-world-code-stream.js'
import { installSurfaceErrors } from '../surface/main-world-errors.js'
import { installSurfaceSockets } from '../surface/main-world-sockets.js'
import { installSurfaceUdp } from '../surface/main-world-udp.js'

const electron = vi.hoisted(() => ({
  installed: [] as Array<{ func: unknown, args: unknown[] }>,
  failInstall: false,
  sent: [] as string[],
  listeners: new Map<string, (event: { ports: unknown[] }) => void>()
}))
vi.mock('electron', () => ({
  contextBridge: {
    executeInMainWorld: (script: { func: unknown, args: unknown[] }) => {
      if (electron.failInstall) throw new Error('no main world')
      electron.installed.push(script)
    }
  },
  ipcRenderer: {
    send: (channel: string) => { electron.sent.push(channel) },
    on: (channel: string, listener: (event: { ports: unknown[] }) => void) => { electron.listeners.set(channel, listener) }
  }
}))

const ENTRY = 'https://offer.example/host.html'
const original = { argv: process.argv, isMainFrame: (process as { isMainFrame?: boolean }).isMainFrame }

async function load (options: { href: string, mainFrame: boolean, argument?: string, net?: boolean, tunnel?: boolean, agent?: boolean, extra?: string[], component?: boolean }): Promise<void> {
  vi.resetModules()
  vi.stubGlobal('location', { href: options.href })
  Object.assign(process, { isMainFrame: options.mainFrame })
  process.argv = ['electron', ...(options.argument === undefined ? [] : [options.argument]), ...(options.net === true ? [INTEGRATION_HOST_NET_ARGUMENT] : []), ...(options.tunnel === true ? [INTEGRATION_HOST_TUNNEL_ARGUMENT] : []), ...(options.agent === true ? [INTEGRATION_HOST_AGENT_ARGUMENT] : []), ...(options.extra ?? [])]
  await (options.component === true ? import('../integration-component-host.js') : import('../integration-host.js'))
}

beforeEach(() => {
  electron.installed.length = 0
  electron.failInstall = false
  electron.sent.length = 0
  electron.listeners.clear()
})

afterEach(() => {
  vi.unstubAllGlobals()
  process.argv = original.argv
  Object.assign(process, { isMainFrame: original.isMainFrame })
})

describe('the integration host preload checks the document before it exposes anything', () => {
  it('stands orivonIntegration in the main world and reports ready in the declared entry\'s main frame', async () => {
    await load({ href: ENTRY, mainFrame: true, argument: `${INTEGRATION_HOST_ENTRY_ARGUMENT}${ENTRY}` })
    expect(electron.installed.map((script) => String(script.func))).toEqual([String(installSurfaceErrors), String(installHostSecrets), String(installSurfaceCodeStream), String(installHostApi)])
    expect(electron.sent).toEqual([INTEGRATION_HOST_READY_CHANNEL])
    expect(electron.listeners.has(INTEGRATION_HOST_PORT_CHANNEL)).toBe(true)
  })

  it('exposes nothing in another document of the same origin', async () => {
    await load({ href: 'https://offer.example/other.html', mainFrame: true, argument: `${INTEGRATION_HOST_ENTRY_ARGUMENT}${ENTRY}` })
    expect(electron.installed).toEqual([])
    expect(electron.sent).toEqual([])
  })

  it('exposes nothing in a subframe', async () => {
    await load({ href: ENTRY, mainFrame: false, argument: `${INTEGRATION_HOST_ENTRY_ARGUMENT}${ENTRY}` })
    expect(electron.installed).toEqual([])
  })

  it('exposes nothing when no entry was declared', async () => {
    await load({ href: ENTRY, mainFrame: true })
    expect(electron.installed).toEqual([])
    expect(electron.sent).toEqual([])
  })

  it('is not reported ready when the surface could not be stood in the main world', async () => {
    electron.failInstall = true
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await load({ href: ENTRY, mainFrame: true, argument: `${INTEGRATION_HOST_ENTRY_ARGUMENT}${ENTRY}` })
    expect(electron.sent).toEqual([])
  })

  it('keeps the port the browser delivers and reports nothing of it to the page', async () => {
    await load({ href: ENTRY, mainFrame: true, argument: `${INTEGRATION_HOST_ENTRY_ARGUMENT}${ENTRY}` })
    const port = { start: vi.fn(), close: vi.fn(), postMessage: vi.fn(), onmessage: null }
    electron.listeners.get(INTEGRATION_HOST_PORT_CHANNEL)?.({ ports: [port] })
    expect(port.start).toHaveBeenCalledOnce()
    electron.listeners.get(INTEGRATION_HOST_PORT_CHANNEL)?.({ ports: [] })
    const second = { start: vi.fn(), close: vi.fn(), postMessage: vi.fn(), onmessage: null }
    electron.listeners.get(INTEGRATION_HOST_PORT_CHANNEL)?.({ ports: [second] })
    expect(second.close).toHaveBeenCalledOnce()
    // The main world is handed closures over the isolated world's state, never the port.
    const [bridge] = electron.installed[3]?.args as [Record<string, unknown>]
    expect(Object.keys(bridge).sort()).toEqual(['callCode', 'callStream', 'condition', 'onForget', 'progress', 'provide', 'report', 'rowFetch', 'use'])
    expect(Object.values(bridge).every((member) => typeof member === 'function')).toBe(true)
  })
})

describe('the secrets of a page host', () => {
  it('are handed to the main world as three closures, installed just before the surface, and to no document but the declared entry', async () => {
    await load({ href: ENTRY, mainFrame: true, argument: `${INTEGRATION_HOST_ENTRY_ARGUMENT}${ENTRY}` })
    // The error helpers' slot, the secrets, the code-stream builder, the surface.
    expect(electron.installed).toHaveLength(4)
    const [bridge] = electron.installed[1]?.args as [Record<string, unknown>]
    expect(String(electron.installed[1]?.func)).toBe(String(installHostSecrets))
    expect(String(electron.installed[3]?.func)).toBe(String(installHostApi))
    expect(Object.keys(bridge).sort()).toEqual(['secretsAvailable', 'secretsDecrypt', 'secretsEncrypt'])
    expect(Object.values(bridge).every((member) => typeof member === 'function')).toBe(true)

    electron.installed.length = 0
    await load({ href: 'https://offer.example/other.html', mainFrame: true, argument: `${INTEGRATION_HOST_ENTRY_ARGUMENT}${ENTRY}` })
    expect(electron.installed).toEqual([])
  })
})

describe('the host of an AI agent', () => {
  const declared = `${INTEGRATION_HOST_ENTRY_ARGUMENT}${ENTRY}`

  it('is handed the plan and mode members in its bridge, and a host that was not launched as an agent\'s is not', async () => {
    await load({ href: ENTRY, mainFrame: true, argument: declared, agent: true })
    const [agentBridge] = electron.installed[3]?.args as [Record<string, unknown>]
    expect(Object.keys(agentBridge).sort()).toEqual(['callCode', 'callStream', 'condition', 'mode', 'onForget', 'plan', 'progress', 'provide', 'report', 'rowFetch', 'use'])
    electron.installed.length = 0
    await load({ href: ENTRY, mainFrame: true, argument: declared })
    const [plain] = electron.installed[3]?.args as [Record<string, unknown>]
    expect(Object.keys(plain)).not.toContain('plan')
    expect(Object.keys(plain)).not.toContain('mode')
  })

  it('is told by the launch argument of the browser, which a page cannot add', async () => {
    await load({ href: ENTRY, mainFrame: true, argument: declared, agent: true, net: true })
    const funcs = electron.installed.map((script) => String(script.func))
    expect(funcs).toContain(String(installHostApi))
    expect(electron.sent).toEqual([INTEGRATION_HOST_READY_CHANNEL])
  })
})

describe('an integration host that reaches the network', () => {
  const declared = `${INTEGRATION_HOST_ENTRY_ARGUMENT}${ENTRY}`

  it('is given the error helpers, the socket and the UDP builders, then the network, then the surface with its secrets and code-stream builder just before it, and is ready only after them all', async () => {
    await load({ href: ENTRY, mainFrame: true, argument: declared, net: true })

    const funcs = electron.installed.map((script) => String(script.func))
    expect(funcs.slice(0, 7)).toEqual([String(installSurfaceErrors), String(installSurfaceSockets), String(installSurfaceUdp), String(installHostNet), String(installHostSecrets), String(installSurfaceCodeStream), String(installHostApi)])
    expect(funcs.length).toBeGreaterThan(6)
    expect(electron.sent).toEqual([INTEGRATION_HOST_READY_CHANNEL])
  })

  it('hands the main world closures only, never a port or the ipc object', async () => {
    await load({ href: ENTRY, mainFrame: true, argument: declared, net: true })

    const [bridge] = electron.installed[3]?.args as [Record<string, unknown>]
    expect(Object.keys(bridge).sort()).toEqual(['netConnect', 'netConnectSecure', 'netListen', 'netListenSecure', 'netLookup', 'netUdpBind', 'routerClose', 'routerOpen'])
    for (const member of Object.values(bridge)) expect(typeof member).toBe('function')
  })

  it('is not reported ready when the network could not be stood', async () => {
    electron.failInstall = true
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await load({ href: ENTRY, mainFrame: true, argument: declared, net: true })

    expect(electron.sent).toEqual([])
  })

  it('gets no network from a document that is not the declared entry', async () => {
    await load({ href: 'https://offer.example/other.html', mainFrame: true, argument: declared, net: true })

    expect(electron.installed).toEqual([])
  })

  it('has neither the network nor the routed fetch when it was not launched with the argument', async () => {
    await load({ href: ENTRY, mainFrame: true, argument: declared })

    expect(electron.installed.map((script) => String(script.func))).toEqual([String(installSurfaceErrors), String(installHostSecrets), String(installSurfaceCodeStream), String(installHostApi)])
  })
})

describe('a component\'s document', () => {
  const declared = `${INTEGRATION_HOST_ENTRY_ARGUMENT}${ENTRY}`
  const launch = { glue: 'https://offer.example/logic/c.p2/c.js', base: 'https://offer.example/logic/c.p2/', egress: false, background: false, codes: { 'CALC_0_1@offer.example': ['add'] } }
  const component = [componentLaunchArgument(launch)]

  beforeEach(() => { vi.stubGlobal('Worker', class { postMessage (): void {} terminate (): void {} }) })

  it('gets no network and no surface in its main world, even launched with the arguments of a page, and is ready and takes its channel', async () => {
    await load({ component: true, href: ENTRY, mainFrame: true, argument: declared, net: true, tunnel: true, agent: true, extra: component })

    expect(electron.installed).toEqual([])
    expect(electron.sent).toEqual([INTEGRATION_HOST_READY_CHANNEL])
    expect([...electron.listeners.keys()]).toEqual([INTEGRATION_HOST_PORT_CHANNEL])
  })

  it('is stood by nothing in another document, in a subframe, or with no entry declared', async () => {
    await load({ component: true, href: 'https://offer.example/other.html', mainFrame: true, argument: declared, extra: component })
    await load({ component: true, href: ENTRY, mainFrame: false, argument: declared, extra: component })
    await load({ component: true, href: ENTRY, mainFrame: true, extra: component })

    expect(electron.sent).toEqual([])
    expect(electron.listeners.size).toBe(0)
  })

  it('is not stood by the preload of a page, which is not reported ready', async () => {
    await load({ href: ENTRY, mainFrame: true, argument: declared, net: true, extra: component })

    expect(electron.installed).toEqual([])
    expect(electron.sent).toEqual([])
    expect(electron.listeners.size).toBe(0)
  })

  it('has a preload that stands nothing in a page\'s document, or with a launch it cannot read', async () => {
    await load({ component: true, href: ENTRY, mainFrame: true, argument: declared, net: true })
    await load({ component: true, href: ENTRY, mainFrame: true, argument: declared, extra: [componentLaunchArgument({ ...launch, codes: {} })] })

    expect(electron.installed).toEqual([])
    expect(electron.sent).toEqual([])
    expect(electron.listeners.size).toBe(0)
  })
})

describe('the host of a tunnel integration', () => {
  const declared = `${INTEGRATION_HOST_ENTRY_ARGUMENT}${ENTRY}`

  it('is also handed the way to register the opener and listens for the ports of its streams, and is ready after the surface', async () => {
    await load({ href: ENTRY, mainFrame: true, argument: declared, net: true, tunnel: true })

    const funcs = electron.installed.map((script) => String(script.func))
    expect(funcs.slice(0, 7)).toEqual([String(installSurfaceErrors), String(installSurfaceSockets), String(installSurfaceUdp), String(installHostNet), String(installHostSecrets), String(installSurfaceCodeStream), String(installHostApi)])
    const [bridge] = electron.installed[3]?.args as [Record<string, unknown>]
    expect(Object.keys(bridge).sort()).toEqual(['netConnect', 'netConnectSecure', 'netListen', 'netListenSecure', 'netLookup', 'netUdpBind', 'routerClose', 'routerOpen', 'tunnel'])
    // An entry whose kinds hold no udp: the bridge names no datagrams at all.
    expect(Object.keys(bridge['tunnel'] as object).sort()).toEqual(['provide'])
    expect(typeof (bridge['tunnel'] as { provide: unknown }).provide).toBe('function')
    expect(electron.listeners.has(INTEGRATION_HOST_TUNNEL_PORT_CHANNEL)).toBe(true)
    expect(electron.sent).toEqual([INTEGRATION_HOST_READY_CHANNEL])
  })

  it('gets nothing of a tunnel from the argument alone, because a tunnel dials through the network it was given', async () => {
    await load({ href: ENTRY, mainFrame: true, argument: declared, tunnel: true })

    expect(electron.listeners.has(INTEGRATION_HOST_TUNNEL_PORT_CHANNEL)).toBe(false)
    expect(electron.installed.map((script) => String(script.func))).toEqual([String(installSurfaceErrors), String(installHostSecrets), String(installSurfaceCodeStream), String(installHostApi)])
  })

  it('does not listen for stream ports in a host that reaches the network and is no tunnel', async () => {
    await load({ href: ENTRY, mainFrame: true, argument: declared, net: true })

    expect(electron.listeners.has(INTEGRATION_HOST_TUNNEL_PORT_CHANNEL)).toBe(false)
    const [bridge] = electron.installed[3]?.args as [Record<string, unknown>]
    expect('tunnel' in bridge).toBe(false)
  })

  it('listens for nothing in a document that is not the declared entry', async () => {
    await load({ href: 'https://offer.example/other.html', mainFrame: true, argument: declared, net: true, tunnel: true })

    expect(electron.listeners.has(INTEGRATION_HOST_TUNNEL_PORT_CHANNEL)).toBe(false)
  })
})

describe('a request the browser could not read', () => {
  it('is refused to the page that asked and never sent', async () => {
    const posted: unknown[] = []
    const runtime = createHostRuntime()
    runtime.accept({ start: vi.fn(), close: vi.fn(), postMessage: (message: unknown) => { posted.push(message) }, onmessage: null })
    await expect(runtime.bridge.use(['not a code'], undefined)).rejects.toMatchObject({ code: 'invalid' })
    await expect(runtime.bridge.use([], undefined)).rejects.toMatchObject({ code: 'invalid' })
    await expect(runtime.bridge.callCode('ETH_NET_0_1', 'call', new Array(17).fill(1), undefined)).rejects.toMatchObject({ code: 'invalid' })
    expect(posted).toEqual([])
    void runtime.bridge.use(['ETH_NET_0_1'], undefined)
    expect(posted).toHaveLength(1)
  })
})
