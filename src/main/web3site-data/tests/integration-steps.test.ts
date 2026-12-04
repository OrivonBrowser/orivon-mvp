import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CodeGrantPlan } from '../../../broker/use-contracts.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { INTEGRATION_LIST_CODE } from '../../newtab/dashboard-commands.js'
import { deleteSiteData, permissionsStep } from '../delete-site-data.js'
import type { DeletePlan, DeleteStep, IntegrationRemoval, SetAsideDone } from '../delete-site-data.js'
import { deleteStepsOf } from '../delete-plan.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { CONNECTIONS_NOT_READ_WORDS, CONNECTIONS_OWED_DELETE_WORDS, installBackedDeps, integrationSteps, namedLibraries, sharedLibrariesStep, sparedCopies, sparedNoter, stepsThatSpare } from '../integration-steps.js'
import type { IntegrationSteps, OwedPrincipals } from '../integration-steps.js'
import type { LibraryRecord } from '../../libraries/library-store.js'
import { ConnectionsNotRead, ConnectionsOwed } from '../../wallet/connections.js'
import type { ConnectionRecord } from '../../wallet/connections.js'

// How a Delete spares what stays: the steps the runner builds for the integrations of a site, over fakes. A site added a score
// and a dashboard (in use as the new tab), the person ticked some of them, and what the plan forgets per site must leave the others whole.

const ORIGIN = 'https://site.example'
const SCORE = `${ORIGIN}#score`
const DASH = `${ORIGIN}#dash`
const FEED = `${ORIGIN}#feed`
const principalOf = (id: string): string => `integration:${id}`

const row = (id: string, type: IntegrationEntry['type'], name: string, state: IntegrationEntry['state'] = 'on'): IntegrationEntry =>
  ({ id, principal: principalOf(id), origin: ORIGIN, name, type, key: type, builtIn: false, state, declaration: undefined, widget: undefined }) as unknown as IntegrationEntry

const builtinDashboard = { id: 'builtin:newtab', type: 'dashboard', key: 'dashboard', builtIn: true, name: 'Orivon new tab', state: 'idle' } as unknown as IntegrationEntry

/** The profile of a site that added three integrations, one of them a dashboard that is the new tab. */
const profile = (): IntegrationEntry[] => [builtinDashboard, row(SCORE, 'web3-score', 'Site score'), row(DASH, 'dashboard', 'Home'), row(FEED, 'catalogue', 'Feed')]

const listGrant = (granted: boolean): CodeGrantPlan => ({
  origin: ORIGIN,
  codes: [{ code: INTEGRATION_LIST_CODE, known: true, declined: false, groups: [{ id: 'read', words: 'See every integration you installed', risk: 10, section: 'integration-list', alreadyGranted: granted }] }],
  unasked: !granted
})

interface Options {
  readonly chosen?: readonly string[]
  readonly privateSession?: boolean
  readonly refuse?: readonly string[]
  readonly keptFilesRemain?: readonly string[]
  /** The integrations whose removal could not delete their files folder. */
  readonly folderRemains?: readonly string[]
  /** The integrations whose removal found the wallet's connections file unreadable and wrote the forget of their connections down. */
  readonly walletOwed?: readonly string[]
  readonly permissionsFail?: boolean
  readonly entries?: IntegrationEntry[]
  readonly release?: 'stays' | 'released' | 'stuck' | 'unfinished'
  /** Whether the site held the list grant when the Delete began (default true). */
  readonly listHeld?: boolean
  /** What the rows of the site that this build cannot read name (default none). */
  readonly unread?: { readonly principals: readonly string[], readonly unnamed: boolean }
  /** Extra principals the IPFS node has files kept for, beside the site's and its three integrations. */
  readonly keeping?: readonly string[]
  /** The file of wallet connections could not be read: the wallet refuses to forget anything, and with 'owed' it wrote the forget down for the first start that reads the file. */
  readonly connectionsUnread?: boolean | 'owed'
  /** The wallet has not started: the steps find no connections. */
  readonly noWallet?: boolean
  /** What the run still owes the wallet for removed integrations, shared by the Deletes of one run. */
  readonly owed?: OwedPrincipals
  /** The Delete question left the records of the site this version cannot read ticked, and this is how setting them aside ends. */
  readonly setAside?: SetAsideDone
  /** Called when the plan sets the records aside, with the steps done before it. */
  readonly onSetAside?: () => void
  /** The principals the wallet holds a connection for (default none). */
  readonly connected?: readonly string[]
  /** The principals that hold a per-site address choice, as the wallet's triage lists them (default none). */
  readonly choices?: readonly string[]
  /** Whether the folder of the files the site ran from is there (default no). */
  readonly files?: boolean
  /** What the steps call when they spare what a row this build cannot read may own (default a spy). */
  readonly spared?: (origin: string) => void
  /** Whether the lasting addresses were ticked (default no). */
  readonly addresses?: boolean
  /** What the verifier says of deleting the keys of a principal (default gone). */
  readonly keysOutcome?: 'gone' | 'not-reachable' | 'failed'
}

const nothing = (name: string): DeleteStep => ({ name, run: () => {} })

/** The steps of a Delete in the runner's order, where only the integration steps, the shared libraries step and the permissions step are not nothing. */
function stepsAround (integration: IntegrationSteps, sharedLibraries: DeleteStep, permissions: DeleteStep = nothing('permissions')): DeleteStep[] {
  return deleteStepsOf({
    integration,
    offlineDownload: nothing('offline download'),
    offlineServing: nothing('offline serving'),
    permissions,
    sharedLibraries,
    feedKeys: nothing('feed keys'),
    choices: nothing('choices'),
    loadChoices: nothing('load choices'),
    confirmedGrants: nothing('confirmed grants'),
    accountSpecific: nothing('account specific'),
    onTheFly: nothing('on the fly'),
    modelCalls: nothing('model calls'),
    extensions: nothing('extensions'),
    browserStorage: nothing('browser storage'),
    files: nothing('files'),
    list: nothing('list')
  })
}

