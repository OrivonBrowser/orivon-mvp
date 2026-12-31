import { describe, expect, it, vi } from 'vitest'
import { clearWords } from '../settings/clear-data.js'
import { PrivacyState } from '../settings/privacy-state.js'
import { UsageState } from '../settings/usage-state.js'
import { UpdatesState } from '../settings/updates-state.js'
import type { OrivonInternal } from '../shared/bridge.js'

/** The answers of requests nobody awaits have been taken in. */
const settled = async (): Promise<void> => { await new Promise((resolve) => setTimeout(resolve)) }

function state (reply: unknown): { updates: UpdatesState, changes: number[] } {
  const changes: number[] = []
  const bridge = { request: async () => reply } as unknown as OrivonInternal
  return { updates: new UpdatesState(bridge, () => { changes.push(changes.length) }), changes }
}

describe('what "Check now" says', () => {
  it('is silent before anything is asked', () => {
    expect(state(undefined).updates.words()).toBe('')
  })

  it('says a newer release is there, and which', async () => {
    const { updates, changes } = state({ ok: true, answer: { reached: true, current: '1.0.0', latest: 'v1.1.0', newer: true, url: 'x' } })
    await updates.check()
    expect(updates.words()).toBe('v1.1.0 is available. You have 1.0.0.')
    expect(changes).toHaveLength(2)
  })

  it('says the person is up to date', async () => {
    const { updates } = state({ ok: true, answer: { reached: true, current: '1.1.0', latest: 'v1.1.0', newer: false, url: 'x' } })
    await updates.check()
    expect(updates.words()).toBe('You have the latest release (1.1.0).')
  })

  it('says when it could not reach the list, and when a private window is asked', async () => {
    const offline = state({ ok: true, answer: { reached: false, current: '1.0.0', latest: null, newer: false, url: null } })
    await offline.updates.check()
    expect(offline.updates.words()).toContain('Could not reach')
    const refused = state({ ok: false, reason: 'private' })
    await refused.updates.check()
    expect(refused.updates.words()).toContain('private window')
    const nothing = state(undefined)
    await nothing.updates.check()
    expect(nothing.updates.words()).toContain('private window')
  })

  it('says the Store delivers updates when a Store install is asked', async () => {
    const store = state({ ok: false, reason: 'store' })
    await store.updates.check()
    expect(store.updates.words()).toContain('Microsoft Store')
  })

  it('offers a report only after a look that failed, and asks main for it without naming one', async () => {
    const offline = state({ ok: true, answer: { reached: false, current: '1.0.0', latest: null, newer: false, url: null, failed: true } })
    expect(offline.updates.failed()).toBe(false)
    await offline.updates.check()
    expect(offline.updates.failed()).toBe(true)
    const empty = state({ ok: true, answer: { reached: false, current: '1.0.0', latest: null, newer: false, url: null } })
    await empty.updates.check()
    expect(empty.updates.failed()).toBe(false)
    const found = state({ ok: true, answer: { reached: true, current: '1.0.0', latest: 'v1.1.0', newer: true, url: 'x' } })
    await found.updates.check()
    expect(found.updates.failed()).toBe(false)
    const refused = state({ ok: false, reason: 'private' })
    await refused.updates.check()
    expect(refused.updates.failed()).toBe(false)
    const request = vi.fn(async () => ({ ok: true }))
    await new UpdatesState({ request } as unknown as OrivonInternal, () => {}).report()
    expect(request).toHaveBeenCalledWith('updates', { type: 'report' })
  })

  it('names the newer release without its v, and only when there is one', async () => {
    const newer = state({ ok: true, answer: { reached: true, current: '1.0.0', latest: 'v1.1.0', newer: true, url: 'x' } })
    expect(newer.updates.available()).toBeNull()
    await newer.updates.check()
    expect(newer.updates.available()).toBe('1.1.0')
    const current = state({ ok: true, answer: { reached: true, current: '1.1.0', latest: 'v1.1.0', newer: false, url: 'x' } })
    await current.updates.check()
    expect(current.updates.available()).toBeNull()
    const offline = state({ ok: true, answer: { reached: false, current: '1.0.0', latest: null, newer: false, url: null } })
    await offline.updates.check()
    expect(offline.updates.available()).toBeNull()
  })

  it('asks main to open the release page, naming no address of its own', async () => {
    const request = vi.fn(async () => ({ ok: true }))
    const updates = new UpdatesState({ request } as unknown as OrivonInternal, () => {})
    await updates.openRelease()
    expect(request).toHaveBeenCalledWith('updates', { type: 'openRelease' })
  })

  it('takes another window\'s own check as an `updates.changed` push, without asking again', () => {
    const { updates, changes } = state(undefined)
    const answer = { reached: true, current: '1.0.0', latest: 'v1.1.0', newer: true, url: 'x' }

    expect(updates.handle('updates.changed', answer)).toBe(true)

    expect(updates.words()).toBe('v1.1.0 is available. You have 1.0.0.')
    expect(changes).toHaveLength(1)
  })

  it('shows a release main found in the background when the page loads, without a Check', async () => {
    const request = vi.fn(async () => ({ ok: true, answer: { reached: true, current: '1.0.0', latest: 'v1.1.0', newer: true, url: 'x' } }))
    const updates = new UpdatesState({ request } as unknown as OrivonInternal, () => {})
    updates.load()
    await settled()
    expect(request).toHaveBeenCalledWith('updates', { type: 'state' })
    expect(updates.available()).toBe('1.1.0')
    expect(updates.words()).toBe('v1.1.0 is available. You have 1.0.0.')
  })

  it('stays silent on load when nothing is on offer, in a private window, or when main does not answer', async () => {
    for (const reply of [{ ok: true, answer: null }, { ok: false, reason: 'private' }, undefined]) {
      const { updates, changes } = state(reply)
      updates.load()
      await settled()
      expect(updates.words()).toBe('')
      expect(updates.available()).toBeNull()
      expect(changes).toHaveLength(0)
    }
  })

  it('draws again for what the automatic update is doing, and not for one that is idle', async () => {
    for (const [auto, redraws] of [[{ state: 'idle', words: '' }, 0], [{ state: 'ready', words: 'ready' }, 1], [{ state: 'idle', words: '', unavailable: 'why' }, 1]] as const) {
      const { updates, changes } = state({ ok: true, answer: null, auto })
      updates.load()
      await settled()
      expect(updates.auto()).toEqual(auto)
      expect(changes).toHaveLength(redraws)
    }
  })

  it('keeps a push that came before the answer it asked for', async () => {
    const { updates } = state({ ok: true, answer: null, auto: { state: 'idle', words: '' } })
    updates.load()
    updates.handle('updates.auto', { state: 'ready', words: 'ready' })
    await settled()
    expect(updates.auto()?.state).toBe('ready')
  })

  it('drops the release when main says it is no longer on offer', async () => {
    const { updates } = state({ ok: true, answer: { reached: true, current: '1.0.0', latest: 'v1.1.0', newer: true, url: 'x' } })
    updates.load()
    await settled()
    expect(updates.handle('updates.changed', null)).toBe(true)
    expect(updates.available()).toBeNull()
    expect(updates.words()).toBe('')
  })

  it('ignores any other topic', () => {
    const { updates } = state(undefined)
    expect(updates.handle('settings.changed', {})).toBe(false)
    expect(updates.words()).toBe('')
  })
})

