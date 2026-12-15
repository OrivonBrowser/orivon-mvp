import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { filterMatcher, parseFilters } from '../../../trust/score-filters.js'
import type { ScoreFilterLists } from '../../browsing/score-filter-lists.js'
import type { ShellServices } from '../../shell/shell-services.js'

const sessions = vi.hoisted(() => [{ name: 'default' }, { name: 'tunnel-profile' }])
const owners = vi.hoisted(() => new Map<object, { onBeforeRequest: ReturnType<typeof vi.fn>, active: number }>())
const startDelay = vi.hoisted(() => ({ value: undefined as number | undefined }))

vi.mock('electron', () => ({ session: { defaultSession: {} } }))
vi.mock('../website-sessions.js', () => ({ forEachWebsiteSession: (install: (target: object) => void) => { for (const target of sessions) install(target) } }))
vi.mock('../web-request-owner.js', () => ({
  webRequestOwnerFor: (target: object) => {
    let owner = owners.get(target)
    if (owner === undefined) {
      const made = { active: 0, onBeforeRequest: vi.fn() }
      made.onBeforeRequest.mockImplementation(() => {
        made.active += 1
        let removed = false
        return { remove: () => { if (!removed) { removed = true; made.active -= 1 } } }
      })
      owner = made
      owners.set(target, made)
    }
    return owner
  }
}))
vi.mock('../../verifier/test-seam.js', () => ({ scoreFilterStartDelayMs: () => startDelay.value }))

const { installScoreFilterGate, SCORE_FILTER_ORDER } = await import('../score-filter-gate.js')
const { scoreFilterBlocks } = await import('../../browsing/score-filter-enforcer.js')

const read = parseFilters({ standard: 'orivon-web3-score/1', subject: 'filters', updated: '2026-10-20', rules: [{ match: 'host-suffix', value: 'tracker.example', kind: 'tracker' }] })
const matcher = filterMatcher(read.kind === 'ok' ? [read.filters] : [])

type Handler = (details: Record<string, unknown>, current: object) => object

function rig (over: { integrations?: boolean, unreadable?: boolean } = {}) {
  let using = false
  const listeners = new Set<() => void>()
  const changed = vi.fn()
  const start = vi.fn()
  const lists = { inUse: () => using, matcher: () => { if (over.unreadable === true) throw new Error('lists unread'); return matcher }, onChange: (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }, changed, start } as unknown as ScoreFilterLists
  const subscribe = vi.fn()
  const settingsListeners: Array<(change: { key: string }) => void> = []
  const integrationListeners: Array<() => void> = []
  const services = {
    scoreFilters: lists,
    tabLifecycle: { subscribe },
    settings: { onChange: (l: (change: { key: string }) => void) => { settingsListeners.push(l); return () => {} } }
  } as unknown as ShellServices
  const ctx = over.integrations === false ? {} : { integrations: { onChange: (l: () => void) => { integrationListeners.push(l); return () => {} } } }
  installScoreFilterGate.install({} as never, services, ctx as never, {} as never)
  return {
    changed,
    start,
    subscribe,
    setUsing: (value: boolean) => { using = value; for (const l of [...listeners]) l() },
    settingChanged: (key: string) => { for (const l of settingsListeners) l({ key }) },
    integrationsChanged: () => { for (const l of integrationListeners) l() }
  }
}

const ownerOf = (name: string): { onBeforeRequest: ReturnType<typeof vi.fn>, active: number } => owners.get(sessions.find((target) => target.name === name)!)!
const handlerOf = (name: string): Handler => ownerOf(name).onBeforeRequest.mock.calls.at(-1)?.[3] as Handler

beforeEach(() => {
  owners.clear()
  startDelay.value = undefined
})
afterEach(() => { vi.useRealTimers() })

