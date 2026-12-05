// A listed site may name ids it can do without: a refusal that stops the install of all of them is followed by the install of the others, so one integration of a package never keeps the rest out.
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import type { InstallRunResult, InstallRunner } from '../../integrations/install-runner.js'
import { createRig, standardDeclaration, tradeFile } from '../../integrations/tests/install-rig.js'
import type { Rig } from '../../integrations/tests/install-rig.js'
import { resolverOf } from '../../integrations/tests/name-call-world.js'
import { createPreinstallRecord } from '../record.js'
import { createPreinstaller } from '../run.js'
import { listedFrom } from './site-fixture.js'

const rigs: Rig[] = []
afterEach(() => {
  for (const made of rigs.splice(0)) made.dispose()
  setProblemNoter(() => undefined)
})

const EXTRA: Integration = { type: 'catalogue', id: 'extra', name: 'Extra', feed: 'https://feed.example/list.json' }
const rig = (): Rig => { const made = createRig({ site: { integrations: [standardDeclaration(), EXTRA], files: { 'trade.json': tradeFile() } } }); rigs.push(made); return made }

const ORIGIN = 'https://app.example.com'
const installed = (ids: readonly string[]): InstallRunResult => ({ outcome: 'installed', ids: ids.map((id) => `${ORIGIN}#${id}`), bundleHash: undefined })
const refusedFor = (code: string, words: string): InstallRunResult => ({ outcome: 'refused', refusals: [{ code, words }] }) as InstallRunResult

/** A runner that answers each install by what the ids hold, and notes what it was asked. */
function setup (answer: (ids: readonly string[]) => InstallRunResult) {
  const problems: NewProblem[] = []
  setProblemNoter((problem) => { problems.push(problem); return 'note' })
  const requests: Array<readonly string[]> = []
  const runner: InstallRunner = { install: async (request) => { requests.push(request.ids ?? []); return answer(request.ids ?? []) } }
  const record = createPreinstallRecord({ userData: undefined, log: () => {} })
  const base = { record, privateSession: false, runnerFor: vi.fn(() => runner), log: () => {} }
  return { problems, requests, record, base }
}

const sitesOf = async (optional: readonly string[] | undefined): Promise<Awaited<ReturnType<typeof listedFrom>>> => {
  const listed = await listedFrom(rig(), ['trade', 'extra'])
  return { ...listed, site: { ...listed.site, ...(optional === undefined ? {} : { optional }) } }
}

describe('a listed site with ids it may do without', () => {
  it('is added without them when the install that held them was refused, and says what was refused', async () => {
    const { base, requests, problems, record } = setup((ids) => ids.includes('extra') ? refusedFor('sends-out', 'Extra cannot use your keys.') : installed(ids))
    const listed = await sitesOf(['extra'])
    expect(await createPreinstaller({ ...base, sites: [listed] }).run()).toEqual([{ origin: ORIGIN, outcome: 'installed' }])
    expect(requests).toEqual([['trade', 'extra'], ['trade']])
    expect(record.outcomeOf(ORIGIN)).toBe('installed')
    expect(problems.map((problem) => problem.code)).toEqual(['preinstall-refused:notice'])
    expect(problems[0]?.summary).toContain('Extra cannot use your keys.')
  })

  it('is refused for the ones it needs, when they are what the second install is refused for', async () => {
    const { base, requests, record } = setup(() => refusedFor('sends-out', 'Trade cannot use your keys.'))
    const listed = await sitesOf(['extra'])
    expect(await createPreinstaller({ ...base, sites: [listed] }).run()).toEqual([{ origin: ORIGIN, outcome: 'refused-sends-out' }])
    expect(requests).toEqual([['trade', 'extra'], ['trade']])
    expect(record.outcomeOf(ORIGIN)).toBe('refused-sends-out')
  })

  it('is tried once, as before, when it names none or when it names every id', async () => {
    for (const optional of [undefined, [], ['trade', 'extra']]) {
      const { base, requests } = setup(() => refusedFor('sends-out', 'No.'))
      const listed = await sitesOf(optional)
      expect(await createPreinstaller({ ...base, sites: [listed] }).run()).toEqual([{ origin: ORIGIN, outcome: 'refused-sends-out' }])
      expect(requests).toEqual([['trade', 'extra']])
    }
  })

  it('is present when the profile holds all of it, with no second install', async () => {
    const { base, requests } = setup(() => refusedFor('already-added', 'Added already.'))
    const listed = await sitesOf(['extra'])
    expect(await createPreinstaller({ ...base, sites: [listed] }).run()).toEqual([{ origin: ORIGIN, outcome: 'present' }])
    expect(requests).toEqual([['trade', 'extra']])
  })
})

// `PacketListing.optional` is a list the build carries for the packages it ships. A site the person adds, from its address, a store or an update, has no such list: a manifest that names ids it may
// do without is read as any manifest is, and an integration a rule refuses still refuses the install of the whole site, with nothing asked and nothing written.
describe('a list of ids to do without that an installed site carries', () => {
  const KEYS = [{ code: 'ETH_NET_0_1_READONLY', why: 'Reads.' }, { code: 'ETH_0_1', why: 'Signs.' }, { code: 'ETH_NET_0_1', why: 'Sends.' }]
  const resolver = (): Integration => resolverOf(undefined, { entry: 'resolver.html', uses: KEYS }) as Integration
  const site = (): Rig => {
    const made = createRig({ site: { integrations: [standardDeclaration(), resolver()], files: { 'trade.json': tradeFile(), 'resolver.html': '<!doctype html><title>resolver</title>' }, manifest: { optional: ['demo'] } } })
    rigs.push(made)
    return made
  }

  it('is not read: the install is refused whole and the integration it names is not left out', async () => {
    const made = site()
    const result = await made.runner.install({ hintedUrl: ORIGIN })
    expect(result.outcome).toBe('refused')
    expect(result.outcome === 'refused' ? result.refusals.map((refusal) => refusal.code) : []).toContain('sends-out')
    expect(made.asked).toEqual([])
    expect(made.integrations.entries().filter((entry) => !entry.builtIn)).toEqual([])
    expect(made.integrations.grants.list()).toEqual([])
  })

  it('is not read for a request that names the ids either', async () => {
    const made = site()
    expect((await made.runner.install({ hintedUrl: ORIGIN, ids: ['trade', 'demo'] })).outcome).toBe('refused')
    expect(made.integrations.entries().filter((entry) => !entry.builtIn)).toEqual([])
  })
})
