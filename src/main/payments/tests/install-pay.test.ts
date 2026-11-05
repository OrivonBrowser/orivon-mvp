import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import type { PayHost } from '../../../broker/transport/pay-host.js'
import type { PaymentRequest } from '../../../contracts/index.js'
import type { SubsystemContext } from '../../registry.js'
import { createContentRules } from '../../site-settings/content-rules.js'
import { createPopupBlocker } from '../../site-settings/popup-blocker.js'
import { PopupBlocks } from '../../site-settings/popup-blocks.js'
import { sitePopups } from '../../site-settings/site-popups.js'
import { SiteSettingsStore } from '../../site-settings/site-settings-store.js'
import { TabInteraction } from '../../site-settings/tab-interaction.js'
import { installPay } from '../install-pay.js'

const SITE = 'https://shop.example'
const TO = '0x52908400098527886E0F7030069857D2E4169EE7'
const REQUEST: PaymentRequest = { amount: { value: '25.00', unit: 'USD' }, accepts: [{ code: 'ETH_0_1', asset: 'USDC', to: TO }] }

class FakeTab extends EventEmitter {
  readonly id = 41
  input (type = 'mouseDown'): void { this.emit('input-event', {}, { type }) }
}

// The real pop-up blocker over a fake tab, wired through `installPay`: the input the browser saw is what the gate reads.
function rig () {
  const tab = new FakeTab()
  /** The origins the window's trust says an unprotected mount served. */
  const unprotectedOrigins = new Set<string>()
  /** The tab ids the window was asked about. */
  const asked: Array<number | undefined> = []
  const rules = createContentRules({ store: new SiteSettingsStore(null), defaultFor: () => 'block', isApp: () => false })
  const blocker = createPopupBlocker({ rules, interaction: new TabInteraction<FakeTab>(), blocks: new PopupBlocks<FakeTab>() })
  sitePopups.bind(blocker as never)
  sitePopups.watch(tab as never)
  const ctx = { privateSession: false } as unknown as SubsystemContext
  const shell = { windows: { findTab: (sender: unknown) => sender === tab ? { window: { servedUnprotected: async (origin: string, id?: number) => { asked.push(id); return unprotectedOrigins.has(origin) } } } : null } }
  const requests = installPay(ctx, shell as never, vi.fn(async () => {})) as PayHost
  const grant = vi.fn(async () => ({ signal: new AbortController().signal, release: vi.fn() }))
  const begin = async () => await requests.begin({ origin: SITE, request: REQUEST, sender: tab, stillOn: () => true, grant, abandoned: new AbortController().signal })
  return { tab, begin, grant, unprotectedOrigins, asked }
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
  it('refuses a page its window says an unprotected mount served, and gives the click back', async () => {
    const { tab, begin, grant, unprotectedOrigins } = rig()
    tab.input()
    unprotectedOrigins.add(SITE)
    await expect(begin()).rejects.toMatchObject({ code: 'unavailable' })
    expect(grant).not.toHaveBeenCalled()
    expect(sitePopups.personInput(tab as never), 'a call turned away before any sheet gives the click back').toBe(true)
    unprotectedOrigins.clear()
    tab.input()
    await expect(begin()).resolves.toMatchObject({ id: expect.stringMatching(/^pay_/) })
  })

  it('asks about the tab that asked, so the read follows that tab\'s own route and not another tab\'s', async () => {
    const { tab, begin, asked } = rig()
    tab.input()
    await begin()
    expect(asked, 'when the call arrives and again once the person has answered').toEqual([tab.id, tab.id])
  })

  it('refuses when the tab is in a window that cannot say', async () => {
    const tab = new FakeTab()
    const ctx = { privateSession: false } as unknown as SubsystemContext
    const shell = { windows: { findTab: (sender: unknown) => sender === tab ? { window: {} } : null } }
    const requests = installPay(ctx, shell as never, vi.fn(async () => {})) as PayHost
    const grant = vi.fn(async () => ({ signal: new AbortController().signal, release: vi.fn() }))
    await expect(requests.begin({ origin: SITE, request: REQUEST, sender: tab, stillOn: () => true, grant, abandoned: new AbortController().signal })).rejects.toMatchObject({ code: 'unavailable' })
    expect(grant).not.toHaveBeenCalled()
  })
})
