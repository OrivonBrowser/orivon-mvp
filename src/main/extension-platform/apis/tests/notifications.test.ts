import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { EXT, OTHER, fakeCore } from './small-fakes.js'

const made = vi.hoisted(() => [] as any[])
vi.mock('electron', () => ({
  app: { name: 'Orivon' },
  nativeImage: { createFromDataURL: (url: string) => ({ url, isEmpty: () => url.endsWith('bad') }) },
  Notification: class {
    static isSupported = vi.fn(() => true)
    handlers = new Map<string, (details?: unknown) => void>()
    show = vi.fn()
    // The system reports the close later, after whatever came next.
    close = vi.fn(() => { queueMicrotask(() => { this.handlers.get('close')?.({}) }) })
    on = (name: string, listener: (details?: unknown) => void) => { this.handlers.set(name, listener) }
    constructor (public options: any) { made.push(this) }
  }
}))

const { installNotifications, UPDATE_SHOW_MS } = await import('../notifications.js')

const root = mkdtempSync(join(tmpdir(), 'orivon-notification-'))
mkdirSync(join(root, 'icons'))
writeFileSync(join(root, 'icons', 'a b.png'), 'x')
writeFileSync(join(root, '..', `${EXT}-outside.png`), 'x')
afterAll(() => {
  rmSync(root, { recursive: true, force: true })
  rmSync(join(root, '..', `${EXT}-outside.png`), { force: true })
})

const mine = { id: EXT, path: root, manifest: {} }
const other = { id: OTHER, path: root, manifest: {} }
const OPTS = { type: 'basic', iconUrl: 'data:image/png;base64,AA==', title: 't', message: 'm' }
const settle = async (): Promise<void> => { await new Promise<void>((resolve) => { setTimeout(resolve, 0) }) }

function setup () {
  const fake = fakeCore()
  installNotifications(fake.core)
  const call = async (name: string, ...args: unknown[]): Promise<any> => await fake.call(`notifications.${name}`, mine, ...args)
  return { ...fake, as: fake.call, call }
}

beforeEach(() => { made.length = 0; vi.useRealTimers() })

const later = (ms: number = UPDATE_SHOW_MS): void => { vi.advanceTimersByTime(ms) }

describe('chrome.notifications: permission', () => {
  it('asks for it on every call', () => {
    const { handlers } = setup()
    expect([...handlers.keys()].sort()).toEqual(['clear', 'create', 'getAll', 'getPermissionLevel', 'update'].map((name) => `notifications.${name}`))
    for (const handler of handlers.values()) expect(handler.permission).toBe('notifications')
  })
})

describe('each session', () => {
  it('has a list of its own', async () => {
    const first = setup()
    const second = setup()
    await first.call('create', 'n1', OPTS)
    expect(await second.call('getAll')).toEqual({})
    expect(await second.call('clear', 'n1')).toBe(false)
  })
})

describe('chrome.notifications.create', () => {
  it('answers the id it is given, and a fresh one for each call without', async () => {
    const { call } = setup()
    expect(await call('create', 'n-1', OPTS)).toBe('n-1')
    const ids = [await call('create', OPTS), await call('create', OPTS), await call('create', '', OPTS), await call('create', undefined, OPTS)]
    expect(new Set(ids).size).toBe(4)
    expect(made.every((n) => n.close.mock.calls.length === 0 && n.show.mock.calls.length === 1)).toBe(true)
    expect(await call('getAll')).toEqual(Object.fromEntries(['n-1', ...ids].map((id) => [id, true])))
  })

  it('builds the system notification', async () => {
    const { call } = setup()
    await call('create', { ...OPTS, priority: 2, requireInteraction: true })
    await call('create', { ...OPTS, priority: -1 })
    await call('create', { ...OPTS, type: 'list', items: [{ title: 'a', message: 'b' }, { title: 'c', message: 'd' }] })
    expect(made[0].options).toMatchObject({ title: 't', body: 'm', subtitle: 'Orivon', silent: false, urgency: 'critical', timeoutType: 'never' })
    expect(made[1].options).toMatchObject({ urgency: 'low', timeoutType: 'default' })
    expect(made[2].options).toMatchObject({ body: 'a - b\nc - d', urgency: 'normal' })
  })

  it('is silent only when the extension asks', async () => {
    const { call } = setup()
    await call('create', OPTS)
    await call('create', { ...OPTS, silent: true })
    await call('create', { ...OPTS, silent: 'yes' })
    expect(made.map((n) => n.options.silent)).toEqual([false, true, false])
  })

  it.each([5, [], true])('refuses a first argument that is %s', async (first) => {
    await expect(setup().call('create', first, OPTS)).rejects.toThrow()
    expect(made).toHaveLength(0)
  })

  it.each(['type', 'iconUrl', 'title', 'message'])('refuses options without %s', async (name) => {
    await expect(setup().call('create', { ...OPTS, [name]: undefined })).rejects.toThrow(name)
    await expect(setup().call('create', 'x')).rejects.toThrow()
    expect(made).toHaveLength(0)
  })

  it('refuses a list without items', async () => {
    await expect(setup().call('create', { ...OPTS, type: 'list' })).rejects.toThrow('items')
    expect(made).toHaveLength(0)
  })
})