describe('PrivacyState.handle', () => {
  it('reloads status and tells the page on privacy.changed', async () => {
    vi.useFakeTimers()
    let changes = 0
    const bridge = { request: async () => ({ history: { remembering: true, problem: null, count: 3 }, zoomSites: 1 }) } as unknown as OrivonInternal
    const privacy = new PrivacyState(bridge, () => { changes += 1 })

    expect(privacy.handle('privacy.changed')).toBe(true)
    await vi.advanceTimersByTimeAsync(1000)

    expect(privacy.status).toEqual({ history: { remembering: true, problem: null, count: 3 }, zoomSites: 1 })
    expect(changes).toBe(1)
    vi.useRealTimers()
  })

  it('coalesces a burst of privacy.changed into one reload', async () => {
    vi.useFakeTimers()
    let calls = 0
    const bridge = { request: async () => { calls += 1; return { history: { remembering: true, problem: null, count: 0 }, zoomSites: 0 } } } as unknown as OrivonInternal
    const privacy = new PrivacyState(bridge, () => {})

    privacy.handle('privacy.changed')
    privacy.handle('privacy.changed')
    privacy.handle('privacy.changed')
    await vi.advanceTimersByTimeAsync(1000)

    expect(calls).toBe(1)
    vi.useRealTimers()
  })

  it('ignores any other topic', () => {
    const bridge = { request: async () => { throw new Error('must not be called') } } as unknown as OrivonInternal
    expect(new PrivacyState(bridge, () => {}).handle('settings.changed')).toBe(false)
  })
})

