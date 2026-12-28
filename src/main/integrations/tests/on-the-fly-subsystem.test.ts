import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { App } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { declarationHashOf } from '../../../loader/manifest/integrations.js'
import { createLiveRegistry } from '../../standards/live-registry.js'
import { pageTracker } from '../../children/children-subsystem.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { accountSpecificGrantsStep, deleteSiteData, onTheFlyStep } from '../../web3site-data/delete-site-data.js'
import { createSubsystemContext, publishBroker, publishIntegrationInstall, publishIntegrations, publishLoader, publishRoutes, publishStandards } from '../../registry.js'
import { setTabTunnelSource } from '../../route/tab-tunnel.js'
import type { SubsystemContext } from '../../registry.js'
import { createAccountSpecificGrants } from '../../wallet/account-specific-grant.js'
import type { AccountSpecificGrants } from '../../wallet/account-specific-grant.js'
import { keptByNamedRecord } from '../held-principal.js'
import { createIntegrationsService } from '../integrations-service.js'
import { setAsideKept } from '../kept-set-aside.js'
import type { KeptSetAsideDeps } from '../kept-set-aside.js'
import { ORIGIN, installed, nodeDeclaration, profile } from './support.js'

// The wiring of the subsystem, not a stub built around the check it makes: the registry is the real service over a real profile, the choices are read from
// the file the subsystem reads, and what the broker is told to forget and what the wallet is told to drop are what the site's own integrations really do.
const wallet = vi.hoisted(() => ({ services: undefined as { accountSpecific: unknown } | undefined }))
vi.mock('electron', () => ({ app: { on: vi.fn() }, ipcMain: { on: vi.fn() } }))
vi.mock('../../wallet/wallet-subsystem.js', () => ({ walletServices: () => wallet.services }))
// The bundles are the real ones, but for what staging a site's files answers while a test sets a reason, and the options the subsystem made them with.
const staging = vi.hoisted(() => ({ reason: undefined as string | undefined, options: undefined as { readonly log?: (message: string) => void } | undefined }))
vi.mock('../integration-bundles.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../integration-bundles.js')>()
  return {
    ...real,
    createIntegrationBundles: (options: Parameters<typeof real.createIntegrationBundles>[0]) => {
      staging.options = options
      const bundles = real.createIntegrationBundles(options)
      return { ...bundles, stage: async (...args: Parameters<typeof bundles.stage>) => staging.reason === undefined ? await bundles.stage(...args) : { ok: false as const, reason: staging.reason } }
    }
  }
})

const { onTheFlySubsystem } = await import('../on-the-fly-subsystem.js')

const PRICE = `integration:${ORIGIN}#price`
const FUTURE = `integration:${ORIGIN}#future`
const HASH = 'a'.repeat(64)
const quiet = (): void => {}

const keptNaming = (id: string): string => `{"principal":"integration:${ORIGIN}#${id}","origin":"${ORIGIN}","declarationId":"${id}","type":"teleport","big":12345678901234567890}`
const keptNamingTheSite = `{"origin":"${ORIGIN}","type":"teleport","n":1.0}`
const keptNamingNoSite = '{"type":"teleport","n":1.0}'
const choice = (id: string): Record<string, unknown> => ({ declarationId: id, declarationHash: HASH, name: id, codes: ['BTC_PRICE_0_1'] })

/** An object that holds `members` and throws on any other: what a site's own integration may reach of the broker is named by what the test hands it. */
const only = <T extends object>(name: string, members: T): T => new Proxy(members, {
  get: (target, key, receiver) => {
    if (key in target || typeof key === 'symbol' || key === 'then') return Reflect.get(target, key, receiver) as unknown
    throw new Error(`a site's own integration reached ${name}.${key}`)
  }
})

interface Started {
  readonly ctx: SubsystemContext
  readonly forgotten: string[]
  readonly accounts: AccountSpecificGrants
  /** The principals the broker was told to forget the capability kinds of, and the passes the install was asked to run between its turns. */
  readonly origins: string[]
  readonly passes: Promise<unknown>[]
}