function rig (options: Options = {}) {
  let entries = options.entries ?? profile()
  const calls: string[] = []
  const forgetCodeFiles = vi.fn(async (principal: string) => { calls.push(`files ${principal}`) })
  const refuse = (): void => {
    if (options.connectionsUnread === 'owed') throw new ConnectionsOwed('the site connections could not be read, so the forget is written down')
    if (options.connectionsUnread === true) throw new ConnectionsNotRead('the site connections could not be read, so nothing was forgotten')
  }
  const connections = {
    forget: vi.fn((origin: string, keeping?: readonly string[]) => {
      refuse()
      calls.push(`forget ${origin} keeping ${JSON.stringify(keeping)}`)
    }),
    forgetPrincipals: vi.fn((principals: readonly string[]) => {
      refuse()
      calls.push(`forget principals ${JSON.stringify(principals)}`)
    }),
    list: (): readonly ConnectionRecord[] => (options.connected ?? []).map((principal) => ({ principal, code: 'ETH_0_1', connectedAt: 1, how: 'asked' as const, switchedOff: [] }))
  }
  const spared = vi.fn(options.spared ?? (() => {}))
  const grant = vi.fn((_origin: string, _plan: CodeGrantPlan, _decision: unknown) => { calls.push('list granted') })
  let held = options.listHeld !== false
  const broker = { use: { plan: () => listGrant(held), grant, granted: () => held ? [{ code: INTEGRATION_LIST_CODE, group: 'read' }] : [] } }
  const permissionsFailed = new Set<string>()
  const remove = vi.fn(async (id: string): Promise<IntegrationRemoval> => {
    if (options.refuse?.includes(id) === true) return { ok: false, reason: 'host-running' }
    entries = entries.filter((entry) => entry.id !== id)
    return {
      ok: true,
      ...(options.keptFilesRemain?.includes(id) === true ? { keptFilesRemain: true } : {}),
      ...(options.folderRemains?.includes(id) === true ? { folderRemains: true } : {}),
      ...(options.walletOwed?.includes(id) === true ? { walletOwed: true } : {})
    }
  })
  const keyed = [ORIGIN, principalOf(SCORE), principalOf(FEED)]
  const addressSpares: Array<readonly string[]> = []
  const forgetKeys = vi.fn(async (principal: string) => { calls.push(`keys ${principal}`); return options.keysOutcome ?? 'gone' })
  const kept = vi.fn()
  const steps = integrationSteps({
    lastingAddresses: { chosen: options.addresses === true, blocked: () => false, principalsOf: (_origin, spare) => { addressSpares.push(spare); return keyed.filter((principal) => !spare.includes(principal)) }, forget: forgetKeys, kept },
    chosen: options.chosen ?? [],
    integrations: () => ({
      entries: () => entries,
      privateSession: options.privateSession === true,
      namedUnreadPrincipalsOf: () => options.unread ?? { principals: [], unnamed: false },
      holdsUnreadable: () => (options.unread?.principals.length ?? 0) > 0 || options.unread?.unnamed === true
    }),
    principalsKeepingFor: () => [ORIGIN, principalOf(SCORE), principalOf(DASH), principalOf(FEED), ...options.keeping ?? []],
    forgetCodeFiles,
    connections: () => options.noWallet === true ? undefined : connections,
    owed: options.owed ?? new Map(),
    setAsideChosen: options.setAside !== undefined,
    setAside: async () => { calls.push('set aside'); options.onSetAside?.(); return options.setAside ?? { ok: true } },
    choicePrincipals: () => options.choices ?? [],
    permissionsFailed,
    broker: () => broker as never,
    spared,
    remove,
    releaseIfLast: async () => options.release ?? 'stays',
    holdsFiles: async () => options.files === true
  })
  // The runner's order, with the permissions step that takes the site's own code grants (the list grant with them) and nothing else of the Delete.
  const plan: DeletePlan = {
    refusals: [],
    steps: stepsAround(steps, nothing('shared libraries'), permissionsStep(() => { held = false; if (options.permissionsFail === true) throw new Error('disk') }, permissionsFailed))
  }
  return { plan, calls, grant, connections, forgetCodeFiles, remove, spared, addressSpares, entries: () => entries, forgetKeys, kept }
}

const quiet = () => vi.spyOn(console, 'error').mockImplementation(() => {})

describe('what a Delete forgets of the files the site\'s code kept in the IPFS node', () => {
  it('lets go of the site\'s own and spares every installed integration: its removal lets go of its own', async () => {
    const { plan, forgetCodeFiles } = rig({ chosen: [SCORE] })
    expect(await deleteSiteData(plan, ORIGIN)).toEqual({ ok: true, failed: [] })
    expect(forgetCodeFiles.mock.calls.map(([principal]) => principal)).toEqual([ORIGIN])
  })

  it('spares them in a private window, whose listing of what the site added is empty', async () => {
    const { plan, forgetCodeFiles } = rig({ privateSession: true })
    await deleteSiteData(plan, ORIGIN)
    expect(forgetCodeFiles.mock.calls.map(([principal]) => principal)).toEqual([ORIGIN])
  })
})

describe('what a Delete does to the lasting IPFS addresses of the site and its integrations', () => {
  it('deletes those of the site and of a ticked integration that is gone, and spares an integration that stays: it keeps its own', async () => {
    const { plan, forgetKeys, addressSpares } = rig({ chosen: [SCORE], addresses: true })
    expect(await deleteSiteData(plan, ORIGIN)).toEqual({ ok: true, failed: [] })
    expect(forgetKeys.mock.calls.map(([principal]) => principal)).toEqual([ORIGIN, principalOf(SCORE)])
    expect(addressSpares).toEqual([[principalOf(DASH), principalOf(FEED)]])
  })

  it('spares a ticked integration whose removal was refused: it is still installed', async () => {
    const { plan, forgetKeys } = rig({ chosen: [SCORE], addresses: true, refuse: [SCORE] })
    const report = await deleteSiteData(plan, ORIGIN)
    expect(report.ok).toBe(false)
    expect(forgetKeys.mock.calls.map(([principal]) => principal)).toEqual([ORIGIN])
  })

  it('keeps every address, and counts them, when they were not ticked', async () => {
    const { plan, forgetKeys, kept } = rig({ chosen: [SCORE] })
    expect(await deleteSiteData(plan, ORIGIN)).toEqual({ ok: true, failed: [] })
    expect(forgetKeys).not.toHaveBeenCalled()
    expect(kept).toHaveBeenCalledExactlyOnceWith(2)
  })

  it('runs after the integrations went and the site\'s announces were withdrawn, and before its storage', async () => {
    const { plan, calls } = rig({ chosen: [SCORE], addresses: true })
    await deleteSiteData(plan, ORIGIN)
    expect(calls.indexOf(`keys ${ORIGIN}`)).toBeGreaterThan(calls.indexOf(`files ${ORIGIN}`))
  })

  it('tells the person, without a way to try again, when the node could not be asked', async () => {
    quiet()
    const { plan } = rig({ addresses: true, keysOutcome: 'not-reachable' })
    const report = await deleteSiteData(plan, ORIGIN)
    expect(report.ok).toBe(false)
    expect(report.ok === false && report.failed).toEqual([])
    expect(report.ok === false && report.later?.[0]).toContain('next time the node runs')
  })
})

