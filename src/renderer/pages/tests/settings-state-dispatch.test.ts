// SettingsState.load()'s onEvent dispatch: every topic a store publishes
// (apps.changed, privacy.changed, usage.changed, updates.changed,
// profiles.changed, plus the pre-existing shortcuts/web3/settings ones)
// reaches its own sub-state and nowhere else, and the page is told to redraw.
import { describe, expect, it, vi } from 'vitest'
import { SettingsState } from '../settings/state.js'
import type { Web3sitesPart } from '../settings/web3sites/web3sites-part.js'
import type { OrivonInternal } from '../shared/bridge.js'

const REPLIES: Record<string, unknown> = {
  settings: { descriptions: [], values: {}, atStart: {} },
  about: { version: '1.0.0', electron: '1', chromium: '1', node: '1', platform: 'linux', userAgent: 'x', developerMode: false },
  shortcuts: { platform: 'linux', rows: [] },
  privacy: { history: { remembering: true, problem: null, count: 0 }, zoomSites: 0 },
  web3: { view: { state: 'off' }, enabled: false, forcedOff: false },
  profiles: { profiles: [{ id: 'default', name: 'Default', current: true }], isPrivate: false },
  apps: { apps: [], identity: 'not-started' },
  telemetry: { private: false, consent: 'undecided' }
}

async function loadedState (replies: Record<string, unknown> = REPLIES): Promise<{ state: SettingsState, fire: (topic: string, payload?: unknown) => void }> {
  let handler: ((topic: string, payload: unknown) => void) | undefined
  const bridge = {
    request: async (domain: string, _command: unknown) => replies[domain],
    onEvent: (listener: (topic: string, payload: unknown) => void) => { handler = listener; return () => {} }
  } as unknown as OrivonInternal
  const state = new SettingsState(bridge)
  await state.load()
  return { state, fire: (topic, payload) => { handler?.(topic, payload) } }
}

describe('SettingsState load', () => {
  // Main may ask the system's package manager before it can say what the updates are doing.
  it('is done while what the updates are doing is still being found out', async () => {
    const bridge = {
      request: async (domain: string) => domain === 'updates' ? await new Promise(() => {}) : REPLIES[domain],
      onEvent: () => () => {}
    } as unknown as OrivonInternal
    const state = new SettingsState(bridge)
    const first = await Promise.race([state.load().then(() => 'loaded'), new Promise((resolve) => setTimeout(resolve, 2000, 'still waiting'))])
    expect(first).toBe('loaded')
    expect(state.updates.auto()).toBeNull()
  })
})

describe('SettingsState dispatch', () => {
  it('routes apps.changed to the Web3sites part alone', async () => {
    vi.useFakeTimers()
    const { state, fire } = await loadedState()
    const otherLoad = vi.spyOn(state.privacy, 'load')
    const reload = vi.spyOn(state.part<Web3sitesPart>('web3sites'), 'fetch')

    fire('apps.changed')
    await vi.advanceTimersByTimeAsync(1000)

    expect(reload).toHaveBeenCalledOnce()
    expect(otherLoad).not.toHaveBeenCalled()
    vi.useRealTimers()
  })

  it('routes privacy.changed to PrivacyState and redraws', async () => {
    vi.useFakeTimers()
    const { state, fire } = await loadedState()
    let notified = 0
    state.onChange(() => { notified += 1 })

    fire('privacy.changed')
    await vi.advanceTimersByTimeAsync(1000)

    expect(notified).toBe(1)
    vi.useRealTimers()
  })

  it('routes usage.changed to UsageState and redraws', async () => {
    const { state, fire } = await loadedState()
    let notified = 0
    state.onChange(() => { notified += 1 })

    fire('usage.changed')
    await Promise.resolve()
    await Promise.resolve()

    expect(notified).toBe(1)
  })

  it('routes updates.changed to UpdatesState with its payload', async () => {
    const { state, fire } = await loadedState()
    let notified = 0
    state.onChange(() => { notified += 1 })
    const answer = { reached: true, current: '1.0.0', latest: 'v1.1.0', newer: true, url: 'x' }

    fire('updates.changed', answer)

    expect(state.updates.words()).toBe('v1.1.0 is available. You have 1.0.0.')
    expect(notified).toBe(1)
  })

  it('reloads the profiles list on profiles.changed', async () => {
    vi.useFakeTimers()
    let profileCalls = 0
    let handler: ((topic: string, payload: unknown) => void) | undefined
    const names = ['Default', 'Renamed']
    const bridge = {
      request: async (domain: string) => domain === 'profiles' ? { profiles: [{ id: 'default', name: names[profileCalls++], current: true }], isPrivate: false } : REPLIES[domain],
      onEvent: (listener: (topic: string, payload: unknown) => void) => { handler = listener; return () => {} }
    } as unknown as OrivonInternal
    const state = new SettingsState(bridge)
    await state.load()
    expect(state.profiles?.profiles[0]?.name).toBe('Default')

    handler?.('profiles.changed', undefined)
    await vi.advanceTimersByTimeAsync(1000)

    expect(state.profiles?.profiles[0]?.name).toBe('Renamed')
    vi.useRealTimers()
  })

  it('coalesces a burst of profiles.changed into one reload', async () => {
    vi.useFakeTimers()
    let profileCalls = 0
    let handler: ((topic: string, payload: unknown) => void) | undefined
    const bridge = {
      request: async (domain: string) => domain === 'profiles' ? { profiles: [], isPrivate: false, call: profileCalls++ } : REPLIES[domain],
      onEvent: (listener: (topic: string, payload: unknown) => void) => { handler = listener; return () => {} }
    } as unknown as OrivonInternal
    const state = new SettingsState(bridge)
    await state.load()
    const before = profileCalls

    handler?.('profiles.changed', undefined)
    handler?.('profiles.changed', undefined)
    handler?.('profiles.changed', undefined)
    await vi.advanceTimersByTimeAsync(1000)

    expect(profileCalls - before).toBe(1)
    vi.useRealTimers()
  })

  it('still handles settings.changed exactly as before', async () => {
    const { state, fire } = await loadedState()

    fire('settings.changed', { key: 'some.key', value: 42 })

    expect(state.value('some.key')).toBe(42)
  })

  it('reads the rows the profile holds when it loads, and again at integrations.changed alone', async () => {
    const lists = [{ rows: [{ id: 'a', key: 'k', type: 'tunnel', name: 'First', builtIn: false, state: 'on', order: 0, isDefault: false, health: { status: 'working' }, privateWindows: true }], groups: [], gaps: [] }]
    let at = 0
    const replies = { ...REPLIES, integrations: undefined } as Record<string, unknown>
    let handler: ((topic: string, payload: unknown) => void) | undefined
    let reads = 0
    const bridge = {
      request: async (domain: string) => {
        if (domain !== 'integrations') return replies[domain]
        reads += 1
        return { ...lists[0], rows: [{ ...lists[0]?.rows[0], name: at++ === 0 ? 'First' : 'Second' }] }
      },
      onEvent: (listener: (topic: string, payload: unknown) => void) => { handler = listener; return () => {} }
    } as unknown as OrivonInternal
    const state = new SettingsState(bridge)
    await state.load()
    await vi.waitFor(() => { expect(state.profile.words.names['tunnel']).toEqual(['First']) })
    handler?.('settings.changed', { key: 'x', value: 1 })
    expect(reads).toBe(1)
    handler?.('integrations.changed', undefined)
    await vi.waitFor(() => { expect(state.profile.words.names['tunnel']).toEqual(['Second']) })
    expect(reads).toBe(2)
  })
})