async function started (records: readonly string[], chosen: readonly string[], withInstalled: readonly string[] = [], declared: readonly Integration[] = [], seats: { readonly standards?: object, readonly routes?: object, readonly privateSession?: boolean, readonly held?: readonly string[], /** The principals that hold capability kinds, which the broker lists apart from the code grants. */ readonly kinds?: readonly string[], readonly install?: true, readonly file?: string } = {}): Promise<Started> {
  const userData = profile()
  mkdirSync(join(userData, 'integrations'), { recursive: true })
  writeFileSync(join(userData, 'integrations', 'on-the-fly.json'), seats.file ?? JSON.stringify({ version: 1, sites: { [ORIGIN]: chosen.map((id) => choice(id)) } }))
  const before = createIntegrationsService({ userData, privateSession: false, log: quiet })
  for (const id of withInstalled) expect(before.install(installed(nodeDeclaration(id, ['BTC_PRICE_0_1']), 'BTC_PRICE_0_1')).ok).toBe(true)
  const accepted = existsSync(join(userData, 'integrations', 'grants.json')) ? (JSON.parse(readFileSync(join(userData, 'integrations', 'grants.json'), 'utf8')) as { grants: unknown[] }).grants.map((record) => JSON.stringify(record)) : []
  writeFileSync(join(userData, 'integrations', 'grants.json'), `{"version":1,"grants":[${[...accepted, ...records].join(',')}]}`)
  const integrations = createIntegrationsService({ userData, privateSession: false, log: quiet })
  const forgotten: string[] = []
  const origins: string[] = []
  const passes: Promise<unknown>[] = []
  const accounts = createAccountSpecificGrants(null)
  wallet.services = { accountSpecific: accounts }
  const ctx = createSubsystemContext({ getPath: () => userData } as unknown as App, seats.privateSession ?? false)
  publishIntegrations(ctx, integrations)
  publishLoader(ctx, { pinFor: async () => undefined, readManifest: async () => declared.length === 0 ? { kind: 'none' } : { kind: 'app', canonicalOrigin: ORIGIN, manifest: { integrations: declared }, bytes: new Uint8Array([1]), content: { identity: 'cid:bafyroot', type: 'ipfs', via: 'content', pointersVerified: true } } } as never)
  publishStandards(ctx, (seats.standards ?? {}) as never)
  if (seats.routes !== undefined) publishRoutes(ctx, seats.routes as never)
  publishBroker(ctx, only('broker', { use: only('broker.use', { forgetPrincipal: (principal: string) => { forgotten.push(principal) }, endIntegrationVisit: quiet, integrationPrincipals: () => seats.held ?? [] }), forgetOrigin: async (principal: string) => { origins.push(principal) }, integrationPrincipalsWithKinds: async () => (seats.kinds ?? []).filter((principal) => !origins.includes(principal)) }) as never)
  if (seats.install === true) publishIntegrationInstall(ctx, { betweenInstalls: async (run: () => Promise<unknown>) => { const pass = run(); passes.push(pass); return await pass } } as never)
  await onTheFlySubsystem.afterReady?.(ctx)
  return { ctx, forgotten, accounts, origins, passes }
}

const accountGrant = (principal: string) => ({ principal, origin: ORIGIN, declarationHash: HASH, account: { entryId: 'e', accountId: 'a', label: 'Main' }, duration: 'remembered' as const })