describe('what a Delete forgets of the wallet connections and address choices', () => {
  it('spares every installed integration, the ticked ones too: a removal can be refused, and then it stays with its grants', async () => {
    const { plan, connections } = rig({ chosen: [SCORE] })
    await deleteSiteData(plan, ORIGIN)
    expect(connections.forget).toHaveBeenCalledExactlyOnceWith(ORIGIN, [principalOf(SCORE), principalOf(DASH), principalOf(FEED)])
  })

  it('spares them in a private window too', async () => {
    const { plan, connections } = rig({ privateSession: true })
    await deleteSiteData(plan, ORIGIN)
    expect(connections.forget).toHaveBeenCalledExactlyOnceWith(ORIGIN, [principalOf(SCORE), principalOf(DASH), principalOf(FEED)])
  })

  it('forgets the connections of a ticked integration once it is gone, and only of those', async () => {
    const { plan, connections } = rig({ chosen: [SCORE, FEED] })
    await deleteSiteData(plan, ORIGIN)
    expect(connections.forgetPrincipals).toHaveBeenCalledExactlyOnceWith([principalOf(SCORE), principalOf(FEED)])
  })

  it('keeps the connections of a ticked integration whose removal was refused: it is still installed, and the Delete says so', async () => {
    const error = quiet()
    const { plan, connections } = rig({ chosen: [SCORE, FEED], refuse: [SCORE] })
    expect(await deleteSiteData(plan, ORIGIN)).toEqual({ ok: false, failed: ['integrations'] })
    error.mockRestore()
    expect(connections.forgetPrincipals).toHaveBeenCalledExactlyOnceWith([principalOf(FEED)])
  })

  it('forgets nothing more when nothing was ticked', async () => {
    const { plan, connections } = rig()
    await deleteSiteData(plan, ORIGIN)
    expect(connections.forgetPrincipals).not.toHaveBeenCalled()
  })

  it('leaves the site\'s own choices with its grants when the permissions step failed, and still forgets what a removed integration held', async () => {
    const error = quiet()
    const { plan, connections } = rig({ chosen: [SCORE], permissionsFail: true })
    expect(await deleteSiteData(plan, ORIGIN)).toEqual({ ok: false, failed: ['permissions', 'wallet connections and address choices'] })
    error.mockRestore()
    expect(connections.forget).not.toHaveBeenCalled()
    expect(connections.forgetPrincipals).toHaveBeenCalledExactlyOnceWith([principalOf(SCORE)])
  })
})

describe('what a Delete does while the file of wallet connections could not be read', () => {
  const first = async (options: Options = {}) => {
    const error = quiet()
    const owed = options.owed ?? new Map()
    const made = rig({ chosen: [SCORE, FEED], connectionsUnread: true, ...options, owed })
    const report = await deleteSiteData(made.plan, ORIGIN)
    error.mockRestore()
    return { ...made, owed, report }
  }

  it('tells the person to set the file aside, and offers no Try again: a second Delete in the same run cannot read the file either', async () => {
    const { report, remove } = await first()
    expect(report).toEqual({ ok: false, failed: [], later: [CONNECTIONS_NOT_READ_WORDS] })
    expect(remove).toHaveBeenCalledTimes(2)
  })

  it('owes nothing of what it removed once the wallet wrote the forget down: the file the person sets aside is replaced by one whose records are theirs', async () => {
    const { owed, report } = await first({ connectionsUnread: 'owed' })
    expect(report).toEqual({ ok: false, failed: [], later: [CONNECTIONS_OWED_DELETE_WORDS] })
    expect(owed.get(ORIGIN)).toBeUndefined()
    const later = rig({ owed, entries: [] })
    expect(await deleteSiteData(later.plan, ORIGIN)).toEqual({ ok: true, failed: [] })
    expect(later.connections.forgetPrincipals).not.toHaveBeenCalled()
  })

  it('keeps owing them, in the run, when the wallet could neither read its file nor write the forget down, and forgets them once it can', async () => {
    const { owed } = await first()
    expect(owed.get(ORIGIN)).toEqual([principalOf(SCORE), principalOf(FEED)])
    const again = await first({ owed, entries: [] })
    expect(again.report).toEqual({ ok: false, failed: [], later: [CONNECTIONS_NOT_READ_WORDS] })
    expect(owed.get(ORIGIN)).toEqual([principalOf(SCORE), principalOf(FEED)])
    const later = rig({ owed, entries: [] })
    expect(await deleteSiteData(later.plan, ORIGIN)).toEqual({ ok: true, failed: [] })
    expect(later.connections.forgetPrincipals).toHaveBeenCalledExactlyOnceWith([principalOf(SCORE), principalOf(FEED)])
    expect(owed.size).toBe(0)
  })

  it('still names the step when the wallet fails for another reason, and owes the connections to the next Delete of the site in the run', async () => {
    const error = quiet()
    const owed: OwedPrincipals = new Map()
    const made = rig({ chosen: [SCORE], owed })
    made.connections.forgetPrincipals.mockImplementationOnce(() => { throw new Error('the address choices could not be forgotten') })
    expect(await deleteSiteData(made.plan, ORIGIN)).toEqual({ ok: false, failed: ['wallet connections of the integrations removed'] })
    error.mockRestore()
    expect(owed.get(ORIGIN)).toEqual([principalOf(SCORE)])
    const later = rig({ owed, entries: [] })
    expect(await deleteSiteData(later.plan, ORIGIN)).toEqual({ ok: true, failed: [] })
    expect(later.connections.forgetPrincipals).toHaveBeenCalledExactlyOnceWith([principalOf(SCORE)])
    expect(owed.size).toBe(0)
  })

  it('keeps owing them while the wallet has not started, and pays them once it has', async () => {
    const owed: OwedPrincipals = new Map()
    const made = rig({ chosen: [SCORE], owed, noWallet: true })
    expect(await deleteSiteData(made.plan, ORIGIN)).toEqual({ ok: true, failed: [] })
    expect(owed.get(ORIGIN)).toEqual([principalOf(SCORE)])
    const later = rig({ owed, entries: [] })
    await deleteSiteData(later.plan, ORIGIN)
    expect(later.connections.forgetPrincipals).toHaveBeenCalledExactlyOnceWith([principalOf(SCORE)])
    expect(owed.size).toBe(0)
  })

  it('pays them once: a Delete made after the wallet forgot them forgets nothing more', async () => {
    const owed: OwedPrincipals = new Map()
    const made = rig({ chosen: [SCORE], owed })
    await deleteSiteData(made.plan, ORIGIN)
    const later = rig({ owed, entries: [] })
    await deleteSiteData(later.plan, ORIGIN)
    expect(made.connections.forgetPrincipals).toHaveBeenCalledTimes(1)
    expect(later.connections.forgetPrincipals).not.toHaveBeenCalled()
  })
})

