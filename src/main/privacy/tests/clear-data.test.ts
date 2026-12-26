import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { createAccountSpecificGrants } from '../../wallet/account-specific-grant.js'
import { CONNECTIONS_FILE, createConnections } from '../../wallet/connections.js'
import { createTriageStore } from '../../wallet/triage-store.js'
import { clearBrowsingData, parseClearRequest } from '../clear-data.js'
import type { ClearRequest } from '../clear-data.js'

const NOTHING: ClearRequest = { history: 'none', siteData: false, cache: false, zoomLevels: false, appData: false, siteSettings: false }
const NOW = 10_000_000

function setup (): { deps: Parameters<typeof clearBrowsingData>[1], history: Record<'clear' | 'removeRange', ReturnType<typeof vi.fn>>, zoom: { clear: ReturnType<typeof vi.fn> }, siteSettings: { resetAll: ReturnType<typeof vi.fn> }, websites: { clearData: ReturnType<typeof vi.fn>, clearStorageData: ReturnType<typeof vi.fn> }, app: { clearData: ReturnType<typeof vi.fn> }, forgetNameSchemes: ReturnType<typeof vi.fn> } {
  const history = { clear: vi.fn(), removeRange: vi.fn() }
  const zoom = { clear: vi.fn() }
  const siteSettings = { resetAll: vi.fn() }
  const websites = { clearData: vi.fn(async () => {}), clearStorageData: vi.fn(async () => {}), cookies: { get: async () => [], remove: async () => {}, set: async () => {}, flushStore: async () => {} } }
  const app = { clearData: vi.fn(async () => {}) }
  const forgetNameSchemes = vi.fn(async () => {})
  return { deps: { history, zoom, siteSettings, websites, appSessions: async () => [app, app], forgetNameSchemes, now: () => NOW } as never, history, zoom, siteSettings, websites, app, forgetNameSchemes }
}