describe('the sites\' own integrations, over a grants.json with a record this build cannot read', () => {
  it('holds no grant in the broker\'s ledger, since it is never installed: its flows run against a broker that can only forget code grants and end a visit', async () => {
    const { ctx, forgotten } = await started([], ['price', 'other'])
    await ctx.onTheFly?.reconcile()
    await ctx.onTheFly?.recheck()
    await ctx.onTheFly?.forget(ORIGIN)
    expect(forgotten).toEqual([PRICE, `integration:${ORIGIN}#other`])
  })

  it('forget takes back the grants of a chosen integration no record holds and leaves those of the one a kept record names', async () => {
    const { ctx, forgotten } = await started([keptNaming('price')], ['price', 'other'])
    await ctx.onTheFly?.forget(ORIGIN)
    expect(forgotten).toEqual([`integration:${ORIGIN}#other`])
  })

  it('forget leaves the grants of every integration of a site that a kept record names without naming one', async () => {
    const { ctx, forgotten } = await started([keptNamingTheSite], ['price', 'other'])
    await ctx.onTheFly?.forget(ORIGIN)
    expect(forgotten).toEqual([])
  })

  it('forget takes back the grants of a chosen integration of a site that only another site\'s kept record names', async () => {
    const { ctx, forgotten } = await started([keptNaming('price').replaceAll(ORIGIN, 'https://other.example')], ['price'])
    await ctx.onTheFly?.forget(ORIGIN)
    expect(forgotten).toEqual([PRICE])
  })

  it('forget leaves the grants of the integration a kept record names and takes back those of the other chosen one', async () => {
    const { ctx, forgotten } = await started([keptNaming('future')], ['price', 'future'])
    await ctx.onTheFly?.forget(ORIGIN)
    expect(forgotten).toEqual([PRICE])
  })

  it('reconcile drops the Account grant of an installed integration and leaves that of one a kept record names', async () => {
    const { ctx, accounts } = await started([keptNaming('price')], [], ['node'])
    const node = `integration:${ORIGIN}#node`
    expect(accounts.grant(accountGrant(PRICE))).toBe(true)
    expect(accounts.grant(accountGrant(node))).toBe(true)
    await ctx.onTheFly?.reconcile()
    expect(accounts.all().map((grant) => grant.principal)).toEqual([PRICE])
  })

  it('reconcile leaves the Account grants of a site whose kept record names no integration', async () => {
    const { ctx, accounts } = await started([keptNamingTheSite], [])
    expect(accounts.grant(accountGrant(PRICE))).toBe(true)
    await ctx.onTheFly?.reconcile()
    expect(accounts.all().map((grant) => grant.principal)).toEqual([PRICE])
  })
})

describe('the sites\' own integrations a grant record this build cannot read holds', () => {
  const PRICE_NODE: Integration = { type: 'network-node', id: 'price', name: 'Price node', codes: ['BTC_PRICE_0_1'], entry: 'node.html', onTheFly: true }

  async function offeredWhile (records: readonly string[], privateSession = false): Promise<{ readonly noted: NewProblem[], readonly warned: string[], readonly offered: readonly unknown[] }> {
    const noted: NewProblem[] = []
    const warned: string[] = []
    setProblemNoter((problem) => { if (problem.code !== 'kept-grants') noted.push(problem); return `note-${String(noted.length)}` })
    const warn = vi.spyOn(console, 'warn').mockImplementation((line: unknown) => { warned.push(String(line)) })
    try {
      const { ctx } = await started(records, [], [], [PRICE_NODE], { privateSession })
      pageTracker.recordPageOpened(ORIGIN)
      const offered = await ctx.onTheFly?.offersFor(ORIGIN, 'BTC_PRICE_0_1') ?? []
      await ctx.onTheFly?.offersFor(ORIGIN, 'BTC_PRICE_0_1')
      await ctx.onTheFly?.offersFor(ORIGIN, 'BTC_PRICE_0_1')
      return { noted, warned: warned.filter((line) => line.includes('on the fly')), offered }
    } finally {
      warn.mockRestore()
      setProblemNoter(() => undefined)
      pageTracker.recordPageClosed(ORIGIN)
    }
  }

  it('offer nothing for a record that names the site and no integration, and the report and the log are told once', async () => {
    const { noted, warned, offered } = await offeredWhile([keptNamingTheSite])
    expect(offered).toEqual([])
    expect(noted).toHaveLength(1)
    expect(noted[0]).toMatchObject({ area: 'integration', code: 'on-the-fly-held' })
    expect(noted[0]?.summary).not.toContain('site.example')
    expect(warned).toHaveLength(1)
    expect(warned[0]).toContain(PRICE)
  })

  it('in a private session the log and the report name the held integration by its kind and a hash of the run, never the site that offered it', async () => {
    const { noted, warned, offered } = await offeredWhile([keptNaming('price')], true)
    expect(offered).toEqual([])
    expect(warned).toHaveLength(1)
    expect(warned[0]).toMatch(/^\[integrations\] integration [0-9a-f]{8} does not run on the fly:/)
    expect(noted).toHaveLength(1)
    expect(noted[0]?.detail).toMatch(/^integration [0-9a-f]{8} is held by/)
    expect(JSON.stringify([noted, warned])).not.toContain('site.example')
    // The same record outside a private session keeps the principal, which is how the row the person sees is found.
    expect((await offeredWhile([keptNaming('price')])).warned[0]).toContain(PRICE)
  })

  it('offer nothing for a record that names the integration, and say so the same way', async () => {
    const { noted, warned, offered } = await offeredWhile([keptNaming('price')])
    expect(offered).toEqual([])
    expect(noted).toHaveLength(1)
    expect(warned).toHaveLength(1)
  })

  it('offer nothing for a record that names no site either, and say so the same way: it keeps every integration from running', async () => {
    const { noted, warned, offered } = await offeredWhile([keptNamingNoSite])
    expect(offered).toEqual([])
    expect(noted).toHaveLength(1)
    expect(warned).toHaveLength(1)
  })
})

