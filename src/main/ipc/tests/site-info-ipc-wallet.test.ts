import { describe, expect, it, vi } from 'vitest'
import type { SiteInfoController } from '../../permissions/site-info-controller.js'
import type { SiteInfo } from '../../permissions/site-info.js'
import type { CodeUseRow } from '../../permissions/site-uses.js'

// The address change of the Uses page over the site-info popup's channel: it moves the popup's own origin only, for a wallet code the
// site holds, and carries a word and a list id, never a group id or an origin.

const handlers = new Map<string, (event: unknown, command: unknown) => unknown>()

vi.mock('../../permissions/site-data-runner.js', () => ({
  orivonStorageFor: vi.fn(async () => ({ filesBytes: 0, filesQuotaBytes: undefined, codeBytes: 0, codeVersion: undefined })),
  browserStorageEstimateFor: vi.fn(async () => null)
}))

const { registerSiteInfoIpc } = await import('../site-info-ipc.js')
const { SITE_INFO_COMMAND_CHANNEL } = await import('../../channels.js')

const POPUP_URL = 'app://orivon/site-info/index.html'
const FRAME = { url: POPUP_URL }
const webContents = { mainFrame: FRAME, ipc: { handle: (channel: string, fn: (event: unknown, command: unknown) => unknown) => { handlers.set(channel, fn) } } } as unknown as import('electron').WebContents
const ORIGIN = 'https://app.example'
const BASE: SiteInfo = { origin: ORIGIN, displayOrigin: ORIGIN, claimedName: undefined, homeDomain: undefined, update: undefined, asked: false, capabilityRows: [], pickedPathRows: [], consentGranularity: 'all-or-nothing', extensionsOnSite: [], uses: [], chosen: [] }

const row = (code: string, group: string, on = true): CodeUseRow => ({ code, group, icon: 'code-network', words: `${code} (${group})`, tag: code, provider: 'No provider yet', duration: 'remembered', on, risk: 'low' })

function controllerHolding (rows: CodeUseRow[], outcome: 'ok' | 'refused' = 'ok'): SiteInfoController {
  return {
    siteInfoFor: vi.fn(async () => ({ ...BASE, uses: [...rows] })),
    inSession: vi.fn((info: SiteInfo) => info),
    withBrowserTunnel: vi.fn((info: SiteInfo) => info),
    usesFor: vi.fn(() => [...rows]),
    chooseAddress: vi.fn(async () => outcome)
  } as unknown as SiteInfoController
}

function open (controller: SiteInfoController): void {
  registerSiteInfoIpc(webContents, POPUP_URL, controller, ORIGIN, '/tmp/orivon-test-userdata', () => undefined, () => {}, () => {}, () => {})
}

async function dispatch (command: unknown, senderFrame: unknown = FRAME): Promise<{ ok: boolean, info: SiteInfo } | undefined> {
  const handle = handlers.get(SITE_INFO_COMMAND_CHANNEL)
  if (handle === undefined) throw new Error('registerSiteInfoIpc did not register a handler')
  return await handle({ senderFrame }, command) as { ok: boolean, info: SiteInfo } | undefined
}

describe('registerSiteInfoIpc -- walletChoice', () => {
  it('moves the address for the popup\'s fixed origin, whatever origin or group the command names', async () => {
    const controller = controllerHolding([row('ETH_0_1', 'addresses')])
    open(controller)
    const reply = await dispatch({ type: 'walletChoice', code: 'ETH_0_1', mode: 'separate', listId: 'builtin:eth-legacy', origin: 'https://evil.example', groupId: 'main' })
    expect(controller.chooseAddress).toHaveBeenCalledWith(ORIGIN, 'ETH_0_1', { mode: 'separate', listId: 'builtin:eth-legacy' })
    expect(reply?.ok).toBe(true)
  })

  it('passes only the parts it was given', async () => {
    const controller = controllerHolding([row('ETH_0_1', 'addresses')])
    open(controller)
    await dispatch({ type: 'walletChoice', code: 'ETH_0_1', mode: 'main' })
    expect(controller.chooseAddress).toHaveBeenLastCalledWith(ORIGIN, 'ETH_0_1', { mode: 'main' })
    await dispatch({ type: 'walletChoice', code: 'ETH_0_1', listId: 'builtin:eth-ledger-live' })
    expect(controller.chooseAddress).toHaveBeenLastCalledWith(ORIGIN, 'ETH_0_1', { listId: 'builtin:eth-ledger-live' })
  })

  it('moves nothing for a code the site does not hold in this popup, a code switched off here, or a malformed command', async () => {
    const controller = controllerHolding([row('ETH_0_1', 'addresses', false)])
    open(controller)
    expect((await dispatch({ type: 'walletChoice', code: 'BTC_0_1', mode: 'separate' }))?.ok).toBe(false)
    expect((await dispatch({ type: 'walletChoice', code: 'ETH_0_1', mode: 'separate' }))?.ok).toBe(false)
    const holding = controllerHolding([row('ETH_0_1', 'addresses')])
    open(holding)
    expect((await dispatch({ type: 'walletChoice', code: 'ETH_0_1', mode: 'a group id' }))?.ok).toBe(false)
    expect((await dispatch({ type: 'walletChoice', code: 'ETH_0_1', listId: 7 }))?.ok).toBe(false)
    expect((await dispatch({ type: 'walletChoice', code: 4 }))?.ok).toBe(false)
    expect(controller.chooseAddress).not.toHaveBeenCalled()
    expect(holding.chooseAddress).not.toHaveBeenCalled()
  })

  it('answers not done when the controller refuses a list, and still answers the info', async () => {
    const controller = controllerHolding([row('ETH_0_1', 'addresses')], 'refused')
    open(controller)
    const reply = await dispatch({ type: 'walletChoice', code: 'ETH_0_1', listId: 'builtin:not-on' })
    expect(reply?.ok).toBe(false)
    expect(reply?.info.origin).toBe(ORIGIN)
  })

  it('answers nothing to a sender that is not the popup', async () => {
    const controller = controllerHolding([row('ETH_0_1', 'addresses')])
    open(controller)
    expect(await dispatch({ type: 'walletChoice', code: 'ETH_0_1', mode: 'separate' }, { url: 'https://evil.example/' })).toBeUndefined()
    expect(controller.chooseAddress).not.toHaveBeenCalled()
  })
})
