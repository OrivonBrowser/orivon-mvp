import { describe, expect, it, vi } from 'vitest'
import type { CodeGrantPlan } from '../../../broker/use-contracts.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { INTEGRATION_LIST_CODE } from '../../dashboard/dashboard-commands.js'
import { deleteSiteData, permissionsStep } from '../delete-site-data.js'
import type { DeletePlan, IntegrationRemoval } from '../delete-site-data.js'
import { deleteStepsOf } from '../delete-plan.js'
import { integrationSteps } from '../integration-steps.js'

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
  readonly permissionsFail?: boolean
  readonly entries?: IntegrationEntry[]
  readonly release?: 'stays' | 'released' | 'stuck'
  /** Whether the site held the list grant when the Delete began (default true). */
  readonly listHeld?: boolean
  /** What the rows of the site that this build cannot read name (default none). */
  readonly unread?: { readonly principals: readonly string[], readonly unnamed: boolean }
  /** Extra principals the IPFS node has files kept for, beside the site's and its three integrations. */
  readonly keeping?: readonly string[]
}

function rig (options: Options = {}) {
  let entries = options.entries ?? profile()
  const calls: string[] = []
  const forgetCodeFiles = vi.fn(async (principal: string) => { calls.push(`files ${principal}`) })
  const connections = {
    forget: vi.fn((origin: string, keeping?: readonly string[]) => { calls.push(`forget ${origin} keeping ${JSON.stringify(keeping)}`) }),
    forgetPrincipals: vi.fn((principals: readonly string[]) => { calls.push(`forget principals ${JSON.stringify(principals)}`) })
  }
  const grant = vi.fn((_origin: string, _plan: CodeGrantPlan, _decision: unknown) => { calls.push('list granted') })
  let held = options.listHeld !== false
  const broker = { use: { plan: () => listGrant(held), grant, granted: () => held ? [{ code: INTEGRATION_LIST_CODE, group: 'read' }] : [] } }
  const permissionsFailed = new Set<string>()
  const remove = vi.fn(async (id: string): Promise<IntegrationRemoval> => {
    if (options.refuse?.includes(id) === true) return { ok: false, reason: 'host-running' }
    entries = entries.filter((entry) => entry.id !== id)
    return options.keptFilesRemain?.includes(id) === true ? { ok: true, keptFilesRemain: true } : { ok: true }
  })
  const steps = integrationSteps({
    chosen: options.chosen ?? [],
    integrations: () => ({ entries: () => entries, privateSession: options.privateSession === true, unreadPrincipalsOf: () => options.unread ?? { principals: [], unnamed: false } }),
    principalsKeepingFor: () => [ORIGIN, principalOf(SCORE), principalOf(DASH), principalOf(FEED), ...options.keeping ?? []],
    forgetCodeFiles,
    connections: () => connections,
    permissionsFailed,
    broker: () => broker as never,
    remove,
    releaseIfLast: async () => options.release ?? 'stays'
  })
  // The runner's order, with the permissions step that takes the site's own code grants (the list grant with them) and nothing else of the Delete.
  const nothing = (name: string) => ({ name, run: () => {} })
  const plan: DeletePlan = {
    refusals: [],
    steps: deleteStepsOf({
      integration: steps,
      offlineDownload: nothing('offline download'),
      offlineServing: nothing('offline serving'),
      permissions: permissionsStep(() => { held = false; if (options.permissionsFail === true) throw new Error('disk') }, permissionsFailed),
      sharedLibraries: nothing('shared libraries'),
      choices: nothing('choices'),
      loadChoices: nothing('load choices'),
      confirmedGrants: nothing('confirmed grants'),
      accountSpecific: nothing('account specific'),
      onTheFly: nothing('on the fly'),
      extensions: nothing('extensions'),
      browserStorage: nothing('browser storage'),
      files: nothing('files'),
      list: nothing('list')
    })
  }
  return { plan, calls, grant, connections, forgetCodeFiles, remove, entries: () => entries }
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

describe('what a Delete says when the libraries and files its integrations left could not be released', () => {
  it('tells the person Orivon tries again, with the steps after it still run', async () => {
    const error = quiet()
    const { plan, grant } = rig({ chosen: [SCORE], release: 'stuck' })
    expect(await deleteSiteData(plan, ORIGIN)).toEqual({ ok: false, failed: [], later: [expect.stringContaining('next time it starts')] })
    error.mockRestore()
    expect(grant).toHaveBeenCalledTimes(1)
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

  it('forgets no integration of the site when a row names no principal, forgets the site\'s own, and says so', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { plan, forgetCodeFiles, connections } = rig({ unread: { principals: [], unnamed: true }, keeping: [principalOf(KEPT)] })
    expect(await deleteSiteData(plan, ORIGIN)).toEqual({ ok: false, failed: ['wallet connections and address choices'] })
    expect(forgetCodeFiles.mock.calls.map(([principal]) => principal)).toEqual([ORIGIN])
    expect(connections.forget).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('cannot read'))
    warn.mockRestore()
  })
})