describe('what a Delete does with the records of the site this version cannot read', () => {
  it('sets them aside first, before any other step, when the question left them ticked', async () => {
    const { plan, calls } = rig({ setAside: { ok: true }, chosen: [SCORE] })
    expect(await deleteSiteData(plan, ORIGIN)).toEqual({ ok: true, failed: [] })
    expect(calls[0]).toBe('set aside')
    expect(calls.filter((call) => call === 'set aside')).toHaveLength(1)
  })

  it('leaves them alone when the person unticked them', async () => {
    const { plan, calls } = rig()
    await deleteSiteData(plan, ORIGIN)
    expect(calls).not.toContain('set aside')
  })

  it('names the step when they could not be set aside, and goes on with the rest as an unticked Delete would', async () => {
    const error = quiet()
    const { plan, calls } = rig({ setAside: { ok: false, reason: 'not-saved', detail: 'the disk refused' } })
    const report = await deleteSiteData(plan, ORIGIN)
    error.mockRestore()
    expect(report).toEqual({ ok: false, failed: ['the records this version of Orivon cannot read, set aside'] })
    expect(calls.some((call) => call.startsWith('forget '))).toBe(true)
  })

  it('names the step when they were set aside and not everything they held was forgotten', async () => {
    const error = quiet()
    const { plan } = rig({ setAside: { ok: true, leftover: 'the choice' } })
    expect(await deleteSiteData(plan, ORIGIN)).toEqual({ ok: false, failed: ['the records this version of Orivon cannot read, set aside'] })
    error.mockRestore()
  })

  it('takes none of it as a failure when the site had none by then, or in a private window', async () => {
    expect(await deleteSiteData(rig({ setAside: { ok: false, reason: 'unknown-entry' } }).plan, ORIGIN)).toEqual({ ok: true, failed: [] })
    expect(await deleteSiteData(rig({ setAside: { ok: false, reason: 'private-session' } }).plan, ORIGIN)).toEqual({ ok: true, failed: [] })
  })

  it('forgets the connections of what the records held once they are gone: the step that spares the principals of installed things no longer spares theirs', async () => {
    const GHOST = `integration:${ORIGIN}#ghost`
    let unread = { principals: [GHOST] as readonly string[], unnamed: false }
    const { plan, connections } = rig({ setAside: { ok: true }, onSetAside: () => { unread = { principals: [], unnamed: false } }, get unread () { return unread } })
    await deleteSiteData(plan, ORIGIN)
    expect(connections.forget).toHaveBeenCalledExactlyOnceWith(ORIGIN, [principalOf(SCORE), principalOf(DASH), principalOf(FEED)])
  })
})

describe('what a Delete says of the files a removed integration kept in the IPFS node', () => {
  it('names them when the node did not let go, though the integration is gone', async () => {
    const error = quiet()
    const { plan, entries } = rig({ chosen: [SCORE], keptFilesRemain: [SCORE] })
    const report = await deleteSiteData(plan, ORIGIN)
    expect(report).toEqual({ ok: false, failed: [], later: [expect.stringContaining('deleting again does not retry them')] })
    expect(report.ok ? [] : report.later).toEqual([expect.stringContaining('along with everything else the node keeps for other sites and integrations')])
    error.mockRestore()
    expect(entries().some((entry) => entry.id === SCORE)).toBe(false)
  })

  it('says nothing when it did, and nothing of an integration that stays', async () => {
    const { plan } = rig({ chosen: [SCORE] })
    expect(await deleteSiteData(plan, ORIGIN)).toEqual({ ok: true, failed: [] })
  })
})

describe('what a Delete says of the files folder a removed integration left', () => {
  it('names its own step when the folder could not be deleted, though the integration is gone, beside what the node kept', async () => {
    const error = quiet()
    const { plan, entries } = rig({ chosen: [SCORE, FEED], folderRemains: [SCORE], keptFilesRemain: [FEED] })
    const report = await deleteSiteData(plan, ORIGIN)
    expect(report).toEqual({ ok: false, failed: [], later: [expect.stringContaining('deleting again does not retry them'), expect.stringContaining('files folder of an integration this Delete removed could not be deleted')] })
    expect(error.mock.calls.flat().join('\n')).toContain('files folders of the integrations removed')
    error.mockRestore()
    expect(entries().some((entry) => entry.id === SCORE || entry.id === FEED)).toBe(false)
  })

  it('says nothing of the folder when the removal deleted it, and nothing of one that stays', async () => {
    const { plan } = rig({ chosen: [SCORE] })
    expect(await deleteSiteData(plan, ORIGIN)).toEqual({ ok: true, failed: [] })
  })

  it('says it once, and no more, when a second Delete of the site finds nothing left to say', async () => {
    const error = quiet()
    const { plan } = rig({ chosen: [SCORE], folderRemains: [SCORE] })
    expect(await deleteSiteData(plan, ORIGIN)).toMatchObject({ ok: false })
    expect(await deleteSiteData(plan, ORIGIN)).toEqual({ ok: true, failed: [] })
    error.mockRestore()
  })
})