describe('the block list gate', () => {
  it('registers nothing on a session while no provider\'s list is in use, so a request costs nothing', () => {
    rig()
    expect(ownerOf('default').onBeforeRequest).not.toHaveBeenCalled()
    expect(ownerOf('tunnel-profile').onBeforeRequest).not.toHaveBeenCalled()
  })

  it('registers on the default session and the tunnel profile once a list is in use, after the extensions\' handlers, and takes the handler back when none is', () => {
    const { setUsing } = rig()
    setUsing(true)
    for (const name of ['default', 'tunnel-profile']) {
      expect(ownerOf(name).onBeforeRequest).toHaveBeenCalledTimes(1)
      const [order, filter, matches] = ownerOf(name).onBeforeRequest.mock.calls[0] as [number, { urls: string[] }, (url: string) => boolean]
      expect(order).toBe(SCORE_FILTER_ORDER)
      expect(order).toBeGreaterThan(1100)
      expect(filter.urls).toEqual(['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'])
      expect(matches('https://a.example/')).toBe(true)
      expect(matches('wss://a.example/')).toBe(true)
      expect(matches('orivon://settings/')).toBe(false)
      expect(ownerOf(name).active).toBe(1)
    }
    setUsing(true)
    expect(ownerOf('default').onBeforeRequest).toHaveBeenCalledTimes(1)
    setUsing(false)
    expect(ownerOf('default').active).toBe(0)
    expect(ownerOf('tunnel-profile').active).toBe(0)
  })

  it('cancels a tracker subresource a page asked for, in each session, and counts it for that page', () => {
    const { setUsing } = rig()
    setUsing(true)
    for (const name of ['default', 'tunnel-profile']) {
      const page = {}
      const answer = handlerOf(name)({ url: 'https://pixel.tracker.example/p.gif', resourceType: 'image', webContents: page }, { marker: name })
      expect(answer, name).toEqual({ marker: name, cancel: true })
      expect(scoreFilterBlocks.of(page)).toBe(1)
    }
  })

  it('leaves the page itself, a clean subresource, an extension\'s request and one no page made', () => {
    const { setUsing } = rig()
    setUsing(true)
    const page = {}
    const run = handlerOf('default')
    expect(run({ url: 'https://tracker.example/', resourceType: 'mainFrame', webContents: page }, { a: 1 })).toEqual({ a: 1 })
    expect(run({ url: 'https://static.example/lib.js', resourceType: 'script', webContents: page }, { a: 2 })).toEqual({ a: 2 })
    expect(run({ url: 'https://tracker.example/x', resourceType: 'xhr', webContents: page, initiatorOrigin: 'chrome-extension://abc' }, { a: 3 })).toEqual({ a: 3 })
    expect(run({ url: 'https://tracker.example/x', resourceType: 'other' }, { a: 4 })).toEqual({ a: 4 })
    expect(scoreFilterBlocks.of(page)).toBe(0)
  })

  it('starts a page\'s count again when it navigates to another document', () => {
    const { subscribe, setUsing } = rig()
    setUsing(true)
    const handlers: Record<string, () => void> = {}
    const contents = { on: (event: string, listener: () => void) => { handlers[event] = listener } }
    const { tabCreated, viewReplaced } = subscribe.mock.calls[0]![0] as { tabCreated: (c: unknown) => void, viewReplaced: (old: unknown, c: unknown) => void }
    tabCreated(contents)
    tabCreated(contents)
    viewReplaced({}, contents)
    handlerOf('default')({ url: 'https://tracker.example/x', resourceType: 'image', webContents: contents }, {})
    expect(scoreFilterBlocks.of(contents)).toBe(1)
    handlers['did-navigate']?.()
    expect(scoreFilterBlocks.of(contents)).toBe(0)
  })

  it('tells the lists when the providers that are on change and when the switch setting changes, and for no other setting', () => {
    const { changed, integrationsChanged, settingChanged } = rig()
    integrationsChanged()
    expect(changed).toHaveBeenCalledTimes(1)
    settingChanged('web3.scoreFilterOff')
    expect(changed).toHaveBeenCalledTimes(2)
    settingChanged('web3.scoreMix')
    expect(changed).toHaveBeenCalledTimes(2)
  })

  it('works before the registry exists, which only means no change to hear', () => {
    expect(() => rig({ integrations: false })).not.toThrow()
  })

  it('begins asking for lists after the start delay a build gives, and not at all when it gives none', () => {
    vi.useFakeTimers()
    startDelay.value = undefined
    const none = rig()
    vi.advanceTimersByTime(60_000)
    expect(none.start).not.toHaveBeenCalled()
    startDelay.value = 20_000
    const later = rig()
    vi.advanceTimersByTime(19_999)
    expect(later.start).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(later.start).toHaveBeenCalledTimes(1)
  })
})

describe('a request the block list gate cannot judge', () => {
  it('is cancelled and said, never passed as "no opinion"', () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { setUsing } = rig({ unreadable: true })
    setUsing(true)
    const page = {}
    expect(handlerOf('default')({ url: 'https://static.example/lib.js', resourceType: 'script', webContents: page }, { marker: 1 })).toEqual({ marker: 1, cancel: true })
    expect(said).toHaveBeenCalledTimes(1)
    said.mockRestore()
  })
})
