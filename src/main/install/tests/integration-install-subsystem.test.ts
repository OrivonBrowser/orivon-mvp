import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { App } from 'electron'
import { appDataRoot } from '../../../broker/grants/origin-hash.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { createAccountSpecificGrants } from '../../wallet/account-specific-grant.js'
import { createConnections } from '../../wallet/connections.js'
import { createTriageStore } from '../../wallet/triage-store.js'

// Everything the subsystem reaches is replaced by a stub that does nothing, except the registry that publishes what it builds and the store of the
// releases owed: the subject is what the subsystem gives the install, and when it asks it to release what a site is owed.
const built = vi.hoisted(() => ({
  deps: undefined as undefined | Record<string, unknown>,
  calls: [] as string[],
  callInternal: vi.fn(),
  // What the build lists to add at the first start: the packets (each with its package name's folder) and the vendored sites.
  listed: { packets: [], sites: [] } as { packets: Array<{ site: { folder: string, address: string } }>, sites: Array<{ site: { folder: string, address: string } }> },
  // What the wallet subsystem started, once it has: the install reads it when a removal asks, since the wallet starts after it.
  wallet: undefined as undefined | Record<string, unknown>,
  // The `package` blocks the packets' reading gives, which the records of the packages the build carries are completed from.
  blocks: [] as unknown[],
  // The mark the first pass waits for, settled unless a test holds it back, and the marks the subsystem made.
  shown: Promise.resolve() as Promise<void>,
  marks: [] as string[]
}))

vi.mock('../../startup/startup-marks-runner.js', () => ({ markStartup: (name: string) => { built.marks.push(name) }, whenMarked: async (name: string) => { built.marks.push(`waited for ${name}`); await built.shown } }))

vi.mock('electron', () => ({ session: { defaultSession: { webRequest: { onHeadersReceived: vi.fn(), onBeforeRequest: vi.fn(), onBeforeSendHeaders: vi.fn() } } } }))
vi.mock('../../shell/question/ask-question.js', () => ({ askQuestion: vi.fn() }))
vi.mock('../../dev/dev-integration-install.js', () => ({ installIntegrationHostSeam: vi.fn(), testBuildInvokeFor: vi.fn() }))
vi.mock('../../dev/eth-resolver.js', () => ({ isDevEthName: vi.fn() }))
vi.mock('../../browsing/score-provider-client.js', () => ({ netFetchJson: vi.fn() }))
vi.mock('../../consent/ask-caller.js', () => ({ askCaller: vi.fn() }))
vi.mock('../../integration-host/installed-host-spec.js', () => ({ addedLibraries: vi.fn() }))
vi.mock('../../integration-host/node-hosting.js', () => ({ createNodeHosting: vi.fn(() => ({})) }))
vi.mock('../../integrations/integration-bundles.js', () => ({ bundlesNamedBy: vi.fn(), createIntegrationBundles: vi.fn(() => ({ settle: async () => {}, prune: async () => {} })) }))
vi.mock('../../integrations/publisher-reader.js', () => ({ createPublisherReader: vi.fn(() => ({})) }))
vi.mock('../../preinstalled/listed.js', () => ({
  carriedPacketsOf: () => () => false,
  listedSites: () => built.listed,
  addsOf: (packets: typeof built.listed.packets) => packets.map((each) => ({ origin: `https://${each.site.folder}.orivon.eth`, ids: [`${each.site.folder}-id`] })),
  readListed: async () => ({ declarations: [], look: { names: [], marks: [] }, blocks: built.blocks }),
  rowCarriesOf: () => [],
  builtInCarriesOf: () => [],
  pairedNamesOf: (packets: typeof built.listed.packets) => (name: string, origin: string) => packets.some((each) => name === `orivon.${each.site.folder}` && origin === `https://${each.site.folder}.orivon.eth`),
  isOfferedOnly: () => false,
  shelfPackagesOf: (packets: typeof built.listed.packets, added: (origin: string) => boolean) => packets.map((each) => ({ name: `orivon.${each.site.folder}`, origin: `https://${each.site.folder}.orivon.eth` })).filter(({ origin }) => added(origin))
}))
vi.mock('../../preinstalled/start.js', () => ({ startPreinstalls: vi.fn(async () => []), retryPreinstalls: vi.fn(async () => []) }))
vi.mock('../../preinstalled/carried-block.js', () => ({ completeCarried: vi.fn(() => []) }))
vi.mock('../../integrations/restore-standards.js', () => ({ restoreInstalledStandards: vi.fn(async () => { built.calls.push('standards restored'); return [] }) }))
vi.mock('../../newtab/widget-entries.js', () => ({ createWidgetAdder: vi.fn(() => ({})) }))
vi.mock('../../standards/hosted-providers.js', () => ({ hostedProvidersOf: vi.fn(() => ({ hub: 'the hub of the standards' })) }))
vi.mock('../../verifier/verifier-subsystem.js', () => ({ forgetCodeFiles: vi.fn(), verifierDnslinkValues: vi.fn(), verifierCodePartition: vi.fn(), verifierSiteId: vi.fn(), hostedSiteIds: { owed: vi.fn(() => []), settled: vi.fn(), onEnded: vi.fn(), released: vi.fn(), endOwn: vi.fn() }, verifierStore: vi.fn(), idleHost: vi.fn() }))
vi.mock('../../standards/decoder-host/decoder-host-launch.js', () => ({ createDecoderHost: vi.fn() }))
vi.mock('../../standards/decoder-runner.js', () => ({ createDecoderRunner: vi.fn() }))
vi.mock('../../../protocols/address.js', async (importOriginal) => ({ ...await importOriginal<typeof import('../../../protocols/address.js')>(), ADDRESSES: { routedSuffixes: () => [] } }))
vi.mock('../../../loader/electron/fetch.js', () => ({ electronFetch: vi.fn() }))
vi.mock('../../../loader/electron/resolve.js', () => ({ electronResolveHost: vi.fn() }))
vi.mock('../../verifier/test-seam.js', () => ({ firstLookDelayMs: (ms: number) => ms, updateWatchMs: () => undefined }))
vi.mock('../dialog-caller.js', () => ({ dialogCallerFor: vi.fn() }))
vi.mock('../site-extensions.js', () => ({ siteExtensionsOf: vi.fn() }))
vi.mock('../integration-install-test-hook.js', () => ({ installIntegrationInstallTestHook: vi.fn() }))
vi.mock('../update-watch.js', () => ({ INTEGRATION_CHECK_MS: 1, startUpdateWatch: vi.fn() }))
vi.mock('../../wallet/wallet-subsystem.js', () => ({ walletServices: () => built.wallet }))
vi.mock('../../wallet/crypto-replace-seat.js', () => ({ seatedCryptoReplace: vi.fn() }))
vi.mock('../../integrations/integration-install.js', () => ({
  createIntegrationInstall: vi.fn((deps: Record<string, unknown>) => {
    built.deps = deps
    return { releaseLeftovers: async () => { built.calls.push('leftovers released'); return [] } }
  })
}))