describe('what a Delete forgets in the wallet for an integration whose removal already did', () => {
  it('tells the person the forget is written down, and asks the wallet nothing again for the integration whose removal wrote it', async () => {
    const owed: OwedPrincipals = new Map()
    const { plan, connections } = rig({ chosen: [SCORE], walletOwed: [SCORE], owed })
    expect(await deleteSiteData(plan, ORIGIN)).toEqual({ ok: false, failed: [], later: [CONNECTIONS_OWED_DELETE_WORDS] })
    expect(connections.forgetPrincipals).not.toHaveBeenCalled()
    expect(owed.get(ORIGIN)).toBeUndefined()
  })

  it('still forgets the connections of another integration it removed, and says the words once', async () => {
    const owed: OwedPrincipals = new Map()
    const { plan, connections } = rig({ chosen: [SCORE, FEED], walletOwed: [SCORE], owed })
    expect(await deleteSiteData(plan, ORIGIN)).toEqual({ ok: false, failed: [], later: [CONNECTIONS_OWED_DELETE_WORDS] })
    expect(connections.forgetPrincipals).toHaveBeenCalledExactlyOnceWith([principalOf(FEED)])
  })

  it('forgets once more, harmlessly, for an integration whose removal forgot: the wallet has nothing left of it', async () => {
    const { plan, connections } = rig({ chosen: [SCORE] })
    expect(await deleteSiteData(plan, ORIGIN)).toEqual({ ok: true, failed: [] })
    expect(connections.forgetPrincipals).toHaveBeenCalledExactlyOnceWith([principalOf(SCORE)])
  })
})

describe('what a Delete says when the libraries and files its integrations left could not be released', () => {
  it('tells the person Orivon tries again, with the steps after it still run', async () => {
    const error = quiet()
    const { plan, grant } = rig({ chosen: [SCORE], release: 'stuck' })
    expect(await deleteSiteData(plan, ORIGIN)).toEqual({ ok: false, failed: [], later: [expect.stringContaining('next time it starts')] })
    error.mockRestore()
    expect(grant).toHaveBeenCalledTimes(1)
  })

  it('does not tell the person Orivon tries again when the site was not written down for a start, and offers no way out that cannot apply', async () => {
    const error = quiet()
    const { plan } = rig({ chosen: [SCORE], release: 'unfinished' })
    const report = await deleteSiteData(plan, ORIGIN)
    error.mockRestore()
    expect(report).toEqual({ ok: false, failed: [], later: [expect.stringContaining('does not try again when it starts')] })
    expect(report.ok ? [] : report.later).toEqual([expect.stringContaining('Deleting the site again tries once more, but only while the site is still listed in Settings')])
    expect(report.ok ? [] : report.later).toEqual([expect.not.stringContaining('next time it starts')])
    expect(report.ok ? [] : report.later).toEqual([expect.not.stringContaining('removing one of its integrations')])
  })

  it('says nothing when the site stays or held nothing', async () => {
    expect(await deleteSiteData(rig({ release: 'stays' }).plan, ORIGIN)).toEqual({ ok: true, failed: [] })
    expect(await deleteSiteData(rig({ release: 'released' }).plan, ORIGIN)).toEqual({ ok: true, failed: [] })
  })
})

describe('the list the dashboard in use reads', () => {
  it('is given back to a dashboard that stays installed, remembered', async () => {
    const { plan, grant } = rig({ chosen: [SCORE] })
    await deleteSiteData(plan, ORIGIN)
    expect(grant).toHaveBeenCalledExactlyOnceWith(ORIGIN, expect.anything(), { decision: 'remembered', groups: [{ code: INTEGRATION_LIST_CODE, groups: ['read'] }] })
  })

  it('is given back for this time in a private window', async () => {
    const { plan, grant } = rig({ privateSession: true })
    await deleteSiteData(plan, ORIGIN)
    expect(grant).toHaveBeenCalledExactlyOnceWith(ORIGIN, expect.anything(), { decision: 'this-time', groups: [{ code: INTEGRATION_LIST_CODE, groups: ['read'] }] })
  })

  it('is not given back to a dashboard the Delete removed', async () => {
    const { plan, grant } = rig({ chosen: [DASH] })
    await deleteSiteData(plan, ORIGIN)
    expect(grant).not.toHaveBeenCalled()
  })

  it('is given back to a dashboard whose removal was ticked and refused: it is still installed and in use', async () => {
    const error = quiet()
    const { plan, grant } = rig({ chosen: [DASH], refuse: [DASH] })
    await deleteSiteData(plan, ORIGIN)
    error.mockRestore()
    expect(grant).toHaveBeenCalledTimes(1)
  })

  it('is not given back when the person had switched it off, whether remembered or in a private window', async () => {
    const remembered = rig({ listHeld: false })
    await deleteSiteData(remembered.plan, ORIGIN)
    expect(remembered.grant).not.toHaveBeenCalled()
    const priv = rig({ listHeld: false, privateSession: true })
    await deleteSiteData(priv.plan, ORIGIN)
    expect(priv.grant).not.toHaveBeenCalled()
  })

  it('is given back once, to the Delete that found it held, not to the next one', async () => {
    const { plan, grant } = rig()
    await deleteSiteData(plan, ORIGIN)
    await deleteSiteData({ refusals: [], steps: plan.steps.filter((step) => step.name !== 'what its dashboard held') }, ORIGIN)
    expect(grant).toHaveBeenCalledTimes(1)
  })

  it('is not given to a site whose dashboard is not the one in use', async () => {
    const entries = profile().map((entry) => entry.id === DASH ? { ...entry, state: 'idle' as const } : entry.id === 'builtin:newtab' ? { ...entry, state: 'on' as const } : entry)
    const { plan, grant } = rig({ entries })
    await deleteSiteData(plan, ORIGIN)
    expect(grant).not.toHaveBeenCalled()
  })
})

