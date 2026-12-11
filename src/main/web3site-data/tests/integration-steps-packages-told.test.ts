import { describe, expect, it, vi } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { deleteSiteData } from '../delete-site-data.js'
import type { DeleteStep, IntegrationRemoval } from '../delete-site-data.js'
import { deleteStepsOf } from '../delete-plan.js'
import { integrationSteps } from '../integration-steps.js'

// What a Delete tells the packages' main sides: the principals it ended, once, after the removals, and never one that stays installed.
const ORIGIN = 'https://site.example'
const SCORE = `${ORIGIN}#score`
const DASH = `${ORIGIN}#dash`
const GONE = `integration:${ORIGIN}#kept`
const OTHER_SITE = 'integration:https://other.example#kept'
const principalOf = (id: string): string => `integration:${id}`

const row = (id: string, type: IntegrationEntry['type']): IntegrationEntry =>
  ({ id, principal: principalOf(id), origin: ORIGIN, name: id, type, key: type, builtIn: false, state: 'on', declaration: undefined, widget: undefined }) as unknown as IntegrationEntry

interface Options {
  readonly chosen?: readonly string[]
  readonly refuse?: readonly string[]
  readonly privateSession?: boolean
  readonly keepId?: boolean
  readonly unread?: { readonly principals: readonly string[], readonly unnamed: boolean }
  readonly noTell?: boolean
  readonly noRegistry?: boolean
  readonly alsoKeeping?: readonly string[]
  readonly tell?: (ended: readonly string[]) => void
}

const nothing = (name: string): DeleteStep => ({ name, run: () => {} })

