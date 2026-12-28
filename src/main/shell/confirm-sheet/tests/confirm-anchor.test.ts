import { describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { ANCHOR_URL, askConfirmationAnchored, bindAskAnchored, createAskAnchored, openAnchorTab, type AnchorDeps } from '../confirm-anchor.js'
import type { Confirmation } from '../ask-confirmation.js'
import type { ConfirmAnswer } from '../confirm-spec.js'
import { SPEC } from './confirm-support.js'

const window = { window: { isDestroyed: () => false } } as never

function setup (overrides: Partial<AnchorDeps> = {}) {
  const opened: unknown[] = []
  const asked: Array<{ tabId: string, resolve: (answer: ConfirmAnswer) => void, failures: string[], kinds: Array<string | undefined>, notes: string[], finished: number, options: unknown, interrupt: (by: 'cancel' | 'gone') => void }> = []
  const deps: AnchorDeps = {
    windows: { lastFocused: () => window },
    isPrivate: () => false,
    open: async (target) => { opened.push(target); return 'anchor-tab' },
    ask: (_window, tabId, _spec, options) => {
      let resolveAnswer: (answer: ConfirmAnswer) => void = () => {}
      const answer = new Promise<ConfirmAnswer>((resolve) => { resolveAnswer = resolve })
      let interrupt: (by: 'cancel' | 'gone') => void = () => {}
      const interrupted = new Promise<'cancel' | 'gone'>((resolve) => { interrupt = resolve })
      const entry = { tabId, resolve: resolveAnswer, failures: [] as string[], kinds: [] as Array<string | undefined>, notes: [] as string[], finished: 0, options, interrupt: (by: 'cancel' | 'gone') => { interrupt(by) } }
      asked.push(entry)
      return { answer, ...(options?.cancellable === true ? { interrupted } : {}), failed: async (reason, kind) => { entry.failures.push(reason); entry.kinds.push(kind) }, note: (words) => { entry.notes.push(words) }, finish: () => { entry.finished++ } }
    },
    ...overrides
  }
  return { ask: createAskAnchored(deps), opened, asked }
}

const flush = async (): Promise<void> => { for (let turn = 0; turn < 5; turn++) await Promise.resolve() }

describe('a confirmation with no tab', () => {
  it('opens or focuses the anchor in the window last used and asks there', async () => {
    const { ask, opened, asked } = setup()
    const answer = ask(SPEC, { kind: 'internal' }).answer
    await flush()
    expect(opened).toEqual([window])
    expect(asked.map((entry) => entry.tabId)).toEqual(['anchor-tab'])
    asked[0]?.resolve('confirm')
    await expect(answer).resolves.toBe('confirm')
  })

  it('is cancelled when the anchor tab closes while the sheet waits', async () => {
    const { ask, asked } = setup()
    const answer = ask(SPEC, { kind: 'internal' }).answer
    await flush()
    asked[0]?.resolve('cancelled')
    await expect(answer).resolves.toBe('cancelled')
  })

  it('is cancelled, and opens nothing, when there is no window', async () => {
    const open = vi.fn(async () => 'anchor-tab')
    const { ask } = setup({ windows: { lastFocused: () => undefined }, open })
    await expect(ask(SPEC, { kind: 'internal' }).answer).resolves.toBe('cancelled')
    expect(open).not.toHaveBeenCalled()
  })

  it('is cancelled when the anchor cannot be opened', async () => {
    const { ask, asked } = setup({ open: async () => undefined })
    await expect(ask(SPEC, { kind: 'internal' }).answer).resolves.toBe('cancelled')
    expect(asked).toHaveLength(0)
  })

  it('answers unavailable in a private session, and opens and asks nothing anywhere', async () => {
    const open = vi.fn(async () => 'anchor-tab')
    const ask = vi.fn((): Confirmation => ({ answer: Promise.resolve('confirm'), failed: async () => {}, finish: () => {} }))
    const made = setup({ isPrivate: () => true, open, ask })
    await expect(made.ask(SPEC, { kind: 'internal' }).answer).resolves.toBe('unavailable')
    await expect(made.ask(SPEC, { kind: 'integration', principal: 'integration:abc' }).answer).resolves.toBe('unavailable')
    expect(open).not.toHaveBeenCalled()
    expect(ask).not.toHaveBeenCalled()
  })

  it('never signs: only a confirm answer is a yes, whatever else the asker returns', async () => {
    for (const answer of ['reject', 'cancelled'] as const) {
      const { ask } = setup({ ask: () => ({ answer: Promise.resolve(answer), failed: async () => {}, finish: () => {} }) })
      await expect(ask(SPEC, { kind: 'internal' }).answer).resolves.toBe(answer)
    }
  })

  it('lets one integration wait with one confirmation at a time, without opening a tab for the second', async () => {
    const open = vi.fn(async () => 'anchor-tab')
    const { ask, asked } = setup({ open })
    const first = ask(SPEC, { kind: 'integration', principal: 'integration:abc' }).answer
    await flush()
    await expect(ask(SPEC, { kind: 'integration', principal: 'integration:abc' }).answer).resolves.toBe('cancelled')
    expect(open).toHaveBeenCalledTimes(1)
    const other = ask(SPEC, { kind: 'integration', principal: 'integration:def' }).answer
    await flush()
    expect(open).toHaveBeenCalledTimes(2)
    asked[0]?.resolve('reject')
    await first
    const again = ask(SPEC, { kind: 'integration', principal: 'integration:abc' }).answer
    await flush()
    expect(open).toHaveBeenCalledTimes(3)
    asked[1]?.resolve('reject')
    asked[2]?.resolve('reject')
    await Promise.all([other, again])
  })

  it('does not limit the browser\'s own callers to one', async () => {
    const open = vi.fn(async () => 'anchor-tab')
    const { ask, asked } = setup({ open })
    const answers = [ask(SPEC, { kind: 'internal' }).answer, ask(SPEC, { kind: 'internal' }).answer]
    await flush()
    expect(asked).toHaveLength(2)
    asked.forEach((entry) => { entry.resolve('reject') })
    await Promise.all(answers)
  })

  it('frees the integration\'s place when the sheet cannot be asked', async () => {
    let fail = true
    const { ask } = setup({ open: async () => { if (fail) throw new Error('no tab'); return undefined } })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(ask(SPEC, { kind: 'integration', principal: 'integration:abc' }).answer).resolves.toBe('cancelled')
    fail = false
    const again = ask(SPEC, { kind: 'integration', principal: 'integration:abc' }).answer
    await expect(again).resolves.toBe('cancelled')
  })

  it('carries the kind of a failure to the sheet, as the sheet takes it', async () => {
    const { ask, asked } = setup()
    const caller = { kind: 'internal' } as const
    const only = ask(SPEC, caller)
    await flush()
    asked[0]?.resolve('confirm')
    await expect(only.answer).resolves.toBe('confirm')
    await only.failed('Nothing was sent.', 'browser')
    expect(asked[0]?.failures).toEqual(['Nothing was sent.'])
    expect(asked[0]?.kinds).toEqual(['browser'])
  })

  it('keeps the integration\'s place after Confirm until the confirmation ends, and carries a failure to the sheet', async () => {
    const open = vi.fn(async () => 'anchor-tab')
    const { ask, asked } = setup({ open })
    const caller = { kind: 'integration', principal: 'integration:abc' } as const
    const first = ask(SPEC, caller)
    await flush()
    asked[0]?.resolve('confirm')
    await expect(first.answer).resolves.toBe('confirm')
    await expect(ask(SPEC, caller).answer).resolves.toBe('cancelled')
    await first.failed('No device is connected')
    expect(asked[0]?.failures).toEqual(['No device is connected'])
    expect(asked[0]?.kinds).toEqual([undefined])
    const next = ask(SPEC, caller)
    await flush()
    expect(asked).toHaveLength(2)
    next.finish()
    await flush()
    expect(asked[1]?.finished).toBe(1)
    const last = ask(SPEC, caller)
    await flush()
    expect(asked).toHaveLength(3)
    last.finish()
  })

  it('finishes the sheet once it is asked when finish comes before the tab has opened', async () => {
    let release: (tab: string) => void = () => {}
    const { ask, asked } = setup({ open: async () => await new Promise<string>((resolve) => { release = resolve }) })
    const handle = ask(SPEC, { kind: 'internal' })
    handle.finish()
    release('anchor-tab')
    await flush()
    expect(asked[0]?.finished).toBe(1)
  })
})

describe('the bound ask', () => {
  it('answers cancelled until the shell binds the real one, and uses it after', async () => {
    bindAskAnchored(undefined)
    await expect(askConfirmationAnchored(SPEC, { kind: 'internal' }).answer).resolves.toBe('cancelled')
    bindAskAnchored(() => ({ answer: Promise.resolve('confirm'), failed: async () => {}, finish: () => {} }))
    await expect(askConfirmationAnchored(SPEC, { kind: 'internal' }).answer).resolves.toBe('confirm')
    bindAskAnchored(undefined)
  })

  it('passes the caller\'s options on to the bound ask', () => {
    const passed: unknown[] = []
    bindAskAnchored((_spec, _caller, options) => { passed.push(options); return { answer: Promise.resolve('confirm'), failed: async () => {}, finish: () => {} } })
    askConfirmationAnchored(SPEC, { kind: 'internal' }, { cancellable: true })
    expect(passed).toEqual([{ cancellable: true }])
    bindAskAnchored(undefined)
  })

  it('names the wallet\'s activity page as the anchor', () => {
    expect(ANCHOR_URL).toBe('orivon://wallet/activity')
  })
})

/** A window whose tabs act as the manager's do: the shell's own page is opened by `openInternal`, and `createTab` refuses an `orivon:` address by leaving the tab on about:blank. */
function tabsRig (tabs: Array<{ id: string, url: string }>, opens = true) {
  const contents = new Map<string, EventEmitter & { isLoading: () => boolean, getURL: () => string, loading: boolean, url: string }>()
  const calls: string[] = []
  let active = tabs[0]?.id ?? null
  const track = (id: string, url: string, loading: boolean): void => {
    const emitter = Object.assign(new EventEmitter(), { loading, url, isLoading () { return this.loading }, getURL () { return this.url } })
    contents.set(id, emitter)
  }
  for (const tab of tabs) track(tab.id, tab.url, false)
  const manager = {
    getState: () => ({ tabs: [...contents.entries()].map(([id, wc]) => ({ id, url: wc.url, displayUrl: wc.url })), activeTabId: active }),
    activateTab: (id: string) => { calls.push(`activate ${id}`); active = id },
    createTab: (url: string) => { calls.push(`createTab ${url}`); track('blank', 'about:blank', false); active = 'blank'; return 'blank' },
    openInternal: (page: string, path: string) => {
      calls.push(`openInternal ${page} ${path}`)
      if (!opens) return
      track('wallet-tab', 'about:blank', true)
      active = 'wallet-tab'
    },
    liveWebContents: (id: string) => contents.get(id)
  }
  const arrive = (id: string): void => { const wc = contents.get(id); if (wc === undefined) return; wc.url = ANCHOR_URL; wc.loading = false; wc.emit('did-stop-loading') }
  return { window: { tabs: manager } as never, calls, arrive }
}

describe('the tab the anchor is asked on', () => {
  it('is the wallet\'s activity tab that is open already, brought to the front', async () => {
    const rig = tabsRig([{ id: 'other', url: 'https://a.example/' }, { id: 'activity', url: ANCHOR_URL }])
    await expect(openAnchorTab(rig.window)).resolves.toBe('activity')
    expect(rig.calls).toEqual(['activate activity'])
  })

  it('is a wallet tab that is at another place, asked where it stands: loading the activity page would lose what the person typed and end what they were confirming', async () => {
    const rig = tabsRig([{ id: 'other', url: 'https://a.example/' }, { id: 'send', url: 'orivon://wallet/send' }])
    await expect(openAnchorTab(rig.window)).resolves.toBe('send')
    expect(rig.calls).toEqual(['activate send'])
  })

  it('is the activity tab before any other wallet tab', async () => {
    const rig = tabsRig([{ id: 'send', url: 'orivon://wallet/send' }, { id: 'activity', url: ANCHOR_URL }])
    await expect(openAnchorTab(rig.window)).resolves.toBe('activity')
  })

  it('is the shell\'s own page opened for the purpose, never an orivon address given to createTab, and is waited for until it has loaded', async () => {
    const rig = tabsRig([{ id: 'other', url: 'https://a.example/' }])
    let tab: string | undefined
    const opened = openAnchorTab(rig.window).then((id) => { tab = id })
    await flush()
    expect(rig.calls).toEqual(['openInternal wallet /activity'])
    expect(tab).toBeUndefined()
    rig.arrive('wallet-tab')
    await opened
    expect(tab).toBe('wallet-tab')
    expect(rig.calls.some((call) => call.startsWith('createTab'))).toBe(false)
  })

  it('is no tab when a window too full to open the page leaves another page in front', async () => {
    const rig = tabsRig([{ id: 'other', url: 'https://a.example/' }], false)
    await expect(openAnchorTab(rig.window)).resolves.toBeUndefined()
  })
})

describe('the line under a waiting anchored sheet', () => {
  it('goes to the confirmation asked on the anchor tab, once it is open', async () => {
    const { ask, asked } = setup()
    const confirmation = ask(SPEC, { kind: 'internal' })
    confirmation.note?.('Reading alice.eth again...')
    await flush()
    asked[0]?.resolve('confirm')
    await confirmation.answer
    expect(asked[0]?.notes).toEqual(['Reading alice.eth again...'])
  })

  it('is dropped for a confirmation that never opened', async () => {
    const { ask } = setup({ open: async () => undefined })
    const confirmation = ask(SPEC, { kind: 'internal' })
    expect(() => { confirmation.note?.('Reading alice.eth again...') }).not.toThrow()
    await flush()
  })
})

describe('Cancel on the sheet of a confirmation with no tab', () => {
  const settled = async (promise: Promise<unknown> | undefined): Promise<unknown> => await Promise.race([promise, new Promise((resolve) => { setTimeout(() => { resolve('still waiting') }, 20) })])

  it('asks the sheet to offer it when the caller asked, and tells the caller what interrupted its wait', async () => {
    const { ask, asked } = setup()
    const anchored = ask(SPEC, { kind: 'internal' }, { cancellable: true })
    await flush()
    expect(asked[0]?.options).toEqual({ cancellable: true })
    expect(await settled(anchored.interrupted)).toBe('still waiting')
    asked[0]?.interrupt('cancel')
    expect(await anchored.interrupted).toBe('cancel')
  })

  it('has nothing to interrupt on a sheet that was not asked to offer it, and on one that could not be opened', async () => {
    const { ask, asked } = setup()
    expect(ask(SPEC, { kind: 'internal' }).interrupted).toBeUndefined()
    await flush()
    expect(asked[0]?.options).toBeUndefined()

    const closed = setup({ open: async () => undefined })
    const never = closed.ask(SPEC, { kind: 'internal' }, { cancellable: true })
    await flush()
    expect(await settled(never.interrupted)).toBe('still waiting')
  })
})