describe('what a Delete forgets of an integration whose row this build cannot read', () => {
  const KEPT = `${ORIGIN}#future`

  it('spares the files and the wallet choices of the principal the row names', async () => {
    const { plan, forgetCodeFiles, connections } = rig({ unread: { principals: [principalOf(KEPT)], unnamed: false }, keeping: [principalOf(KEPT)] })
    expect(await deleteSiteData(plan, ORIGIN)).toEqual({ ok: true, failed: [] })
    expect(forgetCodeFiles.mock.calls.map(([principal]) => principal)).toEqual([ORIGIN])
    expect(connections.forget).toHaveBeenCalledExactlyOnceWith(ORIGIN, expect.arrayContaining([principalOf(KEPT), principalOf(SCORE)]))
  })

  it('forgets no integration of the site when a row names no principal, forgets the site\'s own wallet choices, and says so', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { plan, forgetCodeFiles, connections } = rig({ unread: { principals: [], unnamed: true }, keeping: [principalOf(KEPT)] })
    expect(await deleteSiteData(plan, ORIGIN)).toEqual({ ok: true, failed: [] })
    expect(forgetCodeFiles.mock.calls.map(([principal]) => principal)).toEqual([ORIGIN])
    expect(connections.forget).not.toHaveBeenCalled()
    expect(connections.forgetPrincipals).toHaveBeenCalledExactlyOnceWith([ORIGIN])
    expect(warn).not.toHaveBeenCalled()
    warn.mockRestore()
  })

  describe('is noted for the report, once for each Delete that spares something of the site', () => {
    const noted: NewProblem[] = []
    const NOTE = { area: 'integration', code: 'delete-spared', summary: 'A Delete left the libraries, shared copies, files and wallet choices of a site alone because an entry this version of Orivon cannot read may be theirs.', detail: ORIGIN }
    beforeEach(() => { noted.length = 0; setProblemNoter((problem) => { noted.push(problem); return 'note' }) })
    afterEach(() => { setProblemNoter(() => undefined) })

    it('by its first call, and not by the next', () => {
      const spared = sparedNoter()
      expect(noted).toEqual([])
      spared(ORIGIN)
      spared(ORIGIN)
      expect(noted).toEqual([NOTE])
    })

    it('in its own words and under a code of its own when only readable entries past the most this version reads hold the site', () => {
      const spared = sparedNoter((origin) => origin === ORIGIN)
      spared(ORIGIN)
      expect(noted).toEqual([{ area: 'integration', code: 'delete-spared-past-cap', summary: 'A Delete left the libraries, shared copies, files and wallet choices of a site alone because an older entry past the most this version of Orivon reads may be theirs.', detail: ORIGIN }])
    })

    it('when the files of an integration that a row may own are spared, and once although the wallet step spares too', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      const { plan } = rig({ unread: { principals: [], unnamed: true }, keeping: [principalOf(KEPT)], connected: [principalOf(KEPT)], spared: sparedNoter() })
      expect(await deleteSiteData(plan, ORIGIN)).toEqual({ ok: true, failed: [] })
      expect(noted).toEqual([NOTE])
      vi.restoreAllMocks()
    })

    it('when only the wallet choices of the principal the row names are spared', async () => {
      const { plan, spared } = rig({ unread: { principals: [principalOf(KEPT)], unnamed: false }, connected: [principalOf(KEPT)], spared: sparedNoter() })
      expect(await deleteSiteData(plan, ORIGIN)).toEqual({ ok: true, failed: [] })
      expect(spared).toHaveBeenCalledExactlyOnceWith(ORIGIN)
      expect(noted).toEqual([NOTE])
    })

    it('when only the address choice of the principal the row names is spared, a connection or not', async () => {
      const { plan, spared } = rig({ unread: { principals: [principalOf(KEPT)], unnamed: false }, choices: [principalOf(KEPT)], spared: sparedNoter() })
      expect(await deleteSiteData(plan, ORIGIN)).toEqual({ ok: true, failed: [] })
      expect(spared).toHaveBeenCalledExactlyOnceWith(ORIGIN)
      expect(noted).toEqual([NOTE])
    })

    it('not when the choices and connections held are the site\'s, an installed integration\'s or another site\'s: the Delete forgot all it holds', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      const other = `integration:https://other.example#x`
      const { plan, spared } = rig({ chosen: [SCORE, DASH, FEED], unread: { principals: [], unnamed: true }, connected: [principalOf(SCORE), other], choices: [ORIGIN, principalOf(DASH), other], spared: sparedNoter() })
      expect(await deleteSiteData(plan, ORIGIN)).toEqual({ ok: true, failed: [] })
      expect(spared).not.toHaveBeenCalled()
      expect(noted).toEqual([])
      vi.restoreAllMocks()
    })

    describe('by the release of the site, which stays only because of a row this build cannot read', () => {
      const adder = (): IntegrationEntry => row(`${ORIGIN}#adder`, 'library', 'adder')
      const kept = { principals: [] as string[], unnamed: true }
      const all = [SCORE, DASH, FEED]

      it('when every integration of the site is removed and a library of it is left', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {})
        const { plan, spared } = rig({ chosen: all, entries: [...profile(), adder()], unread: kept, spared: sparedNoter() })
        expect(await deleteSiteData(plan, ORIGIN)).toEqual({ ok: true, failed: [] })
        expect(spared).toHaveBeenCalledExactlyOnceWith(ORIGIN)
        expect(noted).toEqual([NOTE])
        vi.restoreAllMocks()
      })

      it('when every integration is removed and the files the site ran from are left', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {})
        const { plan, spared } = rig({ chosen: all, files: true, unread: kept, spared: sparedNoter() })
        expect(await deleteSiteData(plan, ORIGIN)).toEqual({ ok: true, failed: [] })
        expect(spared).toHaveBeenCalledExactlyOnceWith(ORIGIN)
        expect(noted).toEqual([NOTE])
        vi.restoreAllMocks()
      })

      it('not when the site holds no library and no files: nothing was left alone', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {})
        const { plan, spared } = rig({ chosen: all, unread: kept, spared: sparedNoter() })
        expect(await deleteSiteData(plan, ORIGIN)).toEqual({ ok: true, failed: [] })
        expect(spared).not.toHaveBeenCalled()
        expect(noted).toEqual([])
        vi.restoreAllMocks()
      })

      it('not while an integration of the site stays, ticked or refused, since that is why the libraries and files stay', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {})
        const left = rig({ chosen: [SCORE], entries: [...profile(), adder()], files: true, unread: kept, spared: sparedNoter() })
        expect(await deleteSiteData(left.plan, ORIGIN)).toEqual({ ok: true, failed: [] })
        const refused = rig({ chosen: all, refuse: [FEED], entries: [...profile(), adder()], files: true, unread: kept, spared: sparedNoter() })
        expect((await deleteSiteData(refused.plan, ORIGIN)).ok).toBe(false)
        expect(left.spared).not.toHaveBeenCalled()
        expect(refused.spared).not.toHaveBeenCalled()
        expect(noted).toEqual([])
        vi.restoreAllMocks()
      })

      it('not in a private window, which stays for its own reason', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {})
        const { plan, spared } = rig({ chosen: all, privateSession: true, entries: [...profile(), adder()], files: true, unread: kept, spared: sparedNoter() })
        expect(await deleteSiteData(plan, ORIGIN)).toEqual({ ok: true, failed: [] })
        expect(spared).not.toHaveBeenCalled()
        vi.restoreAllMocks()
      })

      it('once, with the step that spares the files of the principal the row names', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {})
        const { plan, spared } = rig({ chosen: all, entries: [...profile(), adder()], keeping: [principalOf(KEPT)], files: true, unread: { principals: [principalOf(KEPT)], unnamed: false }, spared: sparedNoter() })
        expect(await deleteSiteData(plan, ORIGIN)).toEqual({ ok: true, failed: [] })
        expect(spared.mock.calls.length).toBeGreaterThanOrEqual(2)
        expect(noted).toEqual([NOTE])
        vi.restoreAllMocks()
      })
    })

    it('not when a refusal stopped the Delete before its steps', async () => {
      const { plan, spared } = rig({ unread: { principals: [], unnamed: true }, keeping: [principalOf(KEPT)], spared: sparedNoter() })
      expect(await deleteSiteData({ ...plan, refusals: [() => 'It is open.'] }, ORIGIN)).toEqual({ ok: false, failed: [], refused: 'It is open.' })
      expect(spared).not.toHaveBeenCalled()
      expect(noted).toEqual([])
    })
  })

  it('does the same at every Delete of that site, so the site\'s own choices are never held by the row', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { plan, connections } = rig({ unread: { principals: [], unnamed: true } })
    expect(await deleteSiteData(plan, ORIGIN)).toEqual({ ok: true, failed: [] })
    expect(await deleteSiteData(plan, ORIGIN)).toEqual({ ok: true, failed: [] })
    expect(connections.forgetPrincipals.mock.calls).toEqual([[[ORIGIN]], [[ORIGIN]]])
    expect(connections.forget).not.toHaveBeenCalled()
    vi.restoreAllMocks()
  })
})