describe('a site\'s own integration that fails in a private session', () => {
  /** The lines the console takes while `act` runs, from a session that is private or not. */
  async function saidWhile (privateSession: boolean, act: (ctx: SubsystemContext, said: readonly string[]) => Promise<void>): Promise<string[]> {
    const said: string[] = []
    const write = (...line: unknown[]): void => { said.push(line.map(String).join(' ')) }
    const warn = vi.spyOn(console, 'warn').mockImplementation(write)
    const error = vi.spyOn(console, 'error').mockImplementation(write)
    try {
      const { ctx } = await started([], ['price'], [], [], { privateSession })
      await act(ctx, said)
    } finally {
      warn.mockRestore()
      error.mockRestore()
    }
    return said
  }

  const didNotStart = async (ctx: SubsystemContext, said: readonly string[]): Promise<void> => {
    ctx.onTheFly?.startChosen(ORIGIN, 'price')
    await vi.waitFor(() => { expect(said.some((line) => line.includes('did not start when it was chosen'))).toBe(true) })
  }

  it('writes no origin when the host it chose does not start, and the same failure outside a private session names the principal', async () => {
    const privately = await saidWhile(true, didNotStart)
    expect(privately.filter((line) => line.includes('did not start when it was chosen'))).toHaveLength(1)
    expect(privately.join('\n')).not.toContain('site.example')
    expect(privately.join('\n')).toMatch(/\[on-the-fly\] integration [0-9a-f]{8} did not start/)
    expect((await saidWhile(false, didNotStart)).join('\n')).toContain(PRICE)
  })
})

describe('a site\'s own integration whose files cannot be staged, in a private session', () => {
  const NODE: Integration = { type: 'network-node', id: 'price', name: 'Price node', codes: ['BTC_PRICE_0_1'], entry: 'node.html', onTheFly: true }
  afterEach(() => {
    staging.reason = undefined
    staging.options = undefined
    pageTracker.recordPageClosed(ORIGIN)
  })

  /** The lines the console takes while the host the person chose for the site's integration fails to start for `reason`, and the bundles' own sink says one more. */
  async function saidAfterStaging (privateSession: boolean): Promise<string> {
    const said: string[] = []
    const write = (...line: unknown[]): void => { said.push(line.map(String).join(' ')) }
    const warn = vi.spyOn(console, 'warn').mockImplementation(write)
    const error = vi.spyOn(console, 'error').mockImplementation(write)
    try {
      staging.reason = `${ORIGIN}'s manifest changed`
      pageTracker.recordPageOpened(ORIGIN)
      const standards = { view: createLiveRegistry().view, providers: {} }
      const { ctx } = await started([], [], [], [NODE], { privateSession, standards })
      // A private session keeps its choices in memory only: the person's choice is made in the session.
      expect(ctx.onTheFly?.choose(ORIGIN, { declarationId: 'price', declarationHash: declarationHashOf(NODE), name: 'Price node', codes: ['BTC_PRICE_0_1'] } as never)).toBe(true)
      ctx.onTheFly?.startChosen(ORIGIN, 'price')
      await vi.waitFor(() => { expect(said.some((line) => line.includes('did not start when it was chosen'))).toBe(true) })
      staging.options?.log?.(`[integrations] the earlier files of ${ORIGIN} were not cleared: gone`)
    } finally {
      warn.mockRestore()
      error.mockRestore()
    }
    return said.join('\n')
  }

  it('writes no origin for a stage reason that quotes it, nor for the line the bundles say', async () => {
    const privately = await saidAfterStaging(true)
    expect(privately).not.toContain('site.example')
    expect(privately).toContain('manifest changed')
    expect(privately).toContain('were not cleared')
  })

  it('writes the origin outside a private session, as before', async () => {
    const line = await saidAfterStaging(false)
    expect(line).toContain(`${ORIGIN}'s manifest changed`)
    expect(line).toContain(`the earlier files of ${ORIGIN} were not cleared`)
  })
})