const { integrationInstallSubsystem } = await import('../integration-install-subsystem.js')
const { PENDING_RESOLVERS } = await import('../../verifier/pending-resolvers.js')
const { createSubsystemContext, publishBroker, publishIntegrationHost, publishIntegrations, publishLoader, publishStandards } = await import('../../registry.js')
const { RELEASES_OWED_FILE } = await import('../../integrations/releases-owed.js')
const { unpackedSlot } = await import('../../unpacked/registry-unpacked.js')
const { startUpdateWatch } = await import('../update-watch.js')
const { slugOf, unpackedOrigin } = await import('../../../integrations/unpacked-origin.js')

const folders: string[] = []
const startedContexts: Array<ReturnType<typeof createSubsystemContext>> = []
afterEach(async () => {
  // A pass left running would take the mocks of the next test.
  await Promise.all(startedContexts.splice(0).map(async (ctx) => { await ctx.integrationInstall?.firstPass }))
  await new Promise((resolve) => setTimeout(resolve, 0))
  built.shown = Promise.resolve()
  built.marks.length = 0
})
afterEach(() => { built.deps = undefined; built.calls.length = 0; built.blocks = []; built.listed = { packets: [], sites: [] }; for (const made of folders.splice(0)) rmSync(made, { recursive: true, force: true }) })

// The registry holds no row unless a test gives it some; the broker answers `registerApp` as the real one does, with nothing. The listeners the start gave the standards registry are kept.
const watching: unknown[] = []
function started (privateSession: boolean, installed: { rows?: unknown[], registerApp?: unknown, service?: unknown, grants?: unknown[] } = {}) {
  const userData = mkdtempSync(join(tmpdir(), 'orivon-subsystem-'))
  folders.push(userData)
  watching.length = 0
  const ctx = createSubsystemContext({ getPath: () => userData } as unknown as App, privateSession)
  publishIntegrations(ctx, (installed.service ?? { entries: () => installed.rows ?? [], grants: { list: () => installed.grants ?? [], get: () => ({ version: '1.2.3' }), put: () => { built.calls.push('grant written') } } }) as never)
  publishLoader(ctx, {} as never)
  publishStandards(ctx, { view: {}, registry: { onChange: (listener: unknown) => { watching.push(listener); return () => {} } }, router: { callInternal: built.callInternal } } as never)
  publishBroker(ctx, { registerApp: installed.registerApp ?? (async () => {}) } as never)
  startedContexts.push(ctx)
  return { ctx, userData }
}

/** Runs the hook and waits for what it starts beside the window: the installed integrations put back, and what follows them in the same tick. */
async function putBackWith (ctx: ReturnType<typeof createSubsystemContext>): Promise<void> {
  await integrationInstallSubsystem.afterReady?.(ctx)
  await ctx.integrationInstall?.putBack
  await new Promise((resolve) => setTimeout(resolve, 0))
}

