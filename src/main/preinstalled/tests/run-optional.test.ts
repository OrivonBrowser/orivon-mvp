// A listed site may name ids it can do without: a refusal that stops the install of all of them is followed by the install of the others, so one integration of a package never keeps the rest out.
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import type { InstallRunResult, InstallRunner } from '../../integrations/install-runner.js'
import { createRig, standardDeclaration, tradeFile } from '../../integrations/tests/install-rig.js'
import type { Rig } from '../../integrations/tests/install-rig.js'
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