describe('a notification\'s iconUrl', () => {
  it.each([`chrome-extension://${EXT}/icons/a%20b.png`, 'icons/a b.png', '/icons/a b.png', '../../icons/a b.png'])('shows the extension\'s own file named %s', async (iconUrl) => {
    await setup().call('create', { ...OPTS, iconUrl })
    expect(made[0].options.icon).toBe(join(root, 'icons', 'a b.png'))
  })

  it('makes a data: address a picture, and shows one it cannot read without', async () => {
    const { call } = setup()
    await call('create', OPTS)
    await call('create', { ...OPTS, iconUrl: 'data:bad' })
    expect(made[0].options.icon.url).toBe(OPTS.iconUrl)
    expect(made[1].options.icon).toBeUndefined()
  })

  it.each(['https://example.com/i.png', 'http://example.com/i.png', 'blob:chrome-extension://aaaa/1'])('shows without an icon for %s', async (iconUrl) => {
    await setup().call('create', { ...OPTS, iconUrl })
    expect(made).toHaveLength(1)
    expect(made[0].options.icon).toBeUndefined()
  })

  it.each([
    `chrome-extension://${OTHER}/icons/a%20b.png`, `chrome-extension://${EXT}/missing.png`, 'missing.png', '', 'icons',
    `../${EXT}-outside.png`, `..\\${EXT}-outside.png`, `chrome-extension://${EXT}/%2E%2E/${EXT}-outside.png`, `chrome-extension://${EXT}/..%2F${EXT}-outside.png`
  ])('refuses %s and shows nothing', async (iconUrl) => {
    await expect(setup().call('create', { ...OPTS, iconUrl })).rejects.toThrow('Invalid iconUrl')
    expect(made).toHaveLength(0)
  })
})

describe('the list of notifications', () => {
  it('keeps each extension\'s ids apart', async () => {
    const { call, as } = setup()
    await call('create', 'n1', OPTS)
    await as('notifications.create', other, 'n1', OPTS)
    expect(made[0].close).not.toHaveBeenCalled()
    expect(await as('notifications.clear', other, 'n1')).toBe(true)
    expect(await call('getAll')).toEqual({ n1: true })
  })

  it('a replaced notification\'s late close neither forgets the new one nor tells the extension', async () => {
    const { call, send } = setup()
    await call('create', 'n1', OPTS)
    await call('create', 'n1', OPTS)
    await settle()
    made[0].handlers.get('click')()
    expect(made[0].close).toHaveBeenCalledTimes(1)
    expect(send).not.toHaveBeenCalled()
    expect(await call('getAll')).toEqual({ n1: true })
  })

  it('clear closes it, says so once and not by the person', async () => {
    const { call, send } = setup()
    await call('create', 'n1', OPTS)
    expect(await call('clear', 'n1')).toBe(true)
    await settle()
    expect(made[0].close).toHaveBeenCalledTimes(1)
    expect(send.mock.calls).toEqual([[EXT, 'notifications.onClosed', 'n1', false]])
    expect(await call('getAll')).toEqual({})
    expect(await call('clear', 'n1')).toBe(false)
    expect(await call('clear', 7)).toBe(false)
  })

  it('tells a click and a close of the system to the one extension', async () => {
    const { call, send } = setup()
    await call('create', 'n1', OPTS)
    made[0].handlers.get('click')()
    made[0].handlers.get('close')({ reason: 'userCanceled' })
    made[0].handlers.get('close')({})
    expect(send.mock.calls).toEqual([[EXT, 'notifications.onClicked', 'n1'], [EXT, 'notifications.onClosed', 'n1', true]])
    expect(await call('getAll')).toEqual({})
    await call('create', 'n2', OPTS)
    made[1].handlers.get('close')({ reason: 'timedOut' })
    expect(send).toHaveBeenLastCalledWith(EXT, 'notifications.onClosed', 'n2', false)
  })

  it('closes all of an unloaded extension\'s, and no other\'s, in silence', async () => {
    const { call, as, send, unload } = setup()
    await call('create', 'n1', OPTS)
    await as('notifications.create', other, 'n2', OPTS)
    unload(EXT)
    await settle()
    expect(made[0].close).toHaveBeenCalled()
    expect(made[1].close).not.toHaveBeenCalled()
    expect(send).not.toHaveBeenCalled()
    expect(await call('getAll')).toEqual({})
  })
})