describe('the integration install subsystem', () => {
  it('puts the standards back, writes no grant of its own at a start, and asks the install to release what sites are owed once it is published, and never before', async () => {
    const { ctx } = started(false)
    const publishedAtRelease: boolean[] = []
    const { createIntegrationInstall } = await import('../../integrations/integration-install.js')
    vi.mocked(createIntegrationInstall).mockImplementationOnce(((deps: Record<string, unknown>) => {
      built.deps = deps
      return { releaseLeftovers: async () => { publishedAtRelease.push(ctx.integrationInstall !== undefined); built.calls.push('leftovers released'); return [] } }
    }) as never)
    await putBackWith(ctx)
    expect(built.calls).toEqual(['standards restored', 'leftovers released'])
    expect(publishedAtRelease).toEqual([true])
    // A standard installed or removed during the run has the rules read again: the start listens to the registry once.
    expect(watching).toHaveLength(1)
  })

  it.each([[true, false], [false, true]])('says the files of a site that were not settled with its address only outside a private session (private %s)', async (privateSession, named) => {
    const { createIntegrationBundles } = await import('../../integrations/integration-bundles.js')
    vi.mocked(createIntegrationBundles).mockReturnValueOnce({ settle: async () => { throw new Error('https://site.example/files was unreachable') }, prune: async () => {} } as never)
    const warned: string[] = []
    vi.spyOn(console, 'warn').mockImplementation((...parts: unknown[]) => { warned.push(parts.map(String).join(' ')) })
    try {
      const { ctx } = started(privateSession, { grants: [{ origin: 'https://site.example' }] })
      await putBackWith(ctx)
    } finally {
      vi.restoreAllMocks()
    }
    const line = warned.find((each) => each.includes('were not settled')) ?? ''
    expect(line).not.toBe('')
    expect(line.includes('site.example')).toBe(named)
  })

  it('tests the nodes of the packages it adds through the hub of the standards, asked for when a node starts and made then, with the wiring the standards would have made it with, if the rest of the start has not made it', async () => {
    const { ctx } = started(false)
    await integrationInstallSubsystem.afterReady?.(ctx)
    const { createNodeHosting } = await import('../../integration-host/node-hosting.js')
    const { hostedProvidersOf } = await import('../../standards/hosted-providers.js')
    const hosting = vi.mocked(createNodeHosting).mock.calls.at(-1)?.[0]
    expect(hostedProvidersOf).not.toHaveBeenCalled()
    expect(hosting?.hub()).toBe('the hub of the standards')
    expect(hostedProvidersOf).toHaveBeenCalledWith(ctx, ctx.standards, expect.objectContaining({ partitionOf: expect.any(Function), replaceSalt: expect.any(Function), spacesFile: expect.stringContaining('handed-spaces.json') }))
  })

  it('registers each installed principal that declares capabilities with the broker from its row, once the standards are back and before anything is added', async () => {
    const declaration = { id: 'one', name: 'One', capabilities: { net: { https: { connect: ['a.example:443'] } } } }
    const registerApp = vi.fn(async () => { built.calls.push('principal registered') })
    const rows = [
      { id: 'https://site.example#one', principal: 'https://site.example#one', origin: 'https://site.example', builtIn: false, declaration },
      { id: 'builtin:two', principal: 'builtin:two', origin: 'https://site.example', builtIn: true, declaration }
    ]
    const { ctx } = started(false, { rows, registerApp })
    await putBackWith(ctx)
    expect(registerApp).toHaveBeenCalledTimes(1)
    expect(registerApp).toHaveBeenCalledWith('https://site.example#one', expect.objectContaining({ id: 'one', version: '1.2.3', capabilities: declaration.capabilities }))
    expect(built.calls).toEqual(['standards restored', 'principal registered', 'leftovers released'])
  })

  it('publishes the install before the pass that adds the packages, and settles without waiting for that pass', async () => {
    const { ctx } = started(false)
    const { startPreinstalls } = await import('../../preinstalled/start.js')
    built.listed = { packets: [{ site: { folder: 'one', address: 'one.orivon.eth' } }], sites: [{ site: { folder: 'vendored', address: 'vendored.orivon.eth' } }] }
    let finish: () => void = () => {}
    const passes: string[] = []
    vi.mocked(startPreinstalls).mockImplementationOnce((async ({ sites }: { sites: ReadonlyArray<{ site: { folder: string } }> }) => {
      passes.push(`${sites.map((each) => each.site.folder).join(' ')}: install published ${String(ctx.integrationInstall !== undefined)}`)
      return await new Promise<[]>((resolve) => { finish = () => { resolve([]) } })
    }) as never)
    await integrationInstallSubsystem.afterReady?.(ctx)
    expect(ctx.integrationInstall?.firstPass).toBeInstanceOf(Promise)
    await vi.waitFor(() => { expect(passes).toEqual(['one: install published true']) })
    expect(built.marks).toEqual(['waited for windowShown', 'packetsStart'])
    finish()
    await ctx.integrationInstall?.firstPass
    expect(built.marks).toContain('packetsAdded')
  })

  it('begins the pass only when the first window is shown', async () => {
    let show: () => void = () => {}
    built.shown = new Promise<void>((resolve) => { show = resolve })
    const { ctx } = started(false)
    const { startPreinstalls } = await import('../../preinstalled/start.js')
    built.listed = { packets: [{ site: { folder: 'one', address: 'one.orivon.eth' } }], sites: [] }
    vi.mocked(startPreinstalls).mockClear()
    await integrationInstallSubsystem.afterReady?.(ctx)
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(startPreinstalls).not.toHaveBeenCalled()
    expect(built.marks).not.toContain('packetsStart')
    show()
    await ctx.integrationInstall?.firstPass
    expect(startPreinstalls).toHaveBeenCalled()
  })

  it('begins the pass after the cap when no window is shown, and says so', async () => {
    built.shown = new Promise<void>(() => {})
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      const { ctx } = started(false)
      const { startPreinstalls } = await import('../../preinstalled/start.js')
      const { PACKETS_WINDOW_WAIT_MS } = await import('../../preinstalled/launch.js')
      built.listed = { packets: [{ site: { folder: 'one', address: 'one.orivon.eth' } }], sites: [] }
      vi.mocked(startPreinstalls).mockClear()
      await integrationInstallSubsystem.afterReady?.(ctx)
      await vi.advanceTimersByTimeAsync(PACKETS_WINDOW_WAIT_MS - 1)
      expect(startPreinstalls).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1)
      await ctx.integrationInstall?.firstPass
      expect(startPreinstalls).toHaveBeenCalled()
      expect(log).toHaveBeenCalledWith(expect.stringContaining('no window was shown'))
    } finally {
      log.mockRestore()
      vi.useRealTimers()
    }
  })

  it('begins the pass at once when the record lets no packet be tried, though no window is ever shown', async () => {
    built.shown = new Promise<void>(() => {})
    const { ctx, userData } = started(false)
    const { createPreinstallRecord } = await import('../../preinstalled/record.js')
    const record = createPreinstallRecord({ userData })
    record.start('https://one.orivon.eth')
    record.finish('https://one.orivon.eth', 'installed', true)
    built.listed = { packets: [{ site: { folder: 'one', address: 'one.orivon.eth' } }], sites: [] }
    await integrationInstallSubsystem.afterReady?.(ctx)
    await ctx.integrationInstall?.firstPass
    expect(built.marks).not.toContain('waited for windowShown')
    expect(built.marks).toContain('packetsAdded')
  })

  it('waits for no window in a private session, which shows the pass nothing to add', async () => {
    built.shown = new Promise<void>(() => {})
    const { ctx } = started(true)
    await integrationInstallSubsystem.afterReady?.(ctx)
    await ctx.integrationInstall?.firstPass
    expect(built.marks).not.toContain('waited for windowShown')
  })

  it('completes the records of the packages the build carries from the blocks of its own manifests before the pass that adds the packets starts', async () => {
    const { ctx } = started(false)
    const { completeCarried } = await import('../../preinstalled/carried-block.js')
    const { startPreinstalls } = await import('../../preinstalled/start.js')
    built.blocks = [{ name: 'orivon.one', origin: 'https://one.orivon.eth', info: { summary: 'One.' } }]
    const events: string[] = []
    vi.mocked(completeCarried).mockImplementationOnce(((blocks: unknown) => { events.push(`records completed from ${JSON.stringify(blocks)}`); return [] }) as never)
    vi.mocked(startPreinstalls).mockImplementationOnce((async () => { events.push('pass started'); return [] }) as never)
    await integrationInstallSubsystem.afterReady?.(ctx)
    await ctx.integrationInstall?.firstPass
    expect(events).toEqual([`records completed from ${JSON.stringify(built.blocks)}`, 'pass started'])
  })

  it('tries again, in the background after the vendored sites, what the passes left refused, over the packets and the sites together and after each of the waits', async () => {
    const { ctx } = started(false)
    const { startPreinstalls, retryPreinstalls } = await import('../../preinstalled/start.js')
    const { RETRY_WAITS_MS } = await import('../../preinstalled/launch.js')
    built.listed = { packets: [{ site: { folder: 'one', address: 'one.orivon.eth' } }], sites: [{ site: { folder: 'vendored', address: 'vendored.orivon.eth' } }] }
    vi.mocked(retryPreinstalls).mockClear()
    vi.mocked(startPreinstalls).mockResolvedValueOnce([{ origin: 'https://one.orivon.eth', outcome: 'refused-node-not-started' }]).mockResolvedValueOnce([{ origin: 'https://vendored.example', outcome: 'installed' }])
    await integrationInstallSubsystem.afterReady?.(ctx)
    await vi.waitFor(() => { expect(retryPreinstalls).toHaveBeenCalledTimes(1) })
    const [deps, passes, waits] = vi.mocked(retryPreinstalls).mock.calls[0]!
    expect(deps.sites.map((each) => (each as unknown as { site: { folder: string } }).site.folder)).toEqual(['one', 'vendored'])
    expect(passes).toEqual([{ origin: 'https://one.orivon.eth', outcome: 'refused-node-not-started' }, { origin: 'https://vendored.example', outcome: 'installed' }])
    expect(waits).toBe(RETRY_WAITS_MS)
  })

  it('asks for the way that starts no test host for a carried package in the first pass of the packages and in the background rounds, and in no other start', async () => {
    const { ctx } = started(false)
    const { startPreinstalls, retryPreinstalls } = await import('../../preinstalled/start.js')
    built.listed = { packets: [{ site: { folder: 'one', address: 'one.orivon.eth' } }], sites: [{ site: { folder: 'vendored', address: 'vendored.orivon.eth' } }] }
    vi.mocked(retryPreinstalls).mockClear()
    vi.mocked(startPreinstalls).mockClear()
    vi.mocked(startPreinstalls).mockResolvedValueOnce([{ origin: 'https://one.orivon.eth', outcome: 'refused-node-not-started' }]).mockResolvedValueOnce([])
    await integrationInstallSubsystem.afterReady?.(ctx)
    await vi.waitFor(() => { expect(retryPreinstalls).toHaveBeenCalledTimes(1) })
    expect(vi.mocked(startPreinstalls).mock.calls.map(([deps]) => [deps.sites.map((each) => (each as unknown as { site: { folder: string } }).site.folder), deps.testHosts])).toEqual([[['one'], 'not-for-carried'], [['vendored'], undefined]])
    expect(vi.mocked(retryPreinstalls).mock.calls[0]?.[0].testHosts).toBe('not-for-carried')
  })

  it('tells the steps after a pass when the packets\' first pass ends, and again when the round that tries again ends, never before', async () => {
    const { afterPreinstallPass, clearAfterPassSteps } = await import('../../preinstalled/carry-inputs.js')
    const told: string[] = []
    afterPreinstallPass(() => { told.push('a pass ended') })
    try {
      const { ctx } = started(false)
      const { startPreinstalls } = await import('../../preinstalled/start.js')
      built.listed = { packets: [{ site: { folder: 'one', address: 'one.orivon.eth' } }], sites: [] }
      let finish: () => void = () => {}
      vi.mocked(startPreinstalls).mockImplementationOnce((async () => await new Promise<[]>((resolve) => { finish = () => { resolve([]) } })) as never)
      await integrationInstallSubsystem.afterReady?.(ctx)
      await new Promise((resolve) => setTimeout(resolve, 5))
      expect(told).toEqual([])
      finish()
      await vi.waitFor(() => { expect(told).toEqual(['a pass ended', 'a pass ended']) })
    } finally {
      clearAfterPassSteps()
    }
  })

  it.each([[undefined, true], ['on', true], ['off', false]])('tells the pre-install whether the extensions are added from the default profile\'s switch (%s)', async (value, expected) => {
    const { ctx } = started(false)
    const { startPreinstalls } = await import('../../preinstalled/start.js')
    built.listed = { packets: [{ site: { folder: 'one', address: 'one.orivon.eth' } }], sites: [{ site: { folder: 'vendored', address: 'vendored.orivon.eth' } }] }
    const before = process.env['ORIVON_DEFAULT_PROFILE']
    if (value === undefined) delete process.env['ORIVON_DEFAULT_PROFILE']
    else process.env['ORIVON_DEFAULT_PROFILE'] = value
    vi.mocked(startPreinstalls).mockClear()
    try {
      await integrationInstallSubsystem.afterReady?.(ctx)
      await vi.waitFor(() => { expect(vi.mocked(startPreinstalls).mock.calls.length).toBeGreaterThanOrEqual(2) })
      const asked = vi.mocked(startPreinstalls).mock.calls.slice(-2).map(([deps]) => deps.withExtensions)
      expect(asked).toEqual([expected, expected])
    } finally {
      if (before === undefined) delete process.env['ORIVON_DEFAULT_PROFILE']
      else process.env['ORIVON_DEFAULT_PROFILE'] = before
    }
  })

  it('keeps the list of the name resolvers not added when it cannot be made again, never an empty one that would hand their domains to DNS', async () => {
    // A registry that cannot say whether it can be read; the record says the packet was added, so the list asks it.
    const service = { entries: () => [], blockedFiles: () => { throw new Error('the registry threw') }, grants: { list: () => [], get: () => ({ version: '1.2.3' }), put: () => {} } }
    const { ctx, userData } = started(false, { service })
    const origin = 'https://one.orivon.eth'
    const { createPreinstallRecord } = await import('../../preinstalled/record.js')
    const record = createPreinstallRecord({ userData, log: () => {} })
    record.start(origin)
    record.finish(origin, 'installed', true)
    built.listed = { packets: [{ site: { address: 'one.orivon.eth', folder: 'one', ids: ['one-id'], bundleHash: `sha256:${'a'.repeat(64)}`, publisher: { kind: 'fixed' } }, read: undefined, namespaces: ['.eth'] }] as never, sites: [] }
    const last = [{ namespace: '.eth', origin, state: 'refused' as const, reason: 'it could not be installed' }]
    PENDING_RESOLVERS.set(last)
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      await integrationInstallSubsystem.afterReady?.(ctx)
      expect(PENDING_RESOLVERS.packets(), 'the list in force stands').toEqual(last)
      expect(error).toHaveBeenCalledWith(expect.stringContaining('could not be listed'), expect.any(Error))
    } finally {
      error.mockRestore()
      PENDING_RESOLVERS.set([])
    }
  })

  it('goes on when the packages could not be added, and holds the names of the packages only for the origins the build lists them with', async () => {
    const { ctx } = started(false)
    const { startPreinstalls } = await import('../../preinstalled/start.js')
    built.listed = { packets: [{ site: { folder: 'one', address: 'one.orivon.eth' } }], sites: [] }
    vi.mocked(startPreinstalls).mockRejectedValueOnce(new Error('the disk is full'))
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    await integrationInstallSubsystem.afterReady?.(ctx)
    await ctx.integrationInstall?.firstPass
    expect(error).toHaveBeenCalledWith('[preinstalled] the packages this browser carries were not added:', expect.any(Error))
    expect(ctx.integrationInstall).toBeDefined()
    expect(ctx.preinstalledAdds).toEqual([{ origin: 'https://one.orivon.eth', ids: ['one-id'] }])
    error.mockRestore()
    const names = (built.deps?.['packageNames'] ?? {}) as { paired: (name: string, origin: string) => boolean }
    expect(names.paired('orivon.one', 'https://one.orivon.eth')).toBe(true)
    expect(names.paired('orivon.one', 'https://evil.example')).toBe(false)
    expect(names.paired('orivon.two', 'https://one.orivon.eth')).toBe(false)
    // The profile's pre-install record says which of the build's packages were added; this profile's says none.
    expect((built.deps?.['packageNames'] as { listed: () => unknown }).listed()).toEqual([])
  })

  it('gives the install the list of releases owed, kept in the profile, and in a private session one that writes nothing', async () => {
    const normal = started(false)
    await integrationInstallSubsystem.afterReady?.(normal.ctx)
    const owed = built.deps?.['owed'] as { add: (origin: string) => void }
    owed.add('https://a.example')
    expect(existsSync(join(normal.userData, 'integrations', RELEASES_OWED_FILE))).toBe(true)
    const private_ = started(true)
    await integrationInstallSubsystem.afterReady?.(private_.ctx)
    ;(built.deps?.['owed'] as { add: (origin: string) => void }).add('https://a.example')
    expect(existsSync(join(private_.userData, 'integrations', RELEASES_OWED_FILE))).toBe(false)
  })

  it('gives the removal the folder of an integration\'s principal to delete, and no folder of the site that offers it or of another declaration', async () => {
    const { ctx, userData } = started(false)
    await integrationInstallSubsystem.afterReady?.(ctx)
    const site = 'https://site.example'
    const [sol, moon] = [integrationPrincipal(site, 'sol') ?? '', integrationPrincipal(site, 'moon') ?? '']
    for (const key of [sol, moon, site]) mkdirSync(join(appDataRoot(userData, key), 'files'), { recursive: true })
    await (built.deps?.['forgetFiles'] as (principal: string) => Promise<void>)(sol)
    expect(existsSync(appDataRoot(userData, sol))).toBe(false)
    expect(existsSync(appDataRoot(userData, moon))).toBe(true)
    expect(existsSync(appDataRoot(userData, site))).toBe(true)
  })

  it('gives the removal the wallet\'s records of an integration\'s principal to forget, and none of the site\'s or of another declaration\'s; before the wallet starts it forgets nothing', async () => {
    const { ctx } = started(false)
    await integrationInstallSubsystem.afterReady?.(ctx)
    const forgetWallet = built.deps?.['forgetWallet'] as (principal: string, oweIfDown: boolean) => string
    const site = 'https://site.example'
    const [sol, moon] = [integrationPrincipal(site, 'sol') ?? '', integrationPrincipal(site, 'moon') ?? '']
    expect(forgetWallet(sol, false)).toBe('not-running')
    const connections = createConnections({ triage: createTriageStore({ log: () => {} }), log: () => {} })
    const accountSpecific = createAccountSpecificGrants(null)
    for (const principal of [sol, moon, site]) connections.connected(principal, ['ETH_0_1'], 'asked')
    for (const principal of [sol, moon]) accountSpecific.grant({ principal, origin: site, declarationHash: 'a'.repeat(64), account: { entryId: 'builtin:account', accountId: 'a1', label: 'Main' }, duration: 'remembered' })
    built.wallet = { connections, accountSpecific }
    try {
      expect(forgetWallet(sol, true)).toBe('forgotten')
    } finally {
      built.wallet = undefined
    }
    expect(connections.list().map((record) => record.principal).sort()).toEqual([moon, site].sort())
    expect(accountSpecific.all().map((grant) => grant.principal)).toEqual([moon])
  })

  it('has the forget written down for the wallet\'s next start when the wallet is not running and the caller asks for it (a library does not), and writes nothing in a private window', async () => {
    const { ctx, userData } = started(false)
    await integrationInstallSubsystem.afterReady?.(ctx)
    const sol = integrationPrincipal('https://site.example', 'sol') ?? ''
    const forgetWallet = built.deps?.['forgetWallet'] as (principal: string, oweIfDown: boolean) => string
    expect(forgetWallet(sol, false)).toBe('not-running')
    expect(existsSync(join(userData, 'wallet', 'connections-owed.json'))).toBe(false)
    expect(forgetWallet(sol, true)).toBe('owed')
    expect(existsSync(join(userData, 'wallet', 'connections-owed.json'))).toBe(true)
    expect(existsSync(join(userData, 'integrations', 'account-specific-owed.json'))).toBe(true)
    const private_ = started(true)
    await integrationInstallSubsystem.afterReady?.(private_.ctx)
    const privateForget = built.deps?.['forgetWallet'] as (principal: string, oweIfDown: boolean) => string
    expect(privateForget(sol, true)).toBe('not-running')
    expect(existsSync(join(private_.userData, 'wallet', 'connections-owed.json'))).toBe(false)
  })

  it('gives the removal the door that tells the packages a principal ended, which hears the principal and nothing else, and none in a private window', async () => {
    const { lendSiteDeleted } = await import('../../web3site-data/site-deleted-hook.js')
    const heard = vi.fn()
    const takeBack = lendSiteDeleted('integration:https://package.example#node', heard)
    try {
      const { ctx } = started(false)
      await integrationInstallSubsystem.afterReady?.(ctx)
      const sol = integrationPrincipal('https://site.example', 'sol') ?? ''
      ;(built.deps?.['tellEnded'] as (principal: string) => void)(sol)
      expect(heard).toHaveBeenCalledExactlyOnceWith([sol])
      const private_ = started(true)
      await integrationInstallSubsystem.afterReady?.(private_.ctx)
      expect(built.deps?.['tellEnded']).toBeUndefined()
      expect(heard).toHaveBeenCalledTimes(1)
    } finally {
      takeBack()
    }
  })

  it('gives the install a read of the contracts of a name resolver through the router, on behalf of the site and with the answer\'s proof', async () => {
    const { ctx } = started(false)
    await integrationInstallSubsystem.afterReady?.(ctx)
    built.callInternal.mockResolvedValueOnce({ value: Uint8Array.from([0x60, 0x01]), proven: true, block: 7 })
    const chain = built.deps?.['chain'] as { provenRead: (fn: string, args: readonly unknown[], options: Record<string, unknown>) => Promise<{ value: Uint8Array, proven: boolean, block?: number }> }
    const answer = await chain.provenRead('getCode', [`0x${'11'.repeat(20)}`, 'latest'], { caller: 'internal:browser', onBehalfOf: 'https://site.example', signal: new AbortController().signal, deadlineMs: 1000 })
    expect(built.callInternal).toHaveBeenCalledWith('internal:browser', 'ETH_NET_0_1_READONLY', 'getCode', [`0x${'11'.repeat(20)}`, 'latest'], expect.objectContaining({ onBehalfOf: 'https://site.example', proof: 'with', signal: expect.any(AbortSignal) }))
    expect(answer).toEqual({ value: Uint8Array.from([0x60, 0x01]), proven: true, block: 7 })
  })

  it('keeps the network out of a folder loaded as an integration, for the update watch and for any look at its updates, and out of no other site', async () => {
    const { ctx } = started(false)
    const { createIntegrationInstall } = await import('../../integrations/integration-install.js')
    vi.mocked(createIntegrationInstall).mockImplementationOnce(((deps: Record<string, unknown>) => {
      built.deps = deps
      return { releaseLeftovers: async () => [], updates: { origins: () => [], check: async () => ({ outcome: 'none' }) } }
    }) as never)
    await integrationInstallSubsystem.afterReady?.(ctx)
    const folder = unpackedOrigin(slugOf('/home/dev/my-names', 'ab'.repeat(32)))
    const extras = built.deps?.['updateExtras'] as { paused: (origin: string, suppliesTunnel: boolean) => boolean }
    const watch = vi.mocked(startUpdateWatch).mock.lastCall?.[0]
    expect(extras.paused(folder, false)).toBe(true)
    expect(watch?.paused?.(folder)).toBe(true)
    expect(extras.paused('https://site.example', false)).toBe(false)
    expect(watch?.paused?.('https://site.example')).toBe(false)
  })

  it('holds the folders loaded as integrations in a window that keeps a profile, and in a private window none', async () => {
    const normal = started(false)
    const private_ = started(true)
    expect(unpackedSlot.get(normal.ctx)).toBeUndefined()
    await integrationInstallSubsystem.afterReady?.(normal.ctx)
    await integrationInstallSubsystem.afterReady?.(private_.ctx)
    expect(unpackedSlot.get(normal.ctx)?.folders()).toEqual([])
    expect(unpackedSlot.get(private_.ctx)).toBeUndefined()
  })
})

