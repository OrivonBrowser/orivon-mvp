import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import type { PayGrant, PayHost } from '../../../broker/transport/pay-host.js'
import type { PaymentRequest } from '../../../contracts/index.js'
import type { SubsystemContext } from '../../registry.js'
import { createContentRules } from '../../site-settings/content-rules.js'
import { createPopupBlocker } from '../../site-settings/popup-blocker.js'
import { PopupBlocks } from '../../site-settings/popup-blocks.js'
import { sitePopups } from '../../site-settings/site-popups.js'
import { SiteSettingsStore } from '../../site-settings/site-settings-store.js'
import { TabInteraction } from '../../site-settings/tab-interaction.js'
import { installPay } from '../install-pay.js'
import { PAYEES } from './payees.js'
import type { PaymentSheet } from '../pay-sheet.js'

const SITE = 'https://shop.example'
const TICK = async (): Promise<void> => { await new Promise((resolve) => setImmediate(resolve)) }
/** A sheet that is closed at once, and records whether it was told the page was unprotected. */
const closingSheet = (): PaymentSheet & { readonly show: ReturnType<typeof vi.fn> } => ({ show: vi.fn(async () => ({ kind: 'closed' as const })) })
const TO = '0x52908400098527886E0F7030069857D2E4169EE7'
const REQUEST: PaymentRequest = { amount: { value: '25.00', unit: 'USD' }, accepts: [{ code: 'ETH_0_1', asset: 'USDC', to: TO }] }

class FakeTab extends EventEmitter {
  readonly id = 41
  private gone = false
  isDestroyed (): boolean { return this.gone }
  /** The tab's contents go: they say so while they are being destroyed, and are destroyed once they have. */
  destroy (): void { this.emit('destroyed'); this.gone = true }
  input (type = 'mouseDown'): void { this.emit('input-event', {}, { type }) }
}

// The real pop-up blocker over a fake tab, wired through `installPay`: the input the browser saw is what the gate reads.
function rig (over: { integrations?: unknown, sheet?: PaymentSheet, grant?: () => Promise<PayGrant> } = {}) {
  const tab = new FakeTab()
  /** The origins the window's trust says an unprotected mount served. */
  const unprotectedOrigins = new Set<string>()
  /** The tab ids the window was asked about. */
  const asked: Array<number | undefined> = []
  const rules = createContentRules({ store: new SiteSettingsStore(null), defaultFor: () => 'block', isApp: () => false })
  const blocker = createPopupBlocker({ rules, interaction: new TabInteraction<FakeTab>(), blocks: new PopupBlocks<FakeTab>() })
  sitePopups.bind(blocker as never)
  sitePopups.watch(tab as never)
  const ctx = { privateSession: false, ...(over.integrations === undefined ? {} : { integrations: over.integrations }) } as unknown as SubsystemContext
  const shell = { windows: { findTab: (sender: unknown) => sender === tab ? { window: { servedUnprotected: async (origin: string, id?: number) => { asked.push(id); return unprotectedOrigins.has(origin) } } } : null } }
  const sheet = (over.sheet ?? closingSheet()) as ReturnType<typeof closingSheet>
  const requests = installPay(ctx, shell as never, vi.fn(async () => {}), sheet, () => PAYEES) as PayHost
  const grant = vi.fn(over.grant ?? (async () => ({ signal: new AbortController().signal, release: vi.fn() })))
  const begin = async () => await requests.begin({ origin: SITE, request: REQUEST, sender: tab, stillOn: () => true, grant, abandoned: new AbortController().signal })
  return { tab, begin, grant, unprotectedOrigins, asked, sheet }
}

describe('installPay: the input the browser saw', () => {
  it('denies a begin with no click, and spends the click it began on', async () => {
    const { tab, begin, grant } = rig()
    await expect(begin()).rejects.toMatchObject({ code: 'denied' })
    expect(grant).not.toHaveBeenCalled()
    tab.input()
    await expect(begin()).resolves.toMatchObject({ id: expect.stringMatching(/^pay_/) })
    expect(grant).toHaveBeenCalledTimes(1)
    expect(sitePopups.personInput(tab as never)).toBe(false)
    await expect(begin()).rejects.toMatchObject({ code: 'limit' })
    expect(grant).toHaveBeenCalledTimes(1)
  })
})

