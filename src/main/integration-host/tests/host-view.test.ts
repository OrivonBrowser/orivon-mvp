import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { WebContents } from 'electron'
import { INTEGRATION_HOST_ENTRY_ARGUMENT, INTEGRATION_HOST_NET_ARGUMENT, INTEGRATION_HOST_NET_SERVERS_ARGUMENT, INTEGRATION_HOST_PACKAGE_ARGUMENT, INTEGRATION_HOST_PORT_CHANNEL, INTEGRATION_HOST_PROVIDES_ARGUMENT, INTEGRATION_HOST_READY_CHANNEL } from '../../channels.js'
import { createBusy } from '../../web3site-data/site-busy.js'
import { isIntegrationHost, markIntegrationHost, openedHostOf, openHostView } from '../host-view.js'

const ORIGIN = 'https://offer.example'
const ENTRY = `${ORIGIN}/host.html`

interface FakeContents {
  readonly options: { webPreferences: Record<string, unknown> }
  readonly frame: { readonly id: string, postMessage: ReturnType<typeof vi.fn> }
  readonly ipcHandlers: Map<string, (event: { senderFrame: unknown }) => void>
  readonly listeners: Map<string, Array<(...args: unknown[]) => void>>
  url: string
  destroyed: boolean
  closed: number
}

const electron = vi.hoisted(() => ({ made: [] as unknown[], loadUrl: vi.fn() }))

vi.mock('electron', () => ({
  WebContentsView: class {
    readonly webContents: unknown
    constructor (options: { webPreferences: Record<string, unknown> }) {
      const frame = { id: 'main', postMessage: vi.fn() }
      const ipcHandlers = new Map<string, (event: { senderFrame: unknown }) => void>()
      const listeners = new Map<string, Array<(...args: unknown[]) => void>>()
      const contents: FakeContents & Record<string, unknown> = {
        options, frame, ipcHandlers, listeners, url: '', destroyed: false, closed: 0,
        mainFrame: frame,
        ipc: { on: (channel: string, handler: (event: { senderFrame: unknown }) => void) => { ipcHandlers.set(channel, handler) } },
        loadURL: async (url: string) => { await electron.loadUrl(url, contents) },
        getURL: () => contents.url,
        setAudioMuted: () => {},
        setWebRTCIPHandlingPolicy: () => {},
        isDestroyed: () => contents.destroyed,
        close: () => { contents.closed += 1; contents.destroyed = true; listeners.get('destroyed')?.forEach((listener) => { listener() }) },
        getOSProcessId: () => 4242,
        once: (event: string, listener: () => void) => { listeners.set(event, [...(listeners.get(event) ?? []), listener]) },
        on: (event: string, listener: (...args: unknown[]) => void) => { listeners.set(event, [...(listeners.get(event) ?? []), listener]) }
      }
      this.webContents = contents
      electron.made.push(contents)
    }

    setBounds (): void {}
  }
}))
vi.mock('../host-session.js', () => ({ openHostSession: async () => ({ name: 'session' }), assertHostConfined: async () => {} }))
vi.mock('../../shell/lock-navigation.js', () => ({ lockNavigation: () => {} }))

const spec = { origin: ORIGIN, declarationId: 'host', source: { storage: undefined as never, bundleHash: 'h' }, tunnelOf: () => 'held', entryUrl: ENTRY }
const lastContents = (): FakeContents & Record<string, unknown> => electron.made[electron.made.length - 1] as FakeContents & Record<string, unknown>

beforeEach(() => {
  electron.made.length = 0
  electron.loadUrl.mockReset()
  electron.loadUrl.mockImplementation(async (url: string, contents: FakeContents) => { contents.url = url })
})

