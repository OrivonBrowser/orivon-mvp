import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CallHandler, HandlerOptions, PlatformCore } from '../../types.js'

const manifests: Record<string, object> = {}
vi.mock('electron', () => ({ session: { defaultSession: { extensions: { getExtension: (id: string) => ({ id, manifest: manifests[id] }) } } } }))

const { installCookies } = await import('../cookies.js')
const { resetExtensionPolicy, setExtensionPolicy } = await import('../../policy.js')
const { hostAccessFor } = await import('../../../extensions/extension-host-access.js')
const { eventListenerFilter } = await import('../../../extensions/extension-event-filter.js')

function manifest (permissions: string[], hosts?: string[], matches?: string[]): object {
  return {
    manifest_version: 3,
    name: 'x',
    version: '1.0.0',
    permissions,
    ...(hosts === undefined ? {} : { host_permissions: hosts }),
    ...(matches === undefined ? {} : { content_scripts: [{ matches, js: ['c.js'] }] })
  }
}

const cookie = (domain: string): any => ({ name: 'sid', value: 'v', domain, path: '/', secure: true })
const WIDE = manifest(['cookies'], ['https://a.example/*'])

beforeEach(() => {
  resetExtensionPolicy()
  setExtensionPolicy({ mayUseCookies: (m, url, id) => hostAccessFor(id, m, url) })
})

function setup (jar: any[] = [], own: object = WIDE) {
  const handlers = new Map<string, { run: CallHandler, options: HandlerOptions | undefined }>()
  const sent: unknown[][] = []
  let changed: (...args: unknown[]) => void = () => {}
  const store = {
    get: vi.fn(async (_filter: object) => jar),
    set: vi.fn(async (_details: object) => {}),
    remove: vi.fn(async (_url: string, _name: string) => {}),
    on: (_name: string, listener: typeof changed) => { changed = listener }
  }
  const router = {
    handle: (name: string, run: CallHandler, options?: HandlerOptions) => { handlers.set(name, { run, options }) },
    send: (...args: unknown[]) => { sent.push(args) }
  }
  const record = { tabs: () => [{ id: 4 }, { id: 8 }] }
  installCookies({ session: { cookies: store }, router, record } as unknown as PlatformCore)
  const call = async (name: string, details?: unknown): Promise<any> =>
    await handlers.get(`cookies.${name}`)?.run({ extension: { id: 'ext', manifest: own } } as never, details)
  return { handlers, sent, store, call, change: (...args: unknown[]) => { changed({}, ...args) } }
}

const untouched = (s: ReturnType<typeof setup>): void => {
  expect(s.store.get).not.toHaveBeenCalled()
  expect(s.store.set).not.toHaveBeenCalled()
  expect(s.store.remove).not.toHaveBeenCalled()
}