describe('PrivacyState.clear', () => {
  const STATUS = { history: { remembering: true, problem: null, count: 0 }, zoomSites: 0 }

  it('records ok, then refreshes status', async () => {
    let changes = 0
    const bridge = {
      request: async (domain: string, command: { type: string }) =>
        domain === 'privacy' && command.type === 'clear' ? { ok: true, failed: [] } : STATUS
    } as unknown as OrivonInternal
    const privacy = new PrivacyState(bridge, () => { changes += 1 })

    await privacy.clear({ history: 'all', siteData: false, cache: false, zoomLevels: false, appData: false, siteSettings: false })

    expect(privacy.lastClear).toEqual({ kind: 'ok' })
    expect(privacy.status).toEqual(STATUS)
    expect(changes).toBe(1)
  })

  it('records which kinds failed', async () => {
    const bridge = {
      request: async (domain: string, command: { type: string }) =>
        domain === 'privacy' && command.type === 'clear' ? { ok: false, failed: ['cache'] } : STATUS
    } as unknown as OrivonInternal
    const privacy = new PrivacyState(bridge, () => {})

    await privacy.clear({ history: 'none', siteData: false, cache: true, zoomLevels: false, appData: false, siteSettings: false })

    expect(privacy.lastClear).toEqual({ kind: 'failed', names: ['cache'] })
  })

  it('records what was written down to be cleared later as owed, and apart from what failed', async () => {
    const owedOnly = { request: async (domain: string, command: { type: string }) => domain === 'privacy' && command.type === 'clear' ? { ok: false, failed: [], owed: ['walletConnections'] } : STATUS } as unknown as OrivonInternal
    const both = { request: async (domain: string, command: { type: string }) => domain === 'privacy' && command.type === 'clear' ? { ok: false, failed: ['cache'], owed: ['walletConnections'] } : STATUS } as unknown as OrivonInternal
    const request = { history: 'none', siteData: false, cache: true, zoomLevels: false, appData: false, siteSettings: true } as const

    const first = new PrivacyState(owedOnly, () => {})
    await first.clear(request)
    const second = new PrivacyState(both, () => {})
    await second.clear(request)

    expect(first.lastClear).toEqual({ kind: 'owed', names: ['walletConnections'] })
    expect(second.lastClear).toEqual({ kind: 'failed', names: ['cache'], owed: ['walletConnections'] })
  })

  it('records a refusal when main sends back nothing', async () => {
    const bridge = { request: async () => undefined } as unknown as OrivonInternal
    const privacy = new PrivacyState(bridge, () => {})

    await privacy.clear({ history: 'none', siteData: false, cache: false, zoomLevels: false, appData: false, siteSettings: false })

    expect(privacy.lastClear).toEqual({ kind: 'refused' })
  })

  it('nothingChosen redraws without a request', () => {
    const bridge = { request: async () => { throw new Error('must not be called') } } as unknown as OrivonInternal
    let changes = 0
    const privacy = new PrivacyState(bridge, () => { changes += 1 })

    privacy.nothingChosen()

    expect(privacy.lastClear).toEqual({ kind: 'nothing-chosen' })
    expect(changes).toBe(1)
  })
})

describe('UsageState.handle', () => {
  it('reloads on usage.changed', async () => {
    let changes = 0
    const bridge = { request: async () => ({ private: false, consent: 'accepted', sent: [{ payload: {}, sentAtMs: 1 }] }) } as unknown as OrivonInternal
    const usage = new UsageState(bridge, () => { changes += 1 })

    expect(usage.handle('usage.changed')).toBe(true)
    await Promise.resolve()
    await Promise.resolve()

    expect(usage.status?.sent).toEqual([{ payload: {}, sentAtMs: 1 }])
    expect(changes).toBe(1)
  })

  it('ignores any other topic', () => {
    const bridge = { request: async () => { throw new Error('must not be called') } } as unknown as OrivonInternal
    expect(new UsageState(bridge, () => {}).handle('settings.changed')).toBe(false)
  })
})