describe('setting aside the records kept for a site after a Delete spared what they hold', () => {
  const NONE = (): boolean => false

  /** The deps of a set-aside as the shell wires them: the stores of the context, nothing stubbed around the checks. */
  function depsOf (ctx: SubsystemContext, forgotten: string[], accounts: AccountSpecificGrants): KeptSetAsideDeps {
    return {
      integrations: () => ctx.integrations,
      forgetGrants: (principal) => { forgotten.push(principal) },
      forgetHeld: async () => {},
      dropAccountUse: (principal) => { accounts.dropPrincipal(principal) },
      forgetChoice: (principal) => { ctx.onTheFly?.forgetChoice(principal) },
      principalsOf: (site) => [...new Set([...ctx.onTheFly?.principalsOf(site) ?? [], ...accounts.ofOrigin(site).map((grant) => grant.principal as never)])]
    }
  }

  async function afterTheDelete (record: string): Promise<{ ctx: SubsystemContext, forgotten: string[], accounts: AccountSpecificGrants, deps: KeptSetAsideDeps }> {
    const made = await started([record], ['price'])
    expect(made.accounts.grant(accountGrant(PRICE))).toBe(true)
    // A Delete of the site: its own integrations are forgotten, and what a kept record holds is spared.
    await made.ctx.onTheFly?.forget(ORIGIN)
    made.accounts.forgetOrigin(ORIGIN, (principal) => made.ctx.integrations !== undefined && keptByNamedRecord(made.ctx.integrations, principal as never))
    expect(made.forgotten).toEqual([])
    expect(made.accounts.all()).toHaveLength(1)
    return { ...made, deps: depsOf(made.ctx, made.forgotten, made.accounts) }
  }

  it('takes back the grants, the Account use and the choice of the integration the record named, so it does not run for the site on what the Delete spared', async () => {
    const { ctx, forgotten, accounts, deps } = await afterTheDelete(keptNaming('price'))
    const done = await setAsideKept(deps, ORIGIN, { release: false })
    expect(done).toMatchObject({ ok: true, records: 1, freed: 1 })
    expect(forgotten).toEqual([PRICE])
    expect(accounts.all()).toEqual([])
    pageTracker.recordPageOpened(ORIGIN)
    try {
      expect(ctx.onTheFly?.principalsOf(ORIGIN)).toEqual([])
      expect(ctx.onTheFly?.providersFor('BTC_PRICE_0_1', ORIGIN, NONE)).toEqual([])
    } finally {
      pageTracker.recordPageClosed(ORIGIN)
    }
  })

  it('does the same for every integration of the site that nothing holds when the record names a site and no integration', async () => {
    const { ctx, forgotten, accounts, deps } = await afterTheDelete(keptNamingTheSite)
    expect(await setAsideKept(deps, ORIGIN, { release: false })).toMatchObject({ ok: true, freed: 1 })
    expect(forgotten).toEqual([PRICE])
    expect(accounts.all()).toEqual([])
    expect(ctx.onTheFly?.principalsOf(ORIGIN)).toEqual([])
  })

  it('ends the Account use and the grants of the one integration the record held, and touches none of an installed integration of the site', async () => {
    const made = await started([keptNamingTheSite], ['price'], ['node'])
    const node = `integration:${ORIGIN}#node`
    expect(made.accounts.grant(accountGrant(PRICE))).toBe(true)
    expect(made.accounts.grant(accountGrant(node))).toBe(true)
    const dropped: string[] = []
    const deps = depsOf(made.ctx, made.forgotten, made.accounts)
    const done = await setAsideKept({ ...deps, dropAccountUse: (principal) => { dropped.push(principal); deps.dropAccountUse(principal) } }, ORIGIN, { release: false })
    expect(done).toMatchObject({ ok: true, freed: 1 })
    expect(made.forgotten).toEqual([PRICE])
    expect(dropped).toEqual([PRICE])
  })
})