describe('the chrome.cookies handlers', () => {
  it('are five, each needing the cookies permission', () => {
    const { handlers } = setup()
    expect([...handlers].map(([name, each]) => [name, each.options])).toEqual(
      ['get', 'getAll', 'set', 'remove', 'getAllCookieStores'].map((name) => [`cookies.${name}`, { permission: 'cookies' }]))
  })

  it('refuses set outside the host permissions, content script matches giving none', async () => {
    for (const own of [WIDE, manifest(['cookies'], undefined, ['<all_urls>'])]) {
      const s = setup([], own)
      await expect(s.call('set', { url: 'https://b.example/', name: 'sid' })).rejects.toThrow(/host access/)
      untouched(s)
    }
  })

  it('refuses every address while nothing answers for host access', async () => {
    resetExtensionPolicy()
    const s = setup([cookie('a.example')])
    await expect(s.call('get', { url: 'https://a.example/', name: 'sid' })).rejects.toThrow(/host access/)
    untouched(s)
    expect(await s.call('getAll', {})).toEqual([])
  })

  it.each(['get', 'set', 'remove', 'getAll'])('%s refuses a field that is not a string, the store untouched', async (method) => {
    for (const field of ['url', 'name', 'value', 'domain', 'path']) {
      const s = setup([cookie('a.example')])
      await expect(s.call(method, { url: 'https://a.example/', name: 'sid', [field]: ['a.example'] })).rejects.toThrow(/string/)
      untouched(s)
    }
  })

  it('refuses details that are no object, and an address that is absent or unreadable', async () => {
    const s = setup()
    for (const details of [undefined, null, 'x', []]) await expect(s.call('getAll', details)).rejects.toThrow(/string/)
    await expect(s.call('get', {})).rejects.toThrow(/string/)
    await expect(s.call('get', { url: 'nonsense' })).rejects.toThrow(/host access/)
    untouched(s)
  })

  it('hands the session the address it checked', async () => {
    const s = setup([cookie('a.example')])
    const found = await s.call('get', { url: 'HTTPS://A.example', name: 'sid', storeId: 'z' })
    expect(s.store.get).toHaveBeenCalledWith({ url: 'https://a.example/', name: 'sid' })
    expect(found).toEqual({ ...cookie('a.example'), hostOnly: false, httpOnly: false, session: false, storeId: '0' })
  })

  it('answers null when there is no such cookie', async () => {
    expect(await setup().call('get', { url: 'https://a.example/', name: 'sid' })).toBeNull()
  })

  it('writes and reads back, and removes, for a host the extension was given', async () => {
    const s = setup([cookie('a.example')])
    const details = { url: 'https://a.example/x', name: 'sid', value: 'v', domain: 'a.example' }
    expect((await s.call('set', { ...details, partitionKey: {} })).domain).toBe('a.example')
    expect(s.store.set).toHaveBeenCalledTimes(1)
    expect(s.store.set).toHaveBeenCalledWith(details)
    expect(s.store.get).toHaveBeenCalledWith(details)
    expect(await s.call('remove', { url: 'https://a.example/x', name: 'sid' })).toEqual({ url: 'https://a.example/x', name: 'sid', storeId: '0' })
    expect(s.store.remove).toHaveBeenCalledWith('https://a.example/x', 'sid')
  })

  it('answers null when the session refuses to remove', async () => {
    const s = setup()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    s.store.remove.mockRejectedValue(new Error('no'))
    expect(await s.call('remove', { url: 'https://a.example/', name: 'sid' })).toBeNull()
  })

  it('passes getAll only its filter, and answers only cookies of reachable domains', async () => {
    const s = setup([cookie('a.example'), cookie('.a.example'), cookie('b.example'), cookie('')])
    const found = await s.call('getAll', { name: 'sid', secure: true, value: 'v', storeId: '1' })
    expect(s.store.get).toHaveBeenCalledWith({ name: 'sid', secure: true })
    expect(found.map((c: { domain: string }) => c.domain)).toEqual(['a.example', '.a.example'])
  })

  it('names one store with the tracked tabs', async () => {
    expect(await setup().call('getAllCookieStores')).toEqual([{ id: '0', tabIds: [4, 8] }])
  })
})

describe('cookies.onChanged', () => {
  it('is sent to all listeners with Chrome\'s cause', () => {
    const s = setup()
    s.change(cookie('a.example'), 'expired-overwrite', true)
    s.change(cookie('a.example'), 'inserted-no-change-overwrite', false)
    expect(s.sent.map((args) => [args[0], args[1], (args[2] as { cause: string }).cause])).toEqual(
      [[undefined, 'cookies.onChanged', 'expired_overwrite'], [undefined, 'cookies.onChanged', 'explicit']])
  })

  it('carries what the listener gate judges: permission and host access of each', () => {
    Object.assign(manifests, { wide: WIDE, narrow: manifest(['cookies'], ['https://b.example/*']), none: manifest([], ['https://a.example/*']) })
    const s = setup()
    s.change(cookie('.a.example'), 'explicit', false)
    const args = s.sent[0]?.slice(2) ?? []
    expect(Object.keys(manifests).filter((id) => eventListenerFilter(id, 'cookies.onChanged', args) !== undefined)).toEqual(['wide'])
  })

  it('never throws out of the store\'s listener', () => {
    const s = setup()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(() => { s.change(undefined, 'explicit', false) }).not.toThrow()
  })
})