describe('UsageState actions', () => {
  function usageWith (replies: Record<string, unknown>): { usage: UsageState, requests: unknown[], changes: () => number } {
    const requests: unknown[] = []
    let changes = 0
    const bridge = { request: async (_domain: string, command: { type: string }) => { requests.push(command); return replies[command.type] } } as unknown as OrivonInternal
    return { usage: new UsageState(bridge, () => { changes += 1 }), requests, changes: () => changes }
  }

  it('turns telemetry on or off with one request and then reads the status again', async () => {
    const { usage, requests } = usageWith({ set: { ok: true }, status: { private: false, consent: 'accepted' } })
    await usage.setOn(true)
    expect(requests).toEqual([{ type: 'set', on: true }, { type: 'status' }])
    expect(usage.status?.consent).toBe('accepted')
  })

  it('says done when the server confirmed the deletion, failed when it did not, and working meanwhile', async () => {
    const done = usageWith({ erase: { ok: true }, status: { private: false, consent: 'declined' } })
    const pending = done.usage.deleteMyData()
    expect(done.usage.erase).toBe('working')
    await pending
    expect(done.usage.erase).toBe('done')

    const failed = usageWith({ erase: { ok: false }, status: { private: false, consent: 'declined' } })
    await failed.usage.deleteMyData()
    expect(failed.usage.erase).toBe('failed')
  })

  it('says there was nothing to delete when main says nothing was ever sent', async () => {
    const { usage } = usageWith({ erase: { ok: false, nothing: true }, status: { private: false, consent: 'undecided', everAccepted: false } })
    await usage.deleteMyData()
    expect(usage.erase).toBe('nothing')
  })

  it('forgets an old deletion result when the person turns it on again, and redraws when the notice is opened', async () => {
    const { usage, changes } = usageWith({ erase: { ok: true }, set: { ok: true }, status: { private: false, consent: 'accepted' } })
    await usage.deleteMyData()
    await usage.setOn(true)
    expect(usage.erase).toBeNull()
    const before = changes()
    usage.toggleNotice()
    expect(usage.noticeOpen).toBe(true)
    expect(changes()).toBe(before + 1)
  })
})

describe('what Clear data says', () => {
  it('says nothing before anything was asked, and names what could not be cleared', () => {
    expect(clearWords(null)).toBe('')
    expect(clearWords({ kind: 'failed', names: ['cache'] })).toBe('Could not clear cached files.')
    expect(clearWords({ kind: 'ok' })).toBe('Cleared.')
  })

  it('says what was written down to be cleared later as written down, not as failed', () => {
    const words = clearWords({ kind: 'owed', names: ['walletConnections'] })
    expect(words).toMatch(/^Cleared\. /)
    expect(words).toContain('Written down to be cleared at the first start that can read')
    expect(words).toContain('which sites are connected to your wallet')
    expect(words).not.toContain('Could not')
  })

  it('says the Account (specific) grants that were written down to be cleared, in words about what the integrations sites run for themselves may use', () => {
    const words = clearWords({ kind: 'owed', names: ['accountSpecificGrants'] })
    expect(words).toContain('Written down to be cleared at the first start that can read')
    expect(words).toContain('what the integrations sites run for themselves may use of your account')
    expect(words).not.toContain('accountSpecificGrants')
  })

  it('says, for a clear that left a forget unfinished, what was cleared first, then why a choice may still be refused and the two files to move', () => {
    const loads = clearWords({ kind: 'failed', names: ['loadChoicesStuck'] })
    expect(loads.startsWith('Cleared where each site loads from, but ')).toBe(true)
    expect(loads).toContain('so a choice for a site may still be refused')
    expect(loads).toContain('Restart Orivon')
    expect(loads).toContain('move load-choices.json and load-choices-owed.json')
    expect(loads).not.toContain('Could not clear')
    const fly = clearWords({ kind: 'failed', names: ['onTheFlyStuck'] })
    expect(fly.startsWith('Cleared the integrations sites run for themselves, but ')).toBe(true)
    expect(fly).toContain('so a choice for a site may still be refused')
    expect(fly).toContain('move on-the-fly.json and on-the-fly-owed.json')
    expect(fly).not.toContain('Could not clear')
  })

  it('tells a failure beside a stuck store in two sentences, the failure first, and the written-down forgets last', () => {
    const words = clearWords({ kind: 'failed', names: ['cache', 'onTheFlyStuck'], owed: ['walletConnections'] })
    expect(words.startsWith('Could not clear cached files. Cleared the integrations sites run for themselves, but ')).toBe(true)
    expect(words.endsWith('Written down to be cleared at the first start that can read the file that holds them: which sites are connected to your wallet (the addresses they were given are already forgotten).')).toBe(true)
  })

  it('says what failed, then what was written down', () => {
    const words = clearWords({ kind: 'failed', names: ['cache'], owed: ['loadChoices', 'walletConnections'] })
    expect(words.startsWith('Could not clear cached files.')).toBe(true)
    expect(words).toContain('Written down to be cleared')
    expect(words).toContain('where each site loads from')
  })
})