describe('installPay: the trust the window reads', () => {
  it('marks the sheet of a page its window says an unprotected mount served, and not that of one it says was checked', async () => {
    const { tab, begin, grant, unprotectedOrigins, sheet } = rig()
    tab.input()
    unprotectedOrigins.add(SITE)
    await expect(begin()).resolves.toMatchObject({ id: expect.stringMatching(/^pay_/) })
    await TICK()
    expect(grant).toHaveBeenCalledTimes(1)
    expect(sheet.show).toHaveBeenLastCalledWith(expect.objectContaining({ origin: SITE, unprotected: true }))
    await TICK()
    unprotectedOrigins.clear()
    tab.input()
    await expect(begin()).resolves.toMatchObject({ id: expect.stringMatching(/^pay_/) })
    await TICK()
    expect(sheet.show).toHaveBeenLastCalledWith(expect.objectContaining({ origin: SITE, unprotected: false }))
  })

  it('asks about the tab that asked, so the read follows that tab\'s own route and not another tab\'s', async () => {
    const { tab, begin, asked } = rig()
    tab.input()
    await begin()
    expect(asked, 'as the call arrives, and again once the person has answered').toEqual([tab.id, tab.id])
  })

  it('watches the tab for a main-frame commit of another document from the call until the sheet is answered, and a hash change is not one', async () => {
    const { tab, begin, grant, sheet } = rig()
    tab.input()
    const [navigations, destructions] = [tab.listenerCount('did-navigate'), tab.listenerCount('destroyed')]
    grant.mockImplementationOnce(async () => {
      expect(tab.listenerCount('did-navigate')).toBe(navigations + 1)
      expect(tab.listenerCount('destroyed')).toBe(destructions + 1)
      tab.emit('did-navigate-in-page', {}, SITE)
      return { signal: new AbortController().signal, release: vi.fn() }
    })
    await expect(begin()).resolves.toMatchObject({ id: expect.stringMatching(/^pay_/) })
    await TICK()
    expect(sheet.show).toHaveBeenCalledTimes(1)
    expect(tab.listenerCount('did-navigate'), 'the watch ended with the sheet').toBe(navigations)
    expect(tab.listenerCount('destroyed')).toBe(destructions)
  })

  it('ends the call closed, with no sheet, when the tab commits another document while the question is open', async () => {
    const { tab, begin, grant, sheet } = rig()
    tab.input()
    const navigations = tab.listenerCount('did-navigate')
    grant.mockImplementationOnce(async () => {
      tab.emit('did-navigate', {}, SITE)
      return { signal: new AbortController().signal, release: vi.fn() }
    })
    await expect(begin()).rejects.toMatchObject({ code: 'closed' })
    await TICK()
    expect(sheet.show).not.toHaveBeenCalled()
    expect(tab.listenerCount('did-navigate')).toBe(navigations)
  })

  it('ends the call closed, with no sheet, when the tab\'s contents are destroyed while the question is open', async () => {
    const { tab, begin, grant, sheet } = rig()
    tab.input()
    grant.mockImplementationOnce(async () => {
      tab.destroy()
      return { signal: new AbortController().signal, release: vi.fn() }
    })
    await expect(begin()).rejects.toMatchObject({ code: 'closed' })
    await TICK()
    expect(sheet.show).not.toHaveBeenCalled()
  })

  it('marks the sheet when the tab is in a window that cannot say', async () => {
    const tab = new FakeTab()
    const ctx = { privateSession: false } as unknown as SubsystemContext
    const shell = { windows: { findTab: (sender: unknown) => sender === tab ? { window: {} } : null } }
    const sheet = closingSheet()
    const requests = installPay(ctx, shell as never, vi.fn(async () => {}), sheet, () => PAYEES) as PayHost
    const grant = vi.fn(async () => ({ signal: new AbortController().signal, release: vi.fn() }))
    sitePopups.watch(tab as never)
    tab.input()
    await expect(requests.begin({ origin: SITE, request: REQUEST, sender: tab, stillOn: () => true, grant, abandoned: new AbortController().signal })).resolves.toMatchObject({ id: expect.stringMatching(/^pay_/) })
    await TICK()
    expect(sheet.show).toHaveBeenCalledWith(expect.objectContaining({ unprotected: true }))
  })
})

describe('installPay: the person\'s switch on the payments standard', () => {
  /** A registry of integrations that tells its listeners when the test says it changed, and the sheet that is open until it is told to go. */
  function switched () {
    const listeners = new Set<() => void>()
    const integrations = { onChange: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } } }
    const state = { off: false }
    const shown: Array<{ signal: AbortSignal }> = []
    const sheet: PaymentSheet = {
      show: async (call) => {
        shown.push(call)
        await new Promise<void>((resolve) => { call.signal.addEventListener('abort', () => { resolve() }, { once: true }) })
        return { kind: 'closed' }
      }
    }
    const grant = async (): Promise<PayGrant> => ({ signal: new AbortController().signal, release: vi.fn(), standardOff: () => state.off })
    const world = rig({ integrations, sheet, grant })
    const change = (): void => { for (const listener of Array.from(listeners)) listener() }
    return { ...world, listeners, shown, state, change }
  }

  it('reads the switch at each change of the registry, and ends the open sheet when the standard went off', async () => {
    const w = switched()
    w.tab.input()
    await w.begin()
    await TICK()
    expect(w.shown).toHaveLength(1)
    expect(w.listeners.size).toBe(1)
    w.change()
    expect(w.shown[0]?.signal.aborted, 'a change that leaves the standard on ends nothing').toBe(false)
    w.state.off = true
    w.change()
    expect(w.shown[0]?.signal.aborted).toBe(true)
    await TICK()
    expect(w.listeners.size, 'the watch ended with the sheet').toBe(0)
  })

  it('has no registry to watch before the integrations are up, and still shows the sheet', async () => {
    const w = rig()
    w.tab.input()
    await expect(w.begin()).resolves.toMatchObject({ id: expect.stringMatching(/^pay_/) })
    await TICK()
    expect(w.sheet.show).toHaveBeenCalledTimes(1)
  })
})