describe('the view of a sealed host', () => {
  it('is offscreen, sandboxed and isolated, so it is never a window the page trackers, history and shortcuts watch', async () => {
    await openHostView(spec)
    const { webPreferences } = lastContents().options
    expect(webPreferences).toMatchObject({ offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false, disableDialogs: true })
  })

  it('is recorded as an integration host before it loads anything', async () => {
    let markedAtLoad = false
    electron.loadUrl.mockImplementation(async (url: string, contents: FakeContents) => { markedAtLoad = isIntegrationHost(contents as unknown as WebContents); contents.url = url })
    await openHostView(spec)
    expect(markedAtLoad).toBe(true)
    expect(isIntegrationHost(lastContents() as unknown as WebContents)).toBe(true)
    expect(isIntegrationHost({} as WebContents)).toBe(false)
  })

  it('names the declared entry to the preload and waits for it to report ready from the main frame', async () => {
    const opening = openHostView({ ...spec, preload: '/out/preload/integration-host.js' })
    await vi.waitFor(() => { expect(lastContents().ipcHandlers.has(INTEGRATION_HOST_READY_CHANNEL)).toBe(true) })
    const contents = lastContents()
    expect(contents.options.webPreferences).toMatchObject({ preload: '/out/preload/integration-host.js', additionalArguments: [`${INTEGRATION_HOST_ENTRY_ARGUMENT}${ENTRY}`, `${INTEGRATION_HOST_PROVIDES_ARGUMENT}{}`] })
    let settled = false
    void opening.then(() => { settled = true })
    await new Promise<void>((resolve) => { setImmediate(resolve) })
    expect(settled).toBe(false)
    contents.ipcHandlers.get(INTEGRATION_HOST_READY_CHANNEL)?.({ senderFrame: { id: 'subframe' } })
    await new Promise<void>((resolve) => { setImmediate(resolve) })
    expect(settled).toBe(false)
    contents.ipcHandlers.get(INTEGRATION_HOST_READY_CHANNEL)?.({ senderFrame: contents.frame })
    await opening
    expect(settled).toBe(true)
  })

  describe('the servers it holds', () => {
    const SERVERS = ['rpc.example:9545', 'index.example:443']
    async function launchedWith (extra: Record<string, unknown>): Promise<string[]> {
      electron.loadUrl.mockImplementation(async (url: string, contents: FakeContents) => {
        contents.url = url
        contents.ipcHandlers.get(INTEGRATION_HOST_READY_CHANNEL)?.({ senderFrame: contents.frame })
      })
      await openHostView({ ...spec, preload: '/p.js', ...extra })
      return lastContents().options.webPreferences['additionalArguments'] as string[]
    }
    const component = { glue: `${ORIGIN}/c.p2/c.js`, base: `${ORIGIN}/c.p2/`, egress: true, background: false, codes: {} }

    it('go to the preload of a page that reaches the network, as JSON beside the network argument', async () => {
      const launched = await launchedWith({ egress: true, servers: SERVERS })
      expect(launched).toContain(INTEGRATION_HOST_NET_ARGUMENT)
      expect(launched).toContain(`${INTEGRATION_HOST_NET_SERVERS_ARGUMENT}${JSON.stringify(SERVERS)}`)
    })

    it('are never named when the declaration lists none, when the host has no network, or for a component\'s document', async () => {
      expect((await launchedWith({ egress: true })).some((argument) => argument.startsWith(INTEGRATION_HOST_NET_SERVERS_ARGUMENT))).toBe(false)
      expect((await launchedWith({ servers: SERVERS })).some((argument) => argument.startsWith(INTEGRATION_HOST_NET_SERVERS_ARGUMENT))).toBe(false)
      expect((await launchedWith({ egress: true, servers: SERVERS, component })).some((argument) => argument.startsWith(INTEGRATION_HOST_NET_SERVERS_ARGUMENT))).toBe(false)
    })
  })

  describe('the package of the integration', () => {
    async function launchedWith (extra: Record<string, unknown>): Promise<string[]> {
      electron.loadUrl.mockImplementation(async (url: string, contents: FakeContents) => {
        contents.url = url
        contents.ipcHandlers.get(INTEGRATION_HOST_READY_CHANNEL)?.({ senderFrame: contents.frame })
      })
      await openHostView({ ...spec, preload: '/p.js', ...extra })
      return lastContents().options.webPreferences['additionalArguments'] as string[]
    }
    const component = { glue: `${ORIGIN}/c.p2/c.js`, base: `${ORIGIN}/c.p2/`, egress: true, background: false, codes: {} }

    it('goes to the preload of a page host by name, so a test build can hand it the value of that package and no other', async () => {
      expect(await launchedWith({ packageName: 'orivon.wallet' })).toContain(`${INTEGRATION_HOST_PACKAGE_ARGUMENT}orivon.wallet`)
    })

    it('is never named when the record holds none, or for a component\'s document', async () => {
      expect((await launchedWith({})).some((argument) => argument.startsWith(INTEGRATION_HOST_PACKAGE_ARGUMENT))).toBe(false)
      expect((await launchedWith({ packageName: 'orivon.wallet', component })).some((argument) => argument.startsWith(INTEGRATION_HOST_PACKAGE_ARGUMENT))).toBe(false)
    })
  })

  it('takes a ready message that came before the load finished', async () => {
    electron.loadUrl.mockImplementation(async (url: string, contents: FakeContents) => {
      contents.url = url
      contents.ipcHandlers.get(INTEGRATION_HOST_READY_CHANNEL)?.({ senderFrame: contents.frame })
    })
    await openHostView({ ...spec, preload: '/p.js' })
  })

  it('closes the view and says why when the preload never reports ready', async () => {
    vi.useFakeTimers()
    try {
      const opening = openHostView({ ...spec, preload: '/p.js' })
      const caught = opening.catch((error: unknown) => error)
      await vi.advanceTimersByTimeAsync(5_001)
      expect(String(await caught)).toContain('never reported ready')
      expect(lastContents().closed).toBe(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('refuses a document that is not the declared entry', async () => {
    electron.loadUrl.mockImplementation(async (_url: string, contents: FakeContents) => { contents.url = `${ORIGIN}/elsewhere.html` })
    await expect(openHostView(spec)).rejects.toThrow('not the declared entry')
    expect(lastContents().closed).toBe(1)
  })

  it('refuses a document that settled at another origin', async () => {
    electron.loadUrl.mockImplementation(async (_url: string, contents: FakeContents) => { contents.url = 'https://other.example/host.html' })
    await expect(openHostView(spec)).rejects.toThrow('did not settle')
  })
})

describe('the host as the process adapter sees it', () => {
  it('hands the document its end of the channel over the main frame, and reports the renderer going away', async () => {
    const host = await openHostView(spec)
    const opened = openedHostOf(host)
    expect(opened.pid).toBe(4242)
    opened.deliverPort('the port')
    expect(lastContents().frame.postMessage).toHaveBeenCalledWith(INTEGRATION_HOST_PORT_CHANNEL, null, ['the port'])
    const gone: number[] = []
    opened.onGone((code) => { gone.push(code) })
    lastContents().listeners.get('render-process-gone')?.forEach((listener) => { listener({}, { exitCode: 139 }) })
    opened.close()
    expect(gone).toEqual([139, 0])
  })

  it('reports at once a host that is already destroyed', async () => {
    const host = await openHostView(spec)
    host.close()
    const gone: number[] = []
    openedHostOf(host).onGone((code) => { gone.push(code) })
    expect(gone).toEqual([0])
  })
})

describe('what a site\'s busy check does with a host', () => {
  const idle = { sleepingTabUrls: () => [] as string[], runningWorkers: async () => ({}), storageDocumentOpen: () => false }
  const hostView = (): WebContents => {
    const contents = { isDestroyed: () => false, getURL: () => `${ORIGIN}/host.html` } as unknown as WebContents
    markIntegrationHost(contents)
    return contents
  }
  const page = { isDestroyed: () => false, getURL: () => `${ORIGIN}/` } as unknown as WebContents

  it('does not call a site open because an integration it offers runs in the background', async () => {
    const busy = createBusy<WebContents>({ ...idle, views: () => [hostView()], ignoredViews: [isIntegrationHost] })
    expect(await busy(ORIGIN)).toBeNull()
  })

  it('still calls it open for a page of the site beside the host', async () => {
    const busy = createBusy<WebContents>({ ...idle, views: () => [hostView(), page], ignoredViews: [isIntegrationHost] })
    expect(await busy(ORIGIN)).toBe('open')
  })

  it('would call it open if the host were not skipped, which is the reason it is', async () => {
    const busy = createBusy<WebContents>({ ...idle, views: () => [hostView()], ignoredViews: [] })
    expect(await busy(ORIGIN)).toBe('open')
  })
})