describe('clearing browsing data', () => {
  it('does nothing when nothing is chosen', async () => {
    const { deps, history, zoom, siteSettings, websites, app } = setup()
    expect(await clearBrowsingData(NOTHING, deps)).toEqual({ ok: true, failed: [] })
    expect(siteSettings.resetAll).not.toHaveBeenCalled()
    expect(history.clear).not.toHaveBeenCalled()
    expect(history.removeRange).not.toHaveBeenCalled()
    expect(zoom.clear).not.toHaveBeenCalled()
    expect(websites.clearData).not.toHaveBeenCalled()
    expect(app.clearData).not.toHaveBeenCalled()
  })

  it('forgets history back as far as chosen', async () => {
    const { deps, history } = setup()
    await clearBrowsingData({ ...NOTHING, history: 'hour' }, deps)
    await clearBrowsingData({ ...NOTHING, history: 'day' }, deps)
    await clearBrowsingData({ ...NOTHING, history: 'week' }, deps)
    expect(history.removeRange.mock.calls).toEqual([[NOW - 3_600_000, NOW], [NOW - 86_400_000, NOW], [NOW - 604_800_000, NOW]])
    await clearBrowsingData({ ...NOTHING, history: 'all' }, deps)
    expect(history.clear).toHaveBeenCalledTimes(1)
  })

  it('forgets the network each .eth name was found on with the cache and with all history, and not with a part of history', async () => {
    const { deps, forgetNameSchemes } = setup()
    await clearBrowsingData({ ...NOTHING, history: 'hour' }, deps)
    await clearBrowsingData({ ...NOTHING, history: 'week', zoomLevels: true, siteData: true }, deps)
    expect(forgetNameSchemes).not.toHaveBeenCalled()
    await clearBrowsingData({ ...NOTHING, cache: true }, deps)
    expect(forgetNameSchemes).toHaveBeenCalledTimes(1)
    await clearBrowsingData({ ...NOTHING, history: 'all' }, deps)
    expect(forgetNameSchemes).toHaveBeenCalledTimes(2)
  })

  it('forgets the addresses the name relay\'s lookups kept with any history, site data or cache that is cleared, and with nothing else', async () => {
    const { deps } = setup()
    const forgetNameLookups = vi.fn()
    const withLookups = { ...deps, forgetNameLookups }
    await clearBrowsingData({ ...NOTHING, zoomLevels: true, appData: true, siteSettings: true }, withLookups)
    expect(forgetNameLookups).not.toHaveBeenCalled()
    for (const request of [{ history: 'hour' }, { history: 'day' }, { history: 'week' }, { history: 'all' }, { siteData: true }, { cache: true }] as Array<Partial<ClearRequest>>) {
      forgetNameLookups.mockClear()
      await clearBrowsingData({ ...NOTHING, ...request }, withLookups)
      expect(forgetNameLookups, JSON.stringify(request)).toHaveBeenCalledTimes(1)
    }
  })

  it('reports the name lookups when forgetting them fails, and still clears the rest', async () => {
    const { deps, history } = setup()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const forgetNameLookups = vi.fn(() => { throw new Error('closed') })
    expect(await clearBrowsingData({ ...NOTHING, history: 'all' }, { ...deps, forgetNameLookups })).toEqual({ ok: false, failed: ['nameLookups'] })
    expect(history.clear).toHaveBeenCalledTimes(1)
  })

  it('drops the icons kept in memory with site data, the cache and any history', async () => {
    const forgetIcons = vi.fn()
    const { deps } = setup()
    await clearBrowsingData({ ...NOTHING, zoomLevels: true, appData: true, siteSettings: true }, { ...deps, forgetIcons })
    expect(forgetIcons).not.toHaveBeenCalled()
    for (const request of [{ history: 'hour' }, { siteData: true }, { cache: true }] as Array<Partial<ClearRequest>>) {
      await clearBrowsingData({ ...NOTHING, ...request }, { ...deps, forgetIcons })
    }
    expect(forgetIcons).toHaveBeenCalledTimes(3)
  })

  it('forgets the Website levels sites earned with site data, the cache and all history, and not with a part of history', async () => {
    const forgetEarnedLevels = vi.fn()
    const { deps } = setup()
    const withLevels = { ...deps, forgetEarnedLevels }
    await clearBrowsingData({ ...NOTHING, history: 'hour', zoomLevels: true }, withLevels)
    expect(forgetEarnedLevels).not.toHaveBeenCalled()
    await clearBrowsingData({ ...NOTHING, siteData: true }, withLevels)
    await clearBrowsingData({ ...NOTHING, cache: true }, withLevels)
    await clearBrowsingData({ ...NOTHING, history: 'all' }, withLevels)
    expect(forgetEarnedLevels).toHaveBeenCalledTimes(3)
  })

  it('stops the IPFS node and deletes what it kept with the cache and with all history, and not with a part of history', async () => {
    const forgetNodeData = vi.fn(async () => {})
    const { deps } = setup()
    const withNode = { ...deps, forgetNodeData }
    await clearBrowsingData({ ...NOTHING, history: 'week', siteData: true }, withNode)
    expect(forgetNodeData).not.toHaveBeenCalled()
    await clearBrowsingData({ ...NOTHING, cache: true }, withNode)
    await clearBrowsingData({ ...NOTHING, history: 'all' }, withNode)
    expect(forgetNodeData).toHaveBeenCalledTimes(2)
  })

  it("forgets what the person chose for each site about where it loads from with site settings and with all history, and not with the cache or a part of history", async () => {
    const forgetLoadChoices = vi.fn()
    const { deps } = setup()
    const withChoices = { ...deps, forgetLoadChoices }
    await clearBrowsingData({ ...NOTHING, cache: true, siteData: true, zoomLevels: true, appData: true, history: 'week' }, withChoices)
    expect(forgetLoadChoices).not.toHaveBeenCalled()
    await clearBrowsingData({ ...NOTHING, siteSettings: true }, withChoices)
    expect(forgetLoadChoices).toHaveBeenCalledTimes(1)
    await clearBrowsingData({ ...NOTHING, history: 'all' }, withChoices)
    expect(forgetLoadChoices).toHaveBeenCalledTimes(2)
  })

  it('forgets the integrations sites were let run for themselves with site settings and with all history, and not with the cache, site data or a part of history', async () => {
    const forgetOnTheFly = vi.fn(async () => {})
    const { deps } = setup()
    const withOwn = { ...deps, forgetOnTheFly }
    await clearBrowsingData({ ...NOTHING, cache: true, siteData: true, zoomLevels: true, appData: true, history: 'week' }, withOwn)
    expect(forgetOnTheFly).not.toHaveBeenCalled()
    await clearBrowsingData({ ...NOTHING, siteSettings: true }, withOwn)
    expect(forgetOnTheFly).toHaveBeenCalledTimes(1)
    await clearBrowsingData({ ...NOTHING, history: 'all' }, withOwn)
    expect(forgetOnTheFly).toHaveBeenCalledTimes(2)
  })

  it('forgets the versions of integrations the person turned down with site settings and with all history, and not with the cache, site data or a part of history', async () => {
    const forgetKeptVersions = vi.fn()
    const { deps } = setup()
    const withKept = { ...deps, forgetKeptVersions }
    await clearBrowsingData({ ...NOTHING, cache: true, siteData: true, zoomLevels: true, appData: true, history: 'week' }, withKept)
    expect(forgetKeptVersions).not.toHaveBeenCalled()
    await clearBrowsingData({ ...NOTHING, siteSettings: true }, withKept)
    expect(forgetKeptVersions).toHaveBeenCalledTimes(1)
    await clearBrowsingData({ ...NOTHING, history: 'all' }, withKept)
    expect(forgetKeptVersions).toHaveBeenCalledTimes(2)
  })

  it('reports the versions turned down when forgetting them fails, and still clears the rest', async () => {
    const { deps, siteSettings } = setup()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const forgetKeptVersions = vi.fn(() => { throw new Error('locked') })
    expect(await clearBrowsingData({ ...NOTHING, siteSettings: true }, { ...deps, forgetKeptVersions })).toEqual({ ok: false, failed: ['keptVersions'] })
    expect(siteSettings.resetAll).toHaveBeenCalledTimes(1)
  })

  it('ends the hosts of the integrations sites run for themselves when site data is cleared, and keeps their choices', async () => {
    const endOnTheFlyHosts = vi.fn(async () => {})
    const forgetOnTheFly = vi.fn(async () => {})
    const { deps } = setup()
    await clearBrowsingData({ ...NOTHING, cache: true, history: 'week' }, { ...deps, endOnTheFlyHosts, forgetOnTheFly })
    expect(endOnTheFlyHosts).not.toHaveBeenCalled()
    await clearBrowsingData({ ...NOTHING, siteData: true }, { ...deps, endOnTheFlyHosts, forgetOnTheFly })
    expect(endOnTheFlyHosts).toHaveBeenCalledTimes(1)
    expect(forgetOnTheFly).not.toHaveBeenCalled()
  })

  it('reports the site data when a host cannot be ended, and the integrations when forgetting them fails, and still clears the rest', async () => {
    const { deps, siteSettings, websites } = setup()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const endOnTheFlyHosts = vi.fn(async () => { throw new Error('did not exit') })
    const forgetOnTheFly = vi.fn(async () => { throw new Error('did not exit') })
    expect(await clearBrowsingData({ ...NOTHING, siteData: true, siteSettings: true }, { ...deps, endOnTheFlyHosts, forgetOnTheFly })).toEqual({ ok: false, failed: ['siteData', 'onTheFly'] })
    expect(websites.clearData).toHaveBeenCalled()
    expect(siteSettings.resetAll).toHaveBeenCalledTimes(1)
  })

  it('reports the load choices when forgetting them fails, and still clears the rest', async () => {
    const { deps, siteSettings } = setup()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const forgetLoadChoices = vi.fn(() => { throw new Error('locked') })
    expect(await clearBrowsingData({ ...NOTHING, siteSettings: true }, { ...deps, forgetLoadChoices })).toEqual({ ok: false, failed: ['loadChoices'] })
    expect(siteSettings.resetAll).toHaveBeenCalledTimes(1)
  })

  it('forgets what the integrations sites run for themselves may use of an Account with site settings, and with nothing else', async () => {
    const forgetAccountSpecificGrants = vi.fn()
    const { deps } = setup()
    const withGrants = { ...deps, forgetAccountSpecificGrants }
    await clearBrowsingData({ ...NOTHING, cache: true, siteData: true, zoomLevels: true, appData: true, history: 'all' }, withGrants)
    expect(forgetAccountSpecificGrants).not.toHaveBeenCalled()
    await clearBrowsingData({ ...NOTHING, siteSettings: true }, withGrants)
    expect(forgetAccountSpecificGrants).toHaveBeenCalledTimes(1)
  })

  it('reports the Account grants when forgetting them fails, and still clears the rest', async () => {
    const { deps, siteSettings } = setup()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const forgetAccountSpecificGrants = vi.fn(() => { throw new Error('locked') })
    expect(await clearBrowsingData({ ...NOTHING, siteSettings: true }, { ...deps, forgetAccountSpecificGrants })).toEqual({ ok: false, failed: ['accountSpecificGrants'] })
    expect(siteSettings.resetAll).toHaveBeenCalledTimes(1)
  })

  it('forgets what sites were let use from the browser with site settings, and with nothing else', async () => {
    const forgetCodeGrants = vi.fn(async () => {})
    const { deps } = setup()
    const withCodes = { ...deps, forgetCodeGrants }
    await clearBrowsingData({ ...NOTHING, cache: true, siteData: true, zoomLevels: true, appData: true, history: 'all' }, withCodes)
    expect(forgetCodeGrants).not.toHaveBeenCalled()
    await clearBrowsingData({ ...NOTHING, siteSettings: true }, withCodes)
    expect(forgetCodeGrants).toHaveBeenCalledTimes(1)
  })

  it('reports the code grants when forgetting them fails, and still clears the rest', async () => {
    const { deps, siteSettings } = setup()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const forgetCodeGrants = vi.fn(async () => { throw new Error('locked') })
    expect(await clearBrowsingData({ ...NOTHING, siteSettings: true }, { ...deps, forgetCodeGrants })).toEqual({ ok: false, failed: ['codeGrants'] })
    expect(siteSettings.resetAll).toHaveBeenCalledTimes(1)
  })

  it('forgets how sites were connected to the wallet with site settings, after the code grants, and with nothing else', async () => {
    const order: string[] = []
    const forgetCodeGrants = vi.fn(async () => { order.push('codeGrants') })
    const forgetWalletConnections = vi.fn(() => { order.push('walletConnections') })
    const { deps } = setup()
    const withWallet = { ...deps, forgetCodeGrants, forgetWalletConnections }
    await clearBrowsingData({ ...NOTHING, cache: true, siteData: true, zoomLevels: true, appData: true, history: 'all' }, withWallet)
    expect(forgetWalletConnections).not.toHaveBeenCalled()
    expect(await clearBrowsingData({ ...NOTHING, siteSettings: true }, withWallet)).toEqual({ ok: true, failed: [] })
    expect(order).toEqual(['codeGrants', 'walletConnections'])
  })

  it('skips the wallet connections, and names them, when the code grants could not be forgotten', async () => {
    const { deps, siteSettings } = setup()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const forgetCodeGrants = vi.fn(async () => { throw new Error('locked') })
    const forgetWalletConnections = vi.fn()
    expect(await clearBrowsingData({ ...NOTHING, siteSettings: true }, { ...deps, forgetCodeGrants, forgetWalletConnections })).toEqual({ ok: false, failed: ['codeGrants', 'walletConnections'] })
    expect(forgetWalletConnections).not.toHaveBeenCalled()
    expect(siteSettings.resetAll).toHaveBeenCalledTimes(1)
  })

  it('names the wallet connections when forgetting them fails, and still clears the rest', async () => {
    const { deps, siteSettings } = setup()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const forgetWalletConnections = vi.fn(() => { throw new Error('the address choices could not be forgotten') })
    expect(await clearBrowsingData({ ...NOTHING, siteSettings: true }, { ...deps, forgetCodeGrants: async () => {}, forgetWalletConnections })).toEqual({ ok: false, failed: ['walletConnections'] })
    expect(siteSettings.resetAll).toHaveBeenCalledTimes(1)
  })

  it('names the wallet connections as written down to be forgotten later, not as failed, while the file that holds them could not be read', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-clear-connections-'))
    try {
      mkdirSync(join(dir, CONNECTIONS_FILE))
      const connections = createConnections({ dir, triage: createTriageStore({ log: () => {} }), log: () => {} })
      connections.connected('https://site.example', ['ETH_0_1'], 'level-4')
      const { deps } = setup()
      vi.spyOn(console, 'error').mockImplementation(() => {})
      expect(await clearBrowsingData({ ...NOTHING, siteSettings: true }, { ...deps, forgetCodeGrants: async () => {}, forgetWalletConnections: () => { connections.forgetAllSites() } })).toEqual({ ok: false, failed: [], owed: ['walletConnections'] })
      expect(connections.list()).toHaveLength(0)
      expect(readdirSync(dir)).toContain('connections-owed.json')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('names the Account (specific) grants as written down to be forgotten later, not as failed, while the file that holds them cannot be used', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-clear-grants-'))
    try {
      mkdirSync(join(dir, 'integrations'))
      writeFileSync(join(dir, 'integrations', 'account-specific.json'), '{"version":9,"grants":[]}')
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      vi.spyOn(console, 'error').mockImplementation(() => {})
      const grants = createAccountSpecificGrants(join(dir, 'integrations', 'account-specific.json'))
      const { deps, siteSettings } = setup()

      const result = await clearBrowsingData({ ...NOTHING, siteSettings: true }, { ...deps, forgetCodeGrants: async () => {}, forgetAccountSpecificGrants: () => { grants.forgetAll() } })

      expect(result).toEqual({ ok: false, failed: [], owed: ['accountSpecificGrants'] })
      expect(readdirSync(join(dir, 'integrations'))).toContain('account-specific-owed.json')
      expect(siteSettings.resetAll).toHaveBeenCalledTimes(1)
    } finally {
      vi.restoreAllMocks()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('names the Account (specific) grants as failed when the forget could not be written down either', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-clear-grants-'))
    try {
      mkdirSync(join(dir, 'integrations', 'account-specific-owed.json'), { recursive: true })
      writeFileSync(join(dir, 'integrations', 'account-specific.json'), '{"version":9,"grants":[]}')
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      vi.spyOn(console, 'error').mockImplementation(() => {})
      const grants = createAccountSpecificGrants(join(dir, 'integrations', 'account-specific.json'))
      const { deps } = setup()

      const result = await clearBrowsingData({ ...NOTHING, siteSettings: true }, { ...deps, forgetCodeGrants: async () => {}, forgetAccountSpecificGrants: () => { grants.forgetAll() } })

      expect(result).toEqual({ ok: false, failed: ['accountSpecificGrants'] })
    } finally {
      vi.restoreAllMocks()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('names a step as owed, not failed, when it wrote what it was to forget down for later, and still clears the rest', async () => {
    const { deps, siteSettings } = setup()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const owed = Object.assign(new Error('written down'), { owed: true })
    const forgetLoadChoices = vi.fn(() => { throw owed })
    const forgetWalletConnections = vi.fn(() => { throw owed })

    expect(await clearBrowsingData({ ...NOTHING, siteSettings: true }, { ...deps, forgetCodeGrants: async () => {}, forgetLoadChoices, forgetWalletConnections, walletConnectionsBlocked: () => true })).toEqual({ ok: false, failed: [], owed: ['loadChoices', 'walletConnections'] })

    expect(siteSettings.resetAll).toHaveBeenCalledTimes(1)
  })

  it('names a step that failed and a step that was written down in one result', async () => {
    const { deps } = setup()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const forgetKeptVersions = vi.fn(() => { throw new Error('locked') })
    const forgetWalletConnections = vi.fn(() => { throw Object.assign(new Error('written down'), { owed: true }) })

    expect(await clearBrowsingData({ ...NOTHING, siteSettings: true }, { ...deps, forgetCodeGrants: async () => {}, forgetKeptVersions, forgetWalletConnections })).toEqual({ ok: false, failed: ['keptVersions'], owed: ['walletConnections'] })
  })

  it('does not call an error owed unless it says so', async () => {
    const { deps } = setup()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const forgetWalletConnections = vi.fn(() => { throw Object.assign(new Error('locked'), { owed: 'yes' }) })

    expect(await clearBrowsingData({ ...NOTHING, siteSettings: true }, { ...deps, forgetCodeGrants: async () => {}, forgetWalletConnections })).toEqual({ ok: false, failed: ['walletConnections'] })
  })

  it('names a clear that finished but left a forget owed or a list it cannot read by that cause, apart from one that failed', async () => {
    const { deps } = setup()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const stuck = (): never => { throw Object.assign(new Error('still owes'), { stuck: true }) }

    expect(await clearBrowsingData({ ...NOTHING, siteSettings: true }, { ...deps, forgetLoadChoices: stuck })).toEqual({ ok: false, failed: ['loadChoicesStuck'] })
    expect(await clearBrowsingData({ ...NOTHING, siteSettings: true }, { ...deps, forgetOnTheFly: stuck })).toEqual({ ok: false, failed: ['onTheFlyStuck'] })
    expect(await clearBrowsingData({ ...NOTHING, siteSettings: true }, { ...deps, forgetLoadChoices: () => { throw new Error('locked') } })).toEqual({ ok: false, failed: ['loadChoices'] })
    expect(await clearBrowsingData({ ...NOTHING, siteSettings: true }, { ...deps, forgetLoadChoices: () => { throw Object.assign(new Error('locked'), { stuck: 'yes' }) } })).toEqual({ ok: false, failed: ['loadChoices'] })
  })

  it('names the unread file of connections as the cause, not the wallet connections as such, when the wallet says it could not read it', async () => {
    const { deps } = setup()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const failing = { ...deps, forgetCodeGrants: async () => {}, forgetWalletConnections: () => { throw new Error('the site connections could not be read, so nothing was forgotten') } }
    expect(await clearBrowsingData({ ...NOTHING, siteSettings: true }, { ...failing, walletConnectionsBlocked: () => true })).toEqual({ ok: false, failed: ['walletConnectionsBlocked'] })
    expect(await clearBrowsingData({ ...NOTHING, siteSettings: true }, { ...failing, walletConnectionsBlocked: () => false })).toEqual({ ok: false, failed: ['walletConnections'] })
  })

  it('forgets the sites opened in tunnels, which the mirror of sign-ins lists, with any history that is cleared and with nothing else', async () => {
    const forgetMirroredSites = vi.fn(async () => {})
    const { deps } = setup()
    const withMirror = { ...deps, forgetMirroredSites }
    await clearBrowsingData({ ...NOTHING, siteData: true, cache: true, zoomLevels: true, siteSettings: true, appData: true }, withMirror)
    expect(forgetMirroredSites).not.toHaveBeenCalled()
    await clearBrowsingData({ ...NOTHING, history: 'hour' }, withMirror)
    expect(forgetMirroredSites, 'the list carries no times, so a part of history takes all of it').toHaveBeenCalledTimes(1)
    await clearBrowsingData({ ...NOTHING, history: 'all' }, withMirror)
    expect(forgetMirroredSites).toHaveBeenCalledTimes(2)
  })

  it('reports the tunnel sign-ins when forgetting the sites fails, and still clears the rest', async () => {
    const { deps, history } = setup()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const forgetMirroredSites = vi.fn(async () => { throw new Error('locked') })
    expect(await clearBrowsingData({ ...NOTHING, history: 'all' }, { ...deps, forgetMirroredSites })).toEqual({ ok: false, failed: ['tunnelSignIns'] })
    expect(history.clear).toHaveBeenCalledTimes(1)
  })

  it('reports the node\'s data when forgetting it fails, and still clears the rest', async () => {
    const { deps, history } = setup()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const forgetNodeData = vi.fn(async () => { throw new Error('locked') })
    expect(await clearBrowsingData({ ...NOTHING, history: 'all' }, { ...deps, forgetNodeData })).toEqual({ ok: false, failed: ['nodeData'] })
    expect(history.clear).toHaveBeenCalledTimes(1)
  })

  it('reports the name schemes when forgetting them fails, and still clears the rest', async () => {
    const { deps, history, forgetNameSchemes } = setup()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    forgetNameSchemes.mockRejectedValueOnce(new Error('read-only profile'))
    expect(await clearBrowsingData({ ...NOTHING, history: 'all' }, deps)).toEqual({ ok: false, failed: ['nameSchemes'] })
    expect(history.clear).toHaveBeenCalledTimes(1)
  })

  it('clears site data and the cache of ordinary websites only, and each on its own', async () => {
    const { deps, websites, app } = setup()
    await clearBrowsingData({ ...NOTHING, siteData: true }, deps)
    expect(websites.clearData).toHaveBeenCalledTimes(1)
    expect(websites.clearData.mock.calls[0]?.[0]).toEqual({ dataTypes: expect.arrayContaining(['cookies', 'localStorage', 'indexedDB']) })
    expect(websites.clearData.mock.calls[0]?.[0].dataTypes).not.toContain('cache')
    // What sites keep through the Cache API goes with them; the HTTP cache stays its own choice.
    expect(websites.clearStorageData).toHaveBeenCalledWith({ storages: ['cachestorage'] })

    await clearBrowsingData({ ...NOTHING, cache: true }, deps)
    expect(websites.clearData).toHaveBeenLastCalledWith({ dataTypes: ['cache'] })
    expect(app.clearData).not.toHaveBeenCalled()
  })

  it('clears every local-files session with site data and with the cache, and not otherwise', async () => {
    const { deps } = setup()
    const shared = { clearData: vi.fn(async () => {}), clearStorageData: vi.fn(async () => {}), cookies: { get: async () => [], remove: async () => {}, set: async () => {}, flushStore: async () => {} } }
    const own = { clearData: vi.fn(async () => {}), clearStorageData: vi.fn(async () => {}), cookies: { get: async () => [], remove: async () => {}, set: async () => {}, flushStore: async () => {} } }
    const withLocal = { ...deps, localFiles: () => [shared, own] }

    await clearBrowsingData({ ...NOTHING, history: 'all', zoomLevels: true }, withLocal)
    expect(shared.clearData).not.toHaveBeenCalled()

    await clearBrowsingData({ ...NOTHING, siteData: true }, withLocal)
    for (const local of [shared, own]) {
      expect((local.clearData.mock.calls as unknown[][])[0]?.[0]).toEqual({ dataTypes: expect.arrayContaining(['cookies', 'localStorage', 'indexedDB']) })
      expect(local.clearStorageData).toHaveBeenCalledWith({ storages: ['cachestorage'] })
    }

    await clearBrowsingData({ ...NOTHING, cache: true }, withLocal)
    for (const local of [shared, own]) expect(local.clearData).toHaveBeenLastCalledWith({ dataTypes: ['cache'] })
  })

  it('clears the session of its own each tunnelled website keeps, with the other website data and the cache, and not for history alone', async () => {
    const { deps } = setup()
    const site = { clearData: vi.fn(async () => {}), clearStorageData: vi.fn(async () => {}), cookies: { get: async () => [], remove: async () => {}, set: async () => {}, flushStore: async () => {} } }
    const withSites = { ...deps, siteSessions: () => [site] }

    await clearBrowsingData({ ...NOTHING, history: 'all' }, withSites)
    expect(site.clearData).not.toHaveBeenCalled()

    await clearBrowsingData({ ...NOTHING, siteData: true }, withSites)
    expect((site.clearData.mock.calls as unknown[][])[0]?.[0]).toEqual({ dataTypes: expect.arrayContaining(['cookies', 'localStorage', 'indexedDB']) })
    expect(site.clearStorageData).toHaveBeenCalledWith({ storages: ['cachestorage'] })

    await clearBrowsingData({ ...NOTHING, cache: true }, withSites)
    expect(site.clearData).toHaveBeenLastCalledWith({ dataTypes: ['cache'] })
  })

  it('clears an app\'s storage only when asked for by name', async () => {
    const { deps, app, websites } = setup()
    await clearBrowsingData({ ...NOTHING, appData: true }, deps)
    expect(app.clearData).toHaveBeenCalledTimes(2)
    expect(websites.clearData).not.toHaveBeenCalled()
  })

  it('forgets every app\'s notification answer with the apps\' data, and only then', async () => {
    const { deps } = setup()
    const forgetAppAnswers = vi.fn(async () => {})
    await clearBrowsingData({ ...NOTHING, siteData: true, cache: true, history: 'all' }, { ...deps, forgetAppAnswers })
    expect(forgetAppAnswers).not.toHaveBeenCalled()
    await clearBrowsingData({ ...NOTHING, appData: true }, { ...deps, forgetAppAnswers })
    expect(forgetAppAnswers).toHaveBeenCalledTimes(1)
  })

  describe('an allowed app that runs where websites run', () => {
    const KEPT = 'https://kept.eth'
    const OTHER = 'https://other.eth'

    it('keeps its data when cookies and site data are cleared, in the shared session and in a profile\'s, and clears the other websites\'', async () => {
      const { deps, websites } = setup()
      const profile = { clearData: vi.fn(async () => {}), clearStorageData: vi.fn(async () => {}), cookies: { get: async () => [], remove: async () => {}, set: async () => {}, flushStore: async () => {} } }
      const withApps = { ...deps, appOrigins: () => [KEPT, OTHER], siteSessions: () => [profile] }
      await clearBrowsingData({ ...NOTHING, siteData: true }, withApps)
      for (const where of [websites, profile]) {
        expect((where.clearData.mock.calls as unknown[][])[0]?.[0]).toEqual({ dataTypes: expect.arrayContaining(['cookies', 'localStorage', 'indexedDB']), excludeOrigins: [KEPT, OTHER] })
      }
    })

    it('spares only the app hosts\' own cookies: a sibling\'s goes with site data and stays with app data', async () => {
      const { deps } = setup()
      let stored = ['kept.eth', 'sub.kept.eth', 'unrelated.example']
      const cookies = {
        get: async (filter: { url?: string }) => stored.filter((domain) => filter.url === undefined || new URL(filter.url).hostname === domain).map((domain) => ({ name: 'a', domain })),
        remove: async (url: string) => { stored = stored.filter((domain) => domain !== new URL(url).hostname) },
        set: async () => {},
        flushStore: async () => {}
      }
      const where = { clearData: vi.fn(async () => {}), clearStorageData: vi.fn(async () => {}), cookies }
      const withApps = { ...deps, websites: where as never, appOrigins: () => [KEPT] }
      await clearBrowsingData({ ...NOTHING, siteData: true }, withApps)
      expect(stored).toEqual(['kept.eth'])
      stored = ['kept.eth', 'sub.kept.eth']
      await clearBrowsingData({ ...NOTHING, appData: true }, withApps)
      expect(stored).toEqual(['sub.kept.eth'])
    })

    it('forgets which sites had storage in a profile only once the profiles were cleared, sparing the apps', async () => {
      const { deps, websites } = setup()
      const forgetSiteRecords = vi.fn()
      const withRecords = { ...deps, forgetSiteRecords, appOrigins: () => [KEPT] }
      await clearBrowsingData({ ...NOTHING, cache: true, history: 'all', appData: true }, withRecords)
      expect(forgetSiteRecords).not.toHaveBeenCalled()
      websites.clearData.mockRejectedValueOnce(new Error('busy'))
      await clearBrowsingData({ ...NOTHING, siteData: true }, withRecords)
      expect(forgetSiteRecords).not.toHaveBeenCalled()
      await clearBrowsingData({ ...NOTHING, siteData: true }, withRecords)
      expect(forgetSiteRecords).toHaveBeenCalledWith(new Set([KEPT]))
    })

    it('clears the sessions of shown pages: every one with app data, an allowed website\'s with site data', async () => {
      const { deps } = setup()
      const shown = { clearData: vi.fn(async () => {}), clearStorageData: vi.fn(async () => {}) }
      const shownSessions = vi.fn(() => [shown])
      const withShown = { ...deps, shownSessions, appOrigins: () => [KEPT] }
      await clearBrowsingData({ ...NOTHING, siteData: true }, withShown)
      expect(shownSessions).toHaveBeenLastCalledWith([KEPT])
      expect((shown.clearData.mock.calls as unknown[][])[0]?.[0]).toEqual({ dataTypes: expect.arrayContaining(['cookies', 'localStorage']) })
      await clearBrowsingData({ ...NOTHING, appData: true }, withShown)
      expect(shownSessions).toHaveBeenLastCalledWith()
      expect(shown.clearData).toHaveBeenLastCalledWith()
      shown.clearData.mockClear()
      await clearBrowsingData({ ...NOTHING, history: 'all' }, withShown)
      expect(shown.clearData).not.toHaveBeenCalled()
    })

    it('asks for no exclusion while no app runs there', async () => {
      const { deps, websites } = setup()
      await clearBrowsingData({ ...NOTHING, siteData: true }, { ...deps, appOrigins: () => [] })
      expect((websites.clearData.mock.calls as unknown[][])[0]?.[0]).not.toHaveProperty('excludeOrigins')
    })

    it('does not clear the cache of local files with an exclusion, which no app runs in', async () => {
      const { deps } = setup()
      const local = { clearData: vi.fn(async () => {}), clearStorageData: vi.fn(async () => {}), cookies: { get: async () => [], remove: async () => {}, set: async () => {}, flushStore: async () => {} } }
      await clearBrowsingData({ ...NOTHING, siteData: true }, { ...deps, appOrigins: () => [KEPT], localFiles: () => [local] })
      expect((local.clearData.mock.calls as unknown[][])[0]?.[0]).not.toHaveProperty('excludeOrigins')
    })

    it('has its data cleared by the data of Web3sites kept offline, in the shared session and in a profile\'s, and by nothing else', async () => {
      const { deps, websites, app } = setup()
      const profile = { clearData: vi.fn(async () => {}), clearStorageData: vi.fn(async () => {}), cookies: { get: async () => [], remove: async () => {}, set: async () => {}, flushStore: async () => {} } }
      const withApps = { ...deps, appOrigins: () => [KEPT, OTHER], siteSessions: () => [profile] }
      await clearBrowsingData({ ...NOTHING, appData: true }, withApps)
      expect(app.clearData).toHaveBeenCalledTimes(2)
      for (const where of [websites, profile]) {
        expect(where.clearData).toHaveBeenCalledWith({ origins: [KEPT, OTHER], dataTypes: expect.not.arrayContaining(['cookies']) })
        expect(where.clearStorageData.mock.calls).toEqual([[{ origin: KEPT, storages: ['cachestorage'] }], [{ origin: OTHER, storages: ['cachestorage'] }]])
      }
      await clearBrowsingData({ ...NOTHING, history: 'all', cache: true, zoomLevels: true }, withApps)
      expect(websites.clearData).toHaveBeenCalledTimes(2)
    })

    it('says appData failed when its data could not be cleared, and still clears the rest', async () => {
      const { deps, websites, zoom } = setup()
      websites.clearData.mockRejectedValueOnce(new Error('storage busy'))
      const result = await clearBrowsingData({ ...NOTHING, appData: true, zoomLevels: true }, { ...deps, appOrigins: () => [KEPT] })
      expect(result).toEqual({ ok: false, failed: ['appData'] })
      expect(zoom.clear).toHaveBeenCalled()
    })
  })

  it('forgets the saved zoom levels', async () => {
    const { deps, zoom } = setup()
    await clearBrowsingData({ ...NOTHING, zoomLevels: true }, deps)
    expect(zoom.clear).toHaveBeenCalledTimes(1)
  })

  it('forgets what each site was allowed or blocked, and only when asked', async () => {
    const { deps, siteSettings, websites } = setup()
    await clearBrowsingData({ ...NOTHING, siteSettings: true }, deps)
    expect(siteSettings.resetAll).toHaveBeenCalledTimes(1)
    expect(websites.clearData).not.toHaveBeenCalled()
  })

  it('forgets the closed first-visit questions with all history, and says so when that failed', async () => {
    const { deps } = setup()
    const forgetDeclinedApps = vi.fn()
    await clearBrowsingData({ ...NOTHING, history: 'day' }, { ...deps, forgetDeclinedApps })
    expect(forgetDeclinedApps).not.toHaveBeenCalled()
    await clearBrowsingData({ ...NOTHING, history: 'all' }, { ...deps, forgetDeclinedApps })
    expect(forgetDeclinedApps).toHaveBeenCalledTimes(1)
    forgetDeclinedApps.mockImplementation(() => { throw new Error('disk') })
    expect(await clearBrowsingData({ ...NOTHING, history: 'all' }, { ...deps, forgetDeclinedApps })).toEqual({ ok: false, failed: ['declinedApps'] })
  })

  it('says siteSettings failed when forgetting threw, and still clears the rest', async () => {
    const { deps, siteSettings, zoom } = setup()
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    siteSettings.resetAll.mockImplementation(() => { throw new Error('disk') })
    const result = await clearBrowsingData({ ...NOTHING, siteSettings: true, zoomLevels: true }, deps)
    error.mockRestore()
    expect(result).toEqual({ ok: false, failed: ['siteSettings'] })
    expect(zoom.clear).toHaveBeenCalledTimes(1)
  })

  it('goes on after one part fails, and says which did', async () => {
    const { deps, websites, history } = setup()
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    websites.clearData.mockRejectedValueOnce(new Error('disk'))

    const result = await clearBrowsingData({ ...NOTHING, history: 'all', siteData: true, cache: true }, deps)

    error.mockRestore()
    expect(result).toEqual({ ok: false, failed: ['siteData'] })
    expect(history.clear).toHaveBeenCalledTimes(1)
    expect(websites.clearData).toHaveBeenCalledTimes(2)
  })
})

describe('parseClearRequest', () => {
  it('reads a well-formed request', () => {
    expect(parseClearRequest({ ...NOTHING, history: 'week', cache: true })).toEqual({ ...NOTHING, history: 'week', cache: true })
  })

  it('refuses anything else, and drops fields it does not know', () => {
    expect(parseClearRequest(null)).toBeNull()
    expect(parseClearRequest('all')).toBeNull()
    expect(parseClearRequest({ ...NOTHING, history: 'year' })).toBeNull()
    expect(parseClearRequest({ ...NOTHING, cache: 'yes' })).toBeNull()
    const { appData: _dropped, ...missing } = NOTHING
    expect(parseClearRequest(missing)).toBeNull()
    const { siteSettings: _dropped2, ...noSiteSettings } = NOTHING
    expect(parseClearRequest(noSiteSettings)).toBeNull()
    expect(parseClearRequest({ ...NOTHING, everything: true })).toEqual(NOTHING)
  })
})

describe('clearing history and the crash records', () => {
  it('takes the page addresses of the cleared time out of them, and only when history is cleared', async () => {
    const { deps } = setup()
    const forgetCrashPages = vi.fn()
    await clearBrowsingData({ ...NOTHING, cache: true }, { ...deps, forgetCrashPages })
    expect(forgetCrashPages).not.toHaveBeenCalled()
    await clearBrowsingData({ ...NOTHING, history: 'all' }, { ...deps, forgetCrashPages })
    await clearBrowsingData({ ...NOTHING, history: 'hour' }, { ...deps, forgetCrashPages })
    expect(forgetCrashPages.mock.calls).toEqual([[0], [deps.now() - 3_600_000]])
  })
})