describe('the shared libraries a Delete lets go of', () => {
  const withLibrary = (): IntegrationEntry[] => [...profile(), { ...row(`${ORIGIN}#adder`, 'library', 'adder'), declaration: { type: 'library', id: 'adder', name: 'adder', hash: 'a'.repeat(64) } } as unknown as IntegrationEntry]
  const copy = (usedBy: readonly string[]): LibraryRecord => ({ id: 'adder', version: '1', sha256: 'a'.repeat(64), bytes: 1, firstFetchMs: 1, usedBy })
  const stepOf = (held: boolean, forgetSite: (origin: string, spare?: ReadonlySet<string>) => Promise<void>, chosen: readonly string[] = [SCORE, DASH, FEED], copies: readonly LibraryRecord[] = [], spared: (origin: string) => void = () => {}) => {
    const entries = withLibrary()
    const registry = { entries: () => entries, privateSession: false, holdsUnreadable: () => held, blockedFiles: () => [] }
    const named = namedLibraries(registry, ORIGIN, [`${ORIGIN}#adder`])
    return { named, step: sharedLibrariesStep({ integrations: () => registry, libraries: () => ({ forgetSite, list: () => copies }), chosen, named, spared }) }
  }

  it('are let go of by the site, sparing the copies of the libraries the question did not name', async () => {
    const forgetSite = vi.fn(async () => {})
    const { named, step } = stepOf(false, forgetSite)
    expect([...named]).toEqual([`${ORIGIN}#adder`])
    await step.run(ORIGIN)
    expect(forgetSite).toHaveBeenCalledExactlyOnceWith(ORIGIN, new Set())
  })

  it('are named by none and let go of by none while a row this build cannot read may be an integration or a library of the site', async () => {
    const forgetSite = vi.fn(async () => {})
    const { named, step } = stepOf(true, forgetSite)
    expect([...named]).toEqual([])
    await step.run(ORIGIN)
    expect(forgetSite).not.toHaveBeenCalled()
  })

  it('say nothing for a copy an integration of the site that stays keeps whatever the row is, and say so for one the row alone makes them leave', async () => {
    const spared = vi.fn()
    await stepOf(true, vi.fn(async () => {}), [SCORE], [copy([ORIGIN])], spared).step.run(ORIGIN)
    expect(spared).not.toHaveBeenCalled()
    await stepOf(true, vi.fn(async () => {}), undefined, [copy([ORIGIN])], spared).step.run(ORIGIN)
    expect(spared).toHaveBeenCalledExactlyOnceWith(ORIGIN)
  })

  it('say so for a copy no row shows, although an integration of the site stays: the row may be its library', async () => {
    const spared = vi.fn()
    await stepOf(true, vi.fn(async () => {}), [SCORE], [{ ...copy([ORIGIN]), sha256: 'c'.repeat(64) }], spared).step.run(ORIGIN)
    expect(spared).toHaveBeenCalledExactlyOnceWith(ORIGIN)
  })

  it('say so when they leave a copy the site was served, and say nothing when the site was served none', async () => {
    const spared = vi.fn()
    await stepOf(true, vi.fn(async () => {}), undefined, [copy(['https://other.example'])], spared).step.run(ORIGIN)
    expect(spared).not.toHaveBeenCalled()
    await stepOf(true, vi.fn(async () => {}), undefined, [copy(['https://other.example', ORIGIN])], spared).step.run(ORIGIN)
    expect(spared).toHaveBeenCalledExactlyOnceWith(ORIGIN)
    await stepOf(false, vi.fn(async () => {}), undefined, [copy([ORIGIN])], spared).step.run(ORIGIN)
    expect(spared).toHaveBeenCalledTimes(1)
  })
})

describe('what a Delete asks of the install service', () => {
  it('passes the libraries the person was shown to the removal and to the release, and nothing else of the site', async () => {
    const remove = vi.fn(async () => ({ ok: true as const, bundleReleased: false }))
    const releaseIfLast = vi.fn(async () => 'released' as const)
    const shown = new Set([`${ORIGIN}#adder`])
    const holdsFiles = vi.fn(async () => true)
    const deps = installBackedDeps(() => ({ remove, releaseIfLast, holdsFiles }), shown)
    await deps.remove(SCORE)
    await deps.releaseIfLast(ORIGIN)
    expect(await deps.holdsFiles(ORIGIN)).toBe(true)
    expect(remove).toHaveBeenCalledExactlyOnceWith(SCORE, shown)
    expect(releaseIfLast).toHaveBeenCalledExactlyOnceWith(ORIGIN, shown)
    expect(holdsFiles).toHaveBeenCalledExactlyOnceWith(ORIGIN)
  })

  it('reads the install service when it is asked, since it is published after the shell exists, and answers for a build that has none', async () => {
    let install: ReturnType<Parameters<typeof installBackedDeps>[0]> = undefined
    const deps = installBackedDeps(() => install, new Set())
    expect(await deps.remove(SCORE)).toEqual({ ok: false, reason: 'not available' })
    expect(await deps.releaseIfLast(ORIGIN)).toBe('stays')
    expect(await deps.holdsFiles(ORIGIN)).toBe(false)
    const releaseIfLast = vi.fn(async () => 'released' as const)
    install = { remove: vi.fn(), releaseIfLast } as never
    expect(await deps.releaseIfLast(ORIGIN)).toBe('released')
  })
})