describe('a Delete and Clear data over a grants.json with a record that names no site', () => {
  const OTHER = `integration:${ORIGIN}#other`

  it('a Delete of the site forgets the choice, the grants and the Account use of its own integrations, and reports done', async () => {
    const { ctx, forgotten, accounts } = await started([keptNamingNoSite], ['price', 'other'])
    expect(accounts.grant(accountGrant(PRICE))).toBe(true)
    expect(accounts.grant(accountGrant(OTHER))).toBe(true)
    const steps = [
      onTheFlyStep(async (origin) => { await ctx.onTheFly?.forget(origin) }),
      accountSpecificGrantsStep((origin) => { accounts.forgetOrigin(origin, (principal) => ctx.integrations !== undefined && keptByNamedRecord(ctx.integrations, principal as never)) })
    ]
    expect(await deleteSiteData({ refusals: [], steps }, ORIGIN)).toEqual({ ok: true, failed: [] })
    expect([...forgotten].sort()).toEqual([OTHER, PRICE])
    expect(accounts.all()).toEqual([])
    expect(ctx.onTheFly?.principalsOf(ORIGIN)).toEqual([])
  })

  it('Clear data forgets them as well', async () => {
    const { ctx, accounts } = await started([keptNamingNoSite], ['price'])
    expect(accounts.grant(accountGrant(PRICE))).toBe(true)
    await ctx.onTheFly?.forgetAll()
    accounts.forgetAll((principal) => ctx.integrations !== undefined && keptByNamedRecord(ctx.integrations, principal as never))
    expect(accounts.all()).toEqual([])
    expect(ctx.onTheFly?.principalsOf(ORIGIN)).toEqual([])
  })

  it('a Delete leaves the Account use and the choice of the integration a record that names the site holds, beside it', async () => {
    const { ctx, forgotten, accounts } = await started([keptNamingNoSite, keptNaming('price')], ['price', 'other'])
    expect(accounts.grant(accountGrant(PRICE))).toBe(true)
    expect(accounts.grant(accountGrant(OTHER))).toBe(true)
    await ctx.onTheFly?.forget(ORIGIN)
    accounts.forgetOrigin(ORIGIN, (principal) => ctx.integrations !== undefined && keptByNamedRecord(ctx.integrations, principal as never))
    expect(forgotten).toEqual([OTHER])
    expect(accounts.all().map((grant) => grant.principal)).toEqual([PRICE])
    expect(ctx.onTheFly?.principalsOf(ORIGIN)).toEqual([PRICE])
  })
})