function rig (options: Options = {}) {
  let entries = [row(SCORE, 'web3-score'), row(DASH, 'dashboard')]
  const calls: string[] = []
  const tell = vi.fn((ended: readonly string[]) => { calls.push('tell'); options.tell?.(ended) })
  const remove = vi.fn(async (id: string): Promise<IntegrationRemoval> => {
    calls.push(`remove ${id}`)
    if (options.refuse?.includes(id) === true) return { ok: false, reason: 'host-running' }
    entries = entries.filter((entry) => entry.id !== id)
    return { ok: true }
  })
  const steps = integrationSteps({
    chosen: options.chosen ?? [],
    integrations: () => options.noRegistry === true
      ? undefined
      : {
          entries: () => entries,
          privateSession: options.privateSession === true,
          namedUnreadPrincipalsOf: () => options.unread ?? { principals: [], unnamed: false },
          holdsUnreadable: () => (options.unread?.principals.length ?? 0) > 0 || options.unread?.unnamed === true
        },
    principalsKeepingFor: () => [ORIGIN, principalOf(SCORE), principalOf(DASH), GONE, ...options.unread?.principals ?? [], ...options.alsoKeeping ?? []],
    forgetCodeFiles: async (principal) => { calls.push(`files ${principal}`) },
    ...(options.keepId === true ? { keepId: true } : {}),
    connections: () => undefined,
    owed: new Map(),
    setAsideChosen: false,
    setAside: async () => ({ ok: true }),
    choicePrincipals: () => [],
    permissionsFailed: new Set(),
    broker: () => undefined,
    spared: () => {},
    remove,
    releaseIfLast: async () => 'stays',
    holdsFiles: async () => false,
    ...(options.noTell === true ? {} : { tell })
  })
  const plan = {
    refusals: [],
    steps: deleteStepsOf({
      integration: steps,
      offlineDownload: nothing('offline download'),
      offlineServing: nothing('offline serving'),
      permissions: nothing('permissions'),
      sharedLibraries: nothing('shared libraries'),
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
  return { plan, calls, tell }
}

describe('what a Delete tells the packages', () => {
  it('tells once which principals it ended: the site\'s own, the ones that kept files and those of the integrations it removed, and none that stays', async () => {
    const { plan, tell, calls } = rig({ chosen: [SCORE] })
    expect(await deleteSiteData(plan, ORIGIN)).toEqual({ ok: true, failed: [] })
    expect(tell).toHaveBeenCalledTimes(1)
    expect(tell.mock.calls[0]?.[0]).toEqual([ORIGIN, GONE, principalOf(SCORE)])
    // After the removal, so the integration that went is among them; the one that stays is not.
    expect(calls.indexOf('tell')).toBeGreaterThan(calls.indexOf(`remove ${SCORE}`))
  })

  it('tells the site\'s own principal when it added nothing and nothing of it kept files', async () => {
    const { plan, tell } = rig()
    await deleteSiteData(plan, ORIGIN)
    expect(tell.mock.calls[0]?.[0]).toEqual([ORIGIN, GONE])
  })

  it('does not tell the principal of an integration whose removal was refused: it is still installed and keeps what it holds', async () => {
    const { plan, tell } = rig({ chosen: [SCORE], refuse: [SCORE] })
    const done = await deleteSiteData(plan, ORIGIN)
    expect(done.ok).toBe(false)
    expect(tell.mock.calls[0]?.[0]).toEqual([ORIGIN, GONE])
  })

  it('does not tell a principal a row this build cannot read names, whose files the Delete spares', async () => {
    const spared = principalOf('https://site.example#future')
    const { plan, tell } = rig({ unread: { principals: [spared], unnamed: false } })
    await deleteSiteData(plan, ORIGIN)
    expect(tell.mock.calls[0]?.[0]).toEqual([ORIGIN, GONE])
  })

  it('tells nothing in a private window', async () => {
    const { plan, tell } = rig({ chosen: [SCORE], privateSession: true })
    expect(await deleteSiteData(plan, ORIGIN)).toEqual({ ok: true, failed: [] })
    expect(tell).not.toHaveBeenCalled()
  })

  it('tells only the integrations the Delete removed when the person kept the site\'s id: a removal ends their principals whatever the box says, and the site\'s own and the kept files\' stay untold', async () => {
    const { plan, tell } = rig({ chosen: [SCORE], keepId: true })
    expect(await deleteSiteData(plan, ORIGIN)).toEqual({ ok: true, failed: [] })
    expect(tell).toHaveBeenCalledTimes(1)
    expect(tell.mock.calls[0]?.[0]).toEqual([principalOf(SCORE)])
  })

  it('tells nothing when the person kept the site\'s id and no integration went with the Delete', async () => {
    const { plan, tell } = rig({ keepId: true })
    expect(await deleteSiteData(plan, ORIGIN)).toEqual({ ok: true, failed: [] })
    expect(tell).not.toHaveBeenCalled()
  })

  it('never tells the principal of another site, whatever a step listed for this one', async () => {
    const { plan, tell } = rig({ chosen: [SCORE], alsoKeeping: [OTHER_SITE, 'https://other.example'] })
    await deleteSiteData(plan, ORIGIN)
    expect(tell.mock.calls[0]?.[0]).toEqual([ORIGIN, GONE, principalOf(SCORE)])
    expect(tell.mock.calls[0]?.[0]).not.toContain(OTHER_SITE)
    expect(tell.mock.calls[0]?.[0]).not.toContain('https://other.example')
  })

  it('tells only the site\'s own principal while the registry cannot be read: which integrations stay cannot be told', async () => {
    const { plan, tell } = rig({ noRegistry: true })
    await deleteSiteData(plan, ORIGIN)
    expect(tell.mock.calls[0]?.[0]).toEqual([ORIGIN])
  })

  it('runs as before where nothing is told to the packages', async () => {
    const { plan } = rig({ chosen: [SCORE], noTell: true })
    expect(await deleteSiteData(plan, ORIGIN)).toEqual({ ok: true, failed: [] })
  })

  it('is not changed by a telling that throws: the Delete is reported as it would be, and every other step ran', async () => {
    const { plan, calls } = rig({ chosen: [SCORE], tell: () => { throw new Error('a package failed') } })
    expect(await deleteSiteData(plan, ORIGIN)).toEqual({ ok: true, failed: [] })
    expect(calls).toContain(`remove ${SCORE}`)
  })
})