describe('the libraries a Delete releases and the shared copies it leaves installed', () => {
  const library = (id: string, hash: string): IntegrationEntry => ({ id: `${ORIGIN}#${id}`, origin: ORIGIN, name: id, type: 'library', key: 'library', builtIn: false, state: 'on', declaration: { type: 'library', id, name: id, library: `lib.${id}@1.0.0`, module: 'lib/x.wasm', hash }, widget: undefined }) as unknown as IntegrationEntry
  const withLibraries = (): IntegrationEntry[] => [...profile(), library('adder', 'a'.repeat(64)), library('second', 'b'.repeat(64))]
  const registry = (entries: IntegrationEntry[], privateSession = false, holdsUnreadable = false) => ({ entries: () => entries, privateSession, holdsUnreadable: () => holdsUnreadable })
  const everyIntegration = [SCORE, DASH, FEED]

  it('are every copy while an integration of the site stays, whatever was shown', () => {
    expect([...sparedCopies(registry(withLibraries()), ORIGIN, [SCORE], new Set([`${ORIGIN}#adder`, `${ORIGIN}#second`]))].sort()).toEqual(['a'.repeat(64), 'b'.repeat(64)])
  })

  it('are the copies of the libraries that were not shown once no integration stays, and the shown ones go', () => {
    expect([...sparedCopies(registry(withLibraries()), ORIGIN, everyIntegration, new Set([`${ORIGIN}#adder`]))]).toEqual(['b'.repeat(64)])
    expect([...sparedCopies(registry(withLibraries()), ORIGIN, everyIntegration, new Set([`${ORIGIN}#adder`, `${ORIGIN}#second`]))]).toEqual([])
  })

  it('are named only from the libraries the site holds, so a page cannot name one of another site or one that is not a library', () => {
    const foreign = { ...library('foreign', 'c'.repeat(64)), id: 'https://other.example#foreign', origin: 'https://other.example' } as IntegrationEntry
    const named = [`${ORIGIN}#adder`, 'https://other.example#foreign', `${ORIGIN}#absent`, SCORE]
    expect([...namedLibraries(registry([...withLibraries(), foreign]), ORIGIN, named)]).toEqual([`${ORIGIN}#adder`])
    expect([...namedLibraries(registry(withLibraries()), ORIGIN, [])]).toEqual([])
  })

  it('are none named for a site that holds a row this build cannot read, which may be one of its libraries or an integration that uses one', () => {
    expect([...namedLibraries(registry(withLibraries(), false, true), ORIGIN, [`${ORIGIN}#adder`])]).toEqual([])
  })

  it('are none named in a private window, or where the install service has no registry', () => {
    expect([...namedLibraries(registry(withLibraries(), true), ORIGIN, [`${ORIGIN}#adder`])]).toEqual([])
    expect([...namedLibraries(undefined, ORIGIN, [`${ORIGIN}#adder`])]).toEqual([])
  })

  it('are none in a private window, or where the install service has no registry, which hold no libraries', () => {
    expect([...sparedCopies(registry(withLibraries(), true), ORIGIN, [], new Set())]).toEqual([])
    expect([...sparedCopies(undefined, ORIGIN, [], new Set())]).toEqual([])
  })
})

describe('the steps the runner builds', () => {
  const noted: NewProblem[] = []
  beforeEach(() => { noted.length = 0; setProblemNoter((problem) => { noted.push(problem); return 'note' }) })
  afterEach(() => { setProblemNoter(() => undefined) })

  const copy: LibraryRecord = { id: 'adder', version: '1', sha256: 'a'.repeat(64), bytes: 1, firstFetchMs: 1, usedBy: [ORIGIN] }
  const built = (unnamed: boolean, usedBy: readonly string[], pastCap = false) => {
    const registry = { entries: profile, privateSession: false, namedUnreadPrincipalsOf: () => ({ principals: [], unnamed }), holdsUnreadable: () => unnamed, blockedFiles: () => [] }
    const { integration, sharedLibraries } = stepsThatSpare({
      lastingAddresses: { chosen: false, blocked: () => false, principalsOf: () => [], forget: async () => 'gone', kept: () => {} },
      chosen: [],
      integrations: () => registry,
      pastCapOnly: () => pastCap,
      principalsKeepingFor: () => [ORIGIN, principalOf(`${ORIGIN}#future`)],
      forgetCodeFiles: async () => {},
      connections: () => ({ forget: () => {}, forgetPrincipals: () => {}, list: () => [] }),
      choicePrincipals: () => [],
      owed: new Map(),
      setAsideChosen: false,
      setAside: async () => ({ ok: true }),
      permissionsFailed: new Set(),
      broker: () => undefined,
      remove: async () => ({ ok: true }),
      releaseIfLast: async () => 'stays',
      holdsFiles: async () => false
    }, { libraries: () => ({ forgetSite: async () => {}, list: () => [{ ...copy, usedBy }] }), named: new Set() })
    return { refusals: [], steps: stepsAround(integration, sharedLibraries) } satisfies DeletePlan
  }

  it('note a Delete that two of them spare once, for the report', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await deleteSiteData(built(true, [ORIGIN]), ORIGIN)).toEqual({ ok: true, failed: [] })
    expect(noted.map((problem) => problem.code)).toEqual(['delete-spared'])
    vi.restoreAllMocks()
  })

  it('note a Delete that only one of them spares', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await deleteSiteData(built(true, ['https://other.example']), ORIGIN)).toEqual({ ok: true, failed: [] })
    expect(noted.map((problem) => problem.code)).toEqual(['delete-spared'])
    vi.restoreAllMocks()
  })

  it('note nothing for a site that holds no row this build cannot read', async () => {
    expect(await deleteSiteData(built(false, [ORIGIN]), ORIGIN)).toEqual({ ok: true, failed: [] })
    expect(noted).toEqual([])
  })

  it('say a site held only by entries past the most this version reads in the words of that, once', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await deleteSiteData(built(true, [ORIGIN], true), ORIGIN)).toEqual({ ok: true, failed: [] })
    expect(noted.map((problem) => problem.code)).toEqual(['delete-spared-past-cap'])
    expect(noted[0]?.summary).toContain('past the most this version of Orivon reads')
    vi.restoreAllMocks()
  })
})
