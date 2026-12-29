import { describe, expect, it, vi } from 'vitest'
import type { SiteInfoController } from '../site-info-controller.js'
import type { SiteInfo } from '../site-info.js'
import type { CodeUseRow } from '../site-uses.js'
import { foldUseRows } from '../site-uses.js'

// The Uses page's switch over the site-info popup's channel: it moves the popup's own origin only, off for a row the site holds
// and on only for a row the person switched off in this popup, and a row switched off stays in the list, off, until the popup closes.

const handlers = new Map<string, (event: unknown, command: unknown) => unknown>()

vi.mock('../site-data-runner.js', () => ({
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

const row = (code: string, group: string): CodeUseRow => ({ code, group, icon: 'code-network', words: `${code} (${group})`, tag: code, provider: 'No provider yet', duration: 'remembered', on: true, risk: 'low' })
const READ = row('ETH_NET_0_1', 'read')
const STORE = row('IPFS_0_1', 'store')

/** A controller that holds `rows` as grants and moves them as the real one does. */
function controllerHolding (rows: CodeUseRow[], outcome: 'ok' | 'refused' = 'ok'): SiteInfoController {
  const held = [...rows]
  return {
    siteInfoFor: vi.fn(async () => ({ ...BASE, uses: [...held] })),
    inSession: vi.fn((info: SiteInfo) => info),
    withBrowserTunnel: vi.fn((info: SiteInfo) => info),
    usesFor: vi.fn(() => [...held]),
    useFigures: vi.fn(() => undefined as { dailyBudget: number } | undefined),
    useSwitch: vi.fn((_origin: string, code: string, group: string, on: boolean) => {
      if (outcome === 'refused') return 'refused' as const
      const at = held.findIndex((entry) => entry.code === code && entry.group === group)
      if (!on && at >= 0) held.splice(at, 1)
      if (on && at < 0) held.push(row(code, group))
      return 'ok' as const
    })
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

const states = (reply: { info: SiteInfo } | undefined): string[] => (reply?.info.uses ?? []).map((entry) => `${entry.code} ${entry.group} ${entry.on ? 'on' : 'off'}`)

describe('registerSiteInfoIpc -- useSwitch', () => {
  it('takes a held row back for the popup\'s fixed origin, whatever origin the command names, and keeps the row in the list, off', async () => {
    const controller = controllerHolding([READ, STORE])
    open(controller)
    const reply = await dispatch({ type: 'useSwitch', code: 'ETH_NET_0_1', group: 'read', on: false, origin: 'https://evil.example' })
    expect(controller.useSwitch).toHaveBeenCalledWith(ORIGIN, 'ETH_NET_0_1', 'read', false)
    expect(reply?.ok).toBe(true)
    expect(states(reply)).toEqual(['ETH_NET_0_1 read off', 'IPFS_0_1 store on'])
  })

  it('puts a row back on after it was switched off here, and draws it as the grant then is', async () => {
    const controller = controllerHolding([READ])
    open(controller)
    await dispatch({ type: 'useSwitch', code: 'ETH_NET_0_1', group: 'read', on: false })
    const reply = await dispatch({ type: 'useSwitch', code: 'ETH_NET_0_1', group: 'read', on: true })
    expect(controller.useSwitch).toHaveBeenLastCalledWith(ORIGIN, 'ETH_NET_0_1', 'read', true)
    expect(states(reply)).toEqual(['ETH_NET_0_1 read on'])
  })

  it('gives back the figures the row had when it was switched off', async () => {
    const controller = controllerHolding([READ])
    vi.mocked(controller.useFigures).mockReturnValueOnce({ dailyBudget: 10_000 })
    open(controller)
    await dispatch({ type: 'useSwitch', code: 'ETH_NET_0_1', group: 'read', on: false })
    await dispatch({ type: 'useSwitch', code: 'ETH_NET_0_1', group: 'read', on: true })
    expect(controller.useSwitch).toHaveBeenLastCalledWith(ORIGIN, 'ETH_NET_0_1', 'read', true, { dailyBudget: 10_000 })
  })

  it('does not switch on a row that was not switched off in this popup, so no code can be granted from here by name', async () => {
    const controller = controllerHolding([])
    open(controller)
    const reply = await dispatch({ type: 'useSwitch', code: 'IPFS_0_1', group: 'store', on: true })
    expect(reply?.ok).toBe(false)
    expect(controller.useSwitch).not.toHaveBeenCalled()
    expect(states(reply)).toEqual([])
  })

  it('does not switch off a row the site does not hold', async () => {
    const controller = controllerHolding([READ])
    open(controller)
    expect((await dispatch({ type: 'useSwitch', code: 'IPFS_0_1', group: 'store', on: false }))?.ok).toBe(false)
    expect(controller.useSwitch).not.toHaveBeenCalled()
  })

  it('leaves a row as it was when the controller refuses, and does not remember it as switched off', async () => {
    const controller = controllerHolding([READ], 'refused')
    open(controller)
    const reply = await dispatch({ type: 'useSwitch', code: 'ETH_NET_0_1', group: 'read', on: false })
    expect(reply?.ok).toBe(false)
    expect(states(reply)).toEqual(['ETH_NET_0_1 read on'])
  })

  it('refuses a code or group that is not one, or a switch that is not a boolean, without reaching the controller', async () => {
    const controller = controllerHolding([READ])
    open(controller)
    for (const bad of [
      { code: 'not a code', group: 'read', on: false },
      { code: 'ETH_NET_0_1', group: 'Read Everything', on: false },
      { code: 'ETH_NET_0_1', group: 'read', on: 'yes' },
      { code: 7, group: 'read', on: false },
      { code: 'ETH_NET_0_1', on: false }
    ]) expect((await dispatch({ type: 'useSwitch', ...bad }))?.ok).toBe(false)
    expect(controller.useSwitch).not.toHaveBeenCalled()
  })

  it('answers nothing to a frame that is not the popup\'s own', async () => {
    const controller = controllerHolding([READ])
    open(controller)
    expect(await dispatch({ type: 'useSwitch', code: 'ETH_NET_0_1', group: 'read', on: false }, { url: POPUP_URL })).toBeUndefined()
    expect(controller.useSwitch).not.toHaveBeenCalled()
  })

  it('starts each popup with no row switched off', async () => {
    open(controllerHolding([READ]))
    await dispatch({ type: 'useSwitch', code: 'ETH_NET_0_1', group: 'read', on: false })
    open(controllerHolding([]))
    const info = await dispatch({ type: 'get' }) as unknown as SiteInfo
    expect(info.uses).toEqual([])
  })
})

describe('registerSiteInfoIpc -- useSwitch on a row that stands for several groups', () => {
  /** Three versions of one group that say the same, as the real rows carry what they learn. */
  const versions = ['IPFS_0_1', 'IPFS_0_2', 'IPFS_0_3'].map((code): CodeUseRow => ({ ...row(code, 'read'), icon: 'code-storage', words: 'IPFS (read)', detail: 'Read files from IPFS', learns: `what ${code} learns`, provider: 'Orivon node' }))

  /** The unfolded rows are the controller's `usesFor`; the info it builds carries them folded, as the real one does. */
  function controllerFolding (rows: CodeUseRow[], refuse: ReadonlySet<string> = new Set()): SiteInfoController {
    const held = [...rows]
    return {
      siteInfoFor: vi.fn(async () => ({ ...BASE, uses: foldUseRows(held) })),
      inSession: vi.fn((info: SiteInfo) => info),
      withBrowserTunnel: vi.fn((info: SiteInfo) => info),
      usesFor: vi.fn(() => [...held]),
    useFigures: vi.fn(() => undefined as { dailyBudget: number } | undefined),
      useSwitch: vi.fn((_origin: string, code: string, group: string, on: boolean) => {
        if (refuse.has(code)) return 'refused' as const
        const at = held.findIndex((entry) => entry.code === code && entry.group === group)
        if (!on && at >= 0) held.splice(at, 1)
        if (on && at < 0) held.push(versions.find((entry) => entry.code === code) as CodeUseRow)
        return 'ok' as const
      })
    } as unknown as SiteInfoController
  }

  it('is drawn as one row, and its switch takes back every group it covers, one by one through the controller', async () => {
    const controller = controllerFolding(versions)
    open(controller)
    const drawn = await dispatch({ type: 'get' }) as unknown as SiteInfo
    expect(drawn.uses.map((entry) => entry.tag)).toEqual(['IPFS_0_1 +2'])
    const reply = await dispatch({ type: 'useSwitch', code: 'IPFS_0_1', group: 'read', on: false })
    expect(reply?.ok).toBe(true)
    expect((controller.useSwitch as ReturnType<typeof vi.fn>).mock.calls.map((call) => `${String(call[1])} ${String(call[2])} ${String(call[3])}`)).toEqual(['IPFS_0_1 read false', 'IPFS_0_2 read false', 'IPFS_0_3 read false'])
    expect(states(reply)).toEqual(['IPFS_0_1 read off'])
    expect(reply?.info.uses[0]).toMatchObject({ tag: 'IPFS_0_1 +2', on: false })
  })

  it('answers a switch that names any group the row covers, not only its first', async () => {
    const controller = controllerFolding(versions)
    open(controller)
    const reply = await dispatch({ type: 'useSwitch', code: 'IPFS_0_3', group: 'read', on: false })
    expect(reply?.ok).toBe(true)
    expect(controller.useSwitch).toHaveBeenCalledTimes(3)
  })

  it('puts the whole row back on, granting each group it covered, and draws it as the grants then are', async () => {
    const controller = controllerFolding(versions)
    open(controller)
    await dispatch({ type: 'useSwitch', code: 'IPFS_0_1', group: 'read', on: false })
    ;(controller.useSwitch as ReturnType<typeof vi.fn>).mockClear()
    const reply = await dispatch({ type: 'useSwitch', code: 'IPFS_0_1', group: 'read', on: true })
    expect(reply?.ok).toBe(true)
    expect((controller.useSwitch as ReturnType<typeof vi.fn>).mock.calls.map((call) => `${String(call[1])} ${String(call[3])}`)).toEqual(['IPFS_0_1 true', 'IPFS_0_2 true', 'IPFS_0_3 true'])
    expect(reply?.info.uses.map((entry) => [entry.tag, entry.on])).toEqual([['IPFS_0_1 +2', true]])
  })

  it('does not remember the row as switched off when a group of it could not be taken back, and draws what is still held', async () => {
    const controller = controllerFolding(versions, new Set(['IPFS_0_2']))
    open(controller)
    const reply = await dispatch({ type: 'useSwitch', code: 'IPFS_0_1', group: 'read', on: false })
    expect(reply?.ok).toBe(false)
    expect(reply?.info.uses.map((entry) => [entry.code, entry.tag, entry.on])).toEqual([['IPFS_0_2', 'IPFS_0_2', true]])
  })

  it('does not switch on a group of a row that was not switched off here', async () => {
    const controller = controllerFolding([])
    open(controller)
    expect((await dispatch({ type: 'useSwitch', code: 'IPFS_0_2', group: 'read', on: true }))?.ok).toBe(false)
    expect(controller.useSwitch).not.toHaveBeenCalled()
  })
})

describe('registerSiteInfoIpc -- useBudget', () => {
  const METERED = { ...row('LLM_0_1', 'respond'), budget: { code: 'LLM_0_1', group: 'respond', words: 'AI model (respond)', unit: 'tokens', budget: 200_000, used: 5, refused: 0, usage: '5 of 200,000 tokens used today', after: 'tokens a day', min: 1, max: 1_000_000_000 } }

  /** A controller whose one row carries a budget, goes when it is switched off, and whose `useBudget` answers `outcome`; the last budget it was given replaces the row's. */
  function controllerBudgeted (outcome: 'ok' | 'refused' = 'ok'): SiteInfoController {
    let held: CodeUseRow = METERED
    let granted = true
    return {
      siteInfoFor: vi.fn(async () => ({ ...BASE, uses: granted ? [held] : [] })),
      inSession: vi.fn((info: SiteInfo) => info),
      withBrowserTunnel: vi.fn((info: SiteInfo) => info),
      usesFor: vi.fn(() => granted ? [held] : []),
      useFigures: vi.fn(() => undefined),
      useSwitch: vi.fn((_origin: string, _code: string, _group: string, on: boolean) => { granted = on; return 'ok' as const }),
      useBudget: vi.fn((_origin: string, request: { dailyBudget?: unknown }) => {
        if (outcome === 'refused' || held.budget === undefined || typeof request.dailyBudget !== 'number') return 'refused' as const
        held = { ...held, budget: { ...held.budget, budget: request.dailyBudget } }
        return 'ok' as const
      })
    } as unknown as SiteInfoController
  }

  it('sets the budget of the popup\'s fixed origin, whatever origin the command names, and hands on only the code, the group and the number', async () => {
    const controller = controllerBudgeted()
    open(controller)
    const reply = await dispatch({ type: 'useBudget', code: 'LLM_0_1', group: 'respond', dailyBudget: 50_000, origin: 'https://evil.example', principal: 'integration:x', extra: true })
    expect(controller.useBudget).toHaveBeenCalledTimes(1)
    expect(controller.useBudget).toHaveBeenCalledWith(ORIGIN, { code: 'LLM_0_1', group: 'respond', dailyBudget: 50_000 })
    expect(reply?.ok).toBe(true)
    expect(reply?.info.uses[0]?.budget?.budget, 'the info is read after the change').toBe(50_000)
  })

  it('hands on a cleared box as it came, for the controller to refuse, and a value that is no number too', async () => {
    const controller = controllerBudgeted()
    open(controller)
    await dispatch({ type: 'useBudget', code: 'LLM_0_1', group: 'respond', dailyBudget: null })
    expect(controller.useBudget).toHaveBeenLastCalledWith(ORIGIN, { code: 'LLM_0_1', group: 'respond', dailyBudget: null })
    await dispatch({ type: 'useBudget', code: 'LLM_0_1', group: 'respond', dailyBudget: '50000' })
    expect(controller.useBudget).toHaveBeenLastCalledWith(ORIGIN, { code: 'LLM_0_1', group: 'respond', dailyBudget: '50000' })
  })

  it('answers that nothing was set when the controller refuses, with the info as it is', async () => {
    const controller = controllerBudgeted('refused')
    open(controller)
    const reply = await dispatch({ type: 'useBudget', code: 'LLM_0_1', group: 'respond', dailyBudget: 50_000 })
    expect(reply?.ok).toBe(false)
    expect(reply?.info.uses[0]?.budget?.budget).toBe(200_000)
  })

  it('answers nothing to a frame that is not the popup\'s own', async () => {
    const controller = controllerBudgeted()
    open(controller)
    expect(await dispatch({ type: 'useBudget', code: 'LLM_0_1', group: 'respond', dailyBudget: 50_000 }, { url: POPUP_URL })).toBeUndefined()
    expect(controller.useBudget).not.toHaveBeenCalled()
  })

  it('draws a row switched off without its budget, since nothing counts against a grant taken back', async () => {
    open(controllerBudgeted())
    const reply = await dispatch({ type: 'useSwitch', code: 'LLM_0_1', group: 'respond', on: false })
    expect(reply?.info.uses[0]).toMatchObject({ code: 'LLM_0_1', on: false })
    expect(reply?.info.uses[0]).not.toHaveProperty('budget')
  })
})

describe('registerSiteInfoIpc -- addIntegration', () => {
  const BRINGS = [{ id: 'score', name: 'Site score', typeWords: 'Web3 Score', addable: true }]

  function controllerBringing (reply: { outcome: 'installed' | 'cancelled' | 'refused', words?: string } = { outcome: 'installed' }): SiteInfoController {
    return {
      siteInfoFor: vi.fn(async () => ({ ...BASE, brings: BRINGS })),
      inSession: vi.fn((info: SiteInfo) => info),
      withBrowserTunnel: vi.fn((info: SiteInfo) => info),
      addIntegration: vi.fn(async () => reply)
    } as unknown as SiteInfoController
  }

  async function add (command: unknown): Promise<{ outcome: string, words?: string, info: SiteInfo } | undefined> {
    return await dispatch(command) as unknown as { outcome: string, words?: string, info: SiteInfo } | undefined
  }

  it('adds an integration the popup lists, for the popup\'s fixed origin, whatever origin the command names', async () => {
    const controller = controllerBringing()
    open(controller)
    const reply = await add({ type: 'addIntegration', id: 'score', origin: 'https://evil.example' })
    expect(controller.addIntegration).toHaveBeenCalledWith(ORIGIN, 'score', undefined)
    expect(reply?.outcome).toBe('installed')
    expect(reply?.info.brings).toEqual(BRINGS)
  })

  it('refuses an id the popup does not list, and a value that is not an id, without asking the install', async () => {
    const controller = controllerBringing()
    open(controller)
    for (const id of ['other', '', 7, null, undefined, { id: 'score' }]) {
      const reply = await add({ type: 'addIntegration', id })
      expect(reply?.outcome).toBe('refused')
    }
    expect(controller.addIntegration).not.toHaveBeenCalled()
  })

  it('refuses an integration the popup lists as added already, without asking the install again', async () => {
    const controller = controllerBringing()
    vi.mocked(controller.siteInfoFor).mockResolvedValue({ ...BASE, brings: [{ id: 'score', name: 'Site score', typeWords: 'Web3 Score', addable: false, added: true }] })
    open(controller)
    expect((await add({ type: 'addIntegration', id: 'score' }))?.outcome).toBe('refused')
    expect(controller.addIntegration).not.toHaveBeenCalled()
  })

  it('answers the install\'s own words when it refuses, and when the person declines', async () => {
    open(controllerBringing({ outcome: 'refused', words: 'Integrations cannot be added in a private window. Add them in a normal window.' }))
    expect(await add({ type: 'addIntegration', id: 'score' })).toMatchObject({ outcome: 'refused', words: 'Integrations cannot be added in a private window. Add them in a normal window.' })
    open(controllerBringing({ outcome: 'cancelled' }))
    expect((await add({ type: 'addIntegration', id: 'score' }))?.outcome).toBe('cancelled')
  })

  it('does nothing for a message from another frame', async () => {
    const controller = controllerBringing()
    open(controller)
    expect(await dispatch({ type: 'addIntegration', id: 'score' }, { url: 'https://evil.example/' })).toBeUndefined()
    expect(controller.addIntegration).not.toHaveBeenCalled()
  })
})