describe('chrome.notifications.update', () => {
  it('answers false for an unknown id', async () => {
    expect(await setup().call('update', 'none', { title: 'x' })).toBe(false)
  })

  it('shows again what the person sees differently, and nothing else', async () => {
    vi.useFakeTimers()
    const { call, send } = setup()
    await call('create', 'n1', OPTS)
    later()
    expect(await call('update', 'n1', { progress: 50, silent: true })).toBe(true)
    expect(made).toHaveLength(1)
    expect(await call('update', 'n1', { message: 'new', priority: 2 })).toBe(true)
    expect(made[1].options).toMatchObject({ title: 't', body: 'new', urgency: 'critical', silent: true })
    await Promise.resolve()
    expect(send).not.toHaveBeenCalled()
    made[1].handlers.get('click')()
    expect(send).toHaveBeenCalledWith(EXT, 'notifications.onClicked', 'n1')
  })

  it('replaces a changing text silently, at most once in a while, the last one winning', async () => {
    vi.useFakeTimers()
    const { call, send } = setup()
    await call('create', 'n1', OPTS)
    for (const message of ['1%', '2%', '3%']) expect(await call('update', 'n1', { message, silent: false })).toBe(true)
    later(UPDATE_SHOW_MS - 1)
    expect(made).toHaveLength(1)
    later(1)
    expect(made.map((n) => [n.options.body, n.options.silent])).toEqual([['m', false], ['3%', true]])
    await call('update', 'n1', { message: '4%' })
    later(UPDATE_SHOW_MS - 1)
    expect(made).toHaveLength(2)
    later(1)
    expect(made[2].options.body).toBe('4%')
    made[2].handlers.get('click')()
    expect(send).toHaveBeenCalledWith(EXT, 'notifications.onClicked', 'n1')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('raises nothing when the text goes back to what is on screen', async () => {
    vi.useFakeTimers()
    const { call } = setup()
    await call('create', 'n1', OPTS)
    await call('update', 'n1', { message: 'x' })
    await call('update', 'n1', { message: 'm' })
    later()
    expect(made).toHaveLength(1)
  })

  it.each([
    ['cleared', async (s: ReturnType<typeof setup>) => { await s.call('clear', 'n1') }],
    ['closed by the system', async () => { made[0].handlers.get('close')({}) }],
    ['of an unloaded extension', async (s: ReturnType<typeof setup>) => { s.unload(EXT) }],
    ['created again', async (s: ReturnType<typeof setup>) => { await s.call('create', 'n1', OPTS) }]
  ])('drops the text that waits for a notification %s', async (_what, end) => {
    vi.useFakeTimers()
    const s = setup()
    await s.call('create', 'n1', OPTS)
    await s.call('update', 'n1', { message: 'held' })
    await end(s)
    expect(vi.getTimerCount()).toBe(0)
    later()
    expect(made.every((n) => n.options.body === 'm')).toBe(true)
  })

  it('keeps the notification it did not replace listening', async () => {
    const { call, send } = setup()
    await call('create', 'n1', OPTS)
    await call('update', 'n1', { progress: 1 })
    made[0].handlers.get('click')()
    expect(send).toHaveBeenCalledWith(EXT, 'notifications.onClicked', 'n1')
  })

  it('keeps the icon when the new one is refused', async () => {
    const { call } = setup()
    await call('create', 'n1', { ...OPTS, iconUrl: 'icons/a b.png' })
    expect(await call('update', 'n1', { iconUrl: 'missing.png' })).toBe(true)
    expect(await call('update', 'n1', 'junk')).toBe(true)
    expect(made).toHaveLength(1)
  })
})

describe('chrome.notifications.getPermissionLevel', () => {
  it('follows what the system supports', async () => {
    const { call } = setup()
    expect(await call('getPermissionLevel')).toBe('granted')
    const { Notification } = await import('electron')
    vi.mocked(Notification.isSupported).mockReturnValueOnce(false)
    expect(await call('getPermissionLevel')).toBe('denied')
  })
})