describe('a site\'s own integration, asked by a page in a tab the person tunnelled', () => {
  const NONE = (): boolean => false
  const routes = { hub: { isApp: () => false, isRouted: () => false, profileFor: () => undefined, hostKindBySetting: () => undefined } }
  const standards = { view: { groupsFor: () => [] }, router: { partiesOf: () => ({ caller: ORIGIN, sender: 7 }) } }

  it('is refused before its host is started, since it has no instance on the tunnel: its requests would leave from this computer', async () => {
    const { ctx } = await started([], ['price'], [], [], { standards, routes })
    setTabTunnelSource({ choiceOfContents: () => undefined, choiceOfPage: (id) => id === 7 ? 'nym' : undefined, isInTab: () => true, kindShowing: () => undefined, choiceShowing: () => undefined })
    pageTracker.recordPageOpened(ORIGIN)
    try {
      const [provider] = ctx.onTheFly?.providersFor('BTC_PRICE_0_1', ORIGIN, NONE) ?? []
      expect(provider?.id).toBe(PRICE)
      await expect(provider?.call('BTC_PRICE_0_1', 'price', [], {} as never)).rejects.toMatchObject({ code: 'unavailable', message: expect.stringContaining('it runs for its site alone, so it has no instance on that tunnel') as unknown })
    } finally {
      pageTracker.recordPageClosed(ORIGIN)
      setTabTunnelSource(undefined)
    }
  })
})

describe('the grants the broker holds for an integration no row lists, at the start of the subsystem', () => {
  const GONE = `integration:${ORIGIN}#gone`
  const LISTED = `integration:${ORIGIN}#listed`
  const OTHER_SITE = 'integration:https://other.example#gone'

  it('are taken back between installs, and never for an integration a row lists, one the site was chosen to run on the fly, or a site that is no integration', async () => {
    const { forgotten, origins, passes } = await started([], ['price'], ['listed'], [], { held: [GONE, LISTED, PRICE, OTHER_SITE], install: true })
    expect(passes).toHaveLength(1)
    await Promise.all(passes)
    expect(forgotten.slice().sort()).toEqual([GONE, OTHER_SITE].sort())
    expect(origins.slice().sort()).toEqual([GONE, OTHER_SITE].sort())
  })

  it('take back an integration that holds capability kinds and no code grant, and never one a row lists', async () => {
    const { forgotten, origins, passes } = await started([], ['price'], ['listed'], [], { held: [], kinds: [GONE, LISTED, PRICE, OTHER_SITE], install: true })
    await Promise.all(passes)
    expect(origins.slice().sort()).toEqual([GONE, OTHER_SITE].sort())
    expect(forgotten.slice().sort()).toEqual([GONE, OTHER_SITE].sort())
  })

  it('wait for the install to be there: with none published, nothing is asked of the broker\'s list and nothing is forgotten', async () => {
    const { forgotten, origins, passes } = await started([], ['price'], [], [], { held: [GONE] })
    expect(passes).toEqual([])
    expect(forgotten).toEqual([])
    expect(origins).toEqual([])
  })

  it('leave an integration a record this build cannot read holds, whichever it names', async () => {
    const { forgotten, passes } = await started([keptNaming('gone')], [], [], [], { held: [GONE, OTHER_SITE], install: true })
    await Promise.all(passes)
    expect(forgotten).toEqual([OTHER_SITE])
  })

  it('leave every principal when the file of the choices was written by a newer build and cannot be read at all', async () => {
    const { forgotten, origins, passes } = await started([], [], [], [], { held: [GONE, OTHER_SITE], install: true, file: JSON.stringify({ version: 99, sites: { [ORIGIN]: [choice('gone')] } }) })
    await Promise.all(passes)
    expect(forgotten).toEqual([])
    expect(origins).toEqual([])
  })

  it('leave the principals of a site whose entry in the file of the choices, or an item of its list, this build cannot read, and take back those of any other site', async () => {
    const entry = await started([], [], [], [], { held: [GONE, OTHER_SITE], install: true, file: JSON.stringify({ version: 1, sites: { [ORIGIN]: { future: true } } }) })
    await Promise.all(entry.passes)
    expect(entry.forgotten).toEqual([OTHER_SITE])
    const item = await started([], [], [], [], { held: [GONE, OTHER_SITE], install: true, file: JSON.stringify({ version: 1, sites: { [ORIGIN]: [choice('price'), 5] } }) })
    await Promise.all(item.passes)
    expect(item.forgotten).toEqual([OTHER_SITE])
    expect(item.origins).toEqual([OTHER_SITE])
  })
})