// The first window needs nothing of what the installed integrations had, so the hook settles while that is still being put back, and what reads it waits.
describe('the installed integrations are put back beside the first window', () => {
  const site = 'https://site.example'
  const declaration = { id: 'one', name: 'One', capabilities: { net: { https: { connect: ['a.example:443'] } } } }
  const row = { id: `${site}#one`, principal: `${site}#one`, origin: site, builtIn: false, declaration }
  const never = async (): Promise<never> => await new Promise<never>(() => {})
  const settledSoon = async (promise: Promise<unknown>): Promise<boolean> => await Promise.race([promise.then(() => true), new Promise<boolean>((resolve) => { setTimeout(() => { resolve(false) }, 20) })])
  // A put-back that never ends must not be awaited by the file's clean-up.
  const forget = (ctx: ReturnType<typeof createSubsystemContext>): void => { startedContexts.splice(startedContexts.indexOf(ctx), 1) }
  const hosts = () => {
    const held: Array<{ until: Promise<unknown>, what: string }> = []
    return { held, holdStarts: (until: Promise<unknown>, what: string) => { held.push({ until, what }) }, refuseStarts: vi.fn(), end: vi.fn(async () => {}) }
  }

  async function held (ctx: ReturnType<typeof createSubsystemContext>): Promise<void> {
    const host = hosts()
    publishIntegrationHost(ctx, host as never)
    expect(await settledSoon(Promise.resolve(integrationInstallSubsystem.afterReady?.(ctx)))).toBe(true)
    forget(ctx)
    expect(ctx.integrationInstall).toBeDefined()
    expect(host.held.map((each) => each.what)).toEqual(['the installed integrations to be put back'])
    expect(await settledSoon(host.held[0]!.until)).toBe(false)
    expect(await settledSoon(ctx.integrationInstall!.putBack!)).toBe(false)
    expect(await settledSoon(ctx.integrationInstall!.firstPass!)).toBe(false)
    expect(built.calls).not.toContain('leftovers released')
  }

  it('settles the hook while a site\'s files are never settled', async () => {
    const { createIntegrationBundles } = await import('../../integrations/integration-bundles.js')
    vi.mocked(createIntegrationBundles).mockReturnValueOnce({ settle: never, prune: async () => {} } as never)
    await held(started(false, { grants: [{ origin: site }] }).ctx)
  })

  it('settles the hook while a standard is never restored', async () => {
    const { restoreInstalledStandards } = await import('../../integrations/restore-standards.js')
    vi.mocked(restoreInstalledStandards).mockImplementationOnce(never)
    await held(started(false).ctx)
  })

  it('settles the hook while a principal is never registered', async () => {
    await held(started(false, { rows: [row], registerApp: never }).ctx)
  })

  it('has the namespaces of the resolvers not added closed before the hook ends', async () => {
    const { restoreInstalledStandards } = await import('../../integrations/restore-standards.js')
    vi.mocked(restoreInstalledStandards).mockImplementationOnce(never)
    const { ctx } = started(false)
    const set = vi.spyOn(PENDING_RESOLVERS, 'set')
    await integrationInstallSubsystem.afterReady?.(ctx)
    forget(ctx)
    expect(set).toHaveBeenCalled()
    set.mockRestore()
  })

  it('settles the sites up to eight at a time, then restores, then registers, and prunes only after that and the window', async () => {
    let show: () => void = () => {}
    built.shown = new Promise<void>((resolve) => { show = resolve })
    let running = 0
    let most = 0
    const settle = vi.fn(async (origin: string, options: unknown) => {
      expect(options).toEqual({ prune: false })
      most = Math.max(most, ++running)
      await new Promise((resolve) => setTimeout(resolve, 2))
      running -= 1
      if (origin === 'https://3.example') throw new Error('gone')
      built.calls.push('settled')
    })
    const prune = vi.fn(async () => { built.calls.push('pruned') })
    const { createIntegrationBundles } = await import('../../integrations/integration-bundles.js')
    vi.mocked(createIntegrationBundles).mockReturnValueOnce({ settle, prune } as never)
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const registerApp = vi.fn(async () => { built.calls.push('principal registered') })
    const { ctx } = started(false, { rows: [row], registerApp, grants: Array.from({ length: 12 }, (_, i) => ({ origin: `https://${String(i)}.example` })) })
    await putBackWith(ctx)
    warned.mockRestore()
    expect(most).toBe(8)
    expect(settle).toHaveBeenCalledTimes(12)
    expect(built.calls.filter((call) => call !== 'settled' && call !== 'leftovers released')).toEqual(['standards restored', 'principal registered'])
    expect(built.calls.indexOf('standards restored')).toBeGreaterThan(built.calls.lastIndexOf('settled'))
    show()
    await vi.waitFor(() => { expect(prune).toHaveBeenCalledTimes(12) })
  })

  it('makes an install or a removal, and the first pass, wait for it', async () => {
    let finish: () => void = () => {}
    const { restoreInstalledStandards } = await import('../../integrations/restore-standards.js')
    vi.mocked(restoreInstalledStandards).mockImplementationOnce(async () => await new Promise<[]>((resolve) => { finish = () => { resolve([]) } }))
    const { startPreinstalls } = await import('../../preinstalled/start.js')
    vi.mocked(startPreinstalls).mockClear()
    const { createIntegrationInstall } = await import('../../integrations/integration-install.js')
    const { ctx } = started(false)
    await integrationInstallSubsystem.afterReady?.(ctx)
    const turns = vi.mocked(createIntegrationInstall).mock.lastCall![0].turns!
    let ran = false
    const queued = turns(async () => { ran = true })
    expect(await settledSoon(queued)).toBe(false)
    expect(startPreinstalls).not.toHaveBeenCalled()
    finish()
    await queued
    await ctx.integrationInstall?.firstPass
    expect(ran).toBe(true)
    expect(startPreinstalls).toHaveBeenCalled()
  })

  it('notes one problem, in its words, when putting back fails', async () => {
    const { restoreInstalledStandards } = await import('../../integrations/restore-standards.js')
    vi.mocked(restoreInstalledStandards).mockRejectedValueOnce(new Error('the registry threw'))
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { setProblemNoter } = await import('../../diagnostics/problem-hook.js')
    const noted: unknown[] = []
    setProblemNoter((problem) => { noted.push(problem); return undefined })
    try {
      const { ctx } = started(false)
      await putBackWith(ctx)
      await ctx.integrationInstall?.firstPass
      expect(noted).toEqual([{ area: 'integration', summary: 'The integrations you installed could not be restored at this start, so none of them runs until the next one.', code: 'put-back-failed', detail: expect.stringContaining('the registry threw') }])
    } finally {
      setProblemNoter(() => undefined)
      error.mockRestore()
    }
  })

  it('still runs an install and the first pass of the packages after putting back failed', async () => {
    const { restoreInstalledStandards } = await import('../../integrations/restore-standards.js')
    vi.mocked(restoreInstalledStandards).mockRejectedValueOnce(new Error('the registry threw'))
    const { startPreinstalls } = await import('../../preinstalled/start.js')
    vi.mocked(startPreinstalls).mockClear()
    const { createIntegrationInstall } = await import('../../integrations/integration-install.js')
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    built.listed = { packets: [{ site: { folder: 'one', address: 'one.orivon.eth' } }], sites: [] }
    const { ctx } = started(false)
    await integrationInstallSubsystem.afterReady?.(ctx)
    const turns = vi.mocked(createIntegrationInstall).mock.lastCall![0].turns!
    await expect(turns(async () => 'installed')).resolves.toBe('installed')
    await ctx.integrationInstall?.firstPass
    expect(startPreinstalls).toHaveBeenCalled()
    expect(built.calls).not.toContain('leftovers released')
    error.mockRestore()
  })

  it('lets web pages in after 20 seconds while the putting back still runs', async () => {
    // A gate of its own: the holds of the tests above are not waited for.
    vi.resetModules()
    const { integrationInstallSubsystem: fresh, PUT_BACK_WEB_WAIT_MS } = await import('../integration-install-subsystem.js')
    const { openWebContent, isWebContentReady } = await import('../../startup/web-ready.js')
    const { restoreInstalledStandards } = await import('../../integrations/restore-standards.js')
    let finish: () => void = () => {}
    vi.mocked(restoreInstalledStandards).mockImplementationOnce(async () => await new Promise<[]>((resolve) => { finish = () => { resolve([]) } }))
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const { ctx } = started(false)
      await fresh.afterReady?.(ctx)
      openWebContent()
      expect(PUT_BACK_WEB_WAIT_MS).toBe(20_000)
      await vi.advanceTimersByTimeAsync(PUT_BACK_WEB_WAIT_MS - 1)
      expect(isWebContentReady()).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      expect(isWebContentReady()).toBe(true)
      expect(log).toHaveBeenCalledWith(expect.stringContaining('gave up waiting'))
    } finally {
      vi.useRealTimers()
      log.mockRestore()
      finish()
    }
  })

  it('rejects the hold on the hosts when putting back fails, releases nothing, and still answers what waits to read', async () => {
    const { restoreInstalledStandards } = await import('../../integrations/restore-standards.js')
    vi.mocked(restoreInstalledStandards).mockRejectedValueOnce(new Error('the registry threw'))
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { ctx } = started(false)
    const host = hosts()
    publishIntegrationHost(ctx, host as never)
    await integrationInstallSubsystem.afterReady?.(ctx)
    await expect(host.held[0]!.until).rejects.toThrow('the registry threw')
    await ctx.integrationInstall?.putBack
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(built.calls).not.toContain('leftovers released')
    expect(error).toHaveBeenCalledWith(expect.stringContaining('were not put back'), expect.any(Error))
    error.mockRestore()
  })
})
