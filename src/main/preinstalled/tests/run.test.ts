import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import type { Integration } from '../../../contracts/index.js'
import type { InstallRunner, InstallRunResult } from '../../integrations/install-runner.js'
import { createRig, sha256, standardDeclaration, tradeFile } from '../../integrations/tests/install-rig.js'
import type { Rig } from '../../integrations/tests/install-rig.js'
import { createPreinstallRecord } from '../record.js'
import { createPreinstaller } from '../run.js'
import { readPacketFolder } from '../store.js'
import type { PreinstallDeps } from '../run.js'
import { listedFrom } from './site-fixture.js'

const rigs: Rig[] = []
afterEach(() => {
  for (const made of rigs.splice(0)) made.dispose()
  setProblemNoter(() => undefined)
})
const rig = (): Rig => { const made = createRig({ site: { integrations: [standardDeclaration()], files: { 'trade.json': tradeFile() } } }); rigs.push(made); return made }

const ORIGIN = 'https://app.example.com'
const installed: InstallRunResult = { outcome: 'installed', ids: [`${ORIGIN}#trade`], bundleHash: undefined }

function setup (first: InstallRunResult | Error = installed) {
  const problems: NewProblem[] = []
  setProblemNoter((problem) => { problems.push(problem); return 'note' })
  const requests: unknown[] = []
  const answer = { result: first }
  const runner: InstallRunner = { install: async (request) => { requests.push(request); if (answer.result instanceof Error) throw answer.result; return answer.result } }
  const record = createPreinstallRecord({ userData: undefined, log: () => {} })
  const base = { record, privateSession: false, runnerFor: vi.fn(() => runner), log: () => {} }
  return { problems, requests, record, base, answer }
}
const withSites = (base: ReturnType<typeof setup>['base'], sites: PreinstallDeps['sites']): PreinstallDeps => ({ ...base, sites })

describe('adding the sites a build lists', () => {
  it('adds a listed site once, asking the install for the ids the list names from the site\'s own address, and writes how it ended', async () => {
    const { base, requests, record } = setup()
    const listed = await listedFrom(rig(), ['trade'])
    const preinstaller = createPreinstaller(withSites(base, [listed]))
    expect(await preinstaller.run()).toEqual([{ origin: ORIGIN, outcome: 'installed' }])
    expect(requests).toEqual([{ hintedUrl: `${ORIGIN}/`, ids: ['trade'] }])
    expect(record.outcomeOf(ORIGIN)).toBe('installed')
  })

  it('settles the rows of a site once the install added them, and not when the install refused or the settling fails', async () => {
    const { base } = setup()
    const settle = vi.fn()
    const listed = await listedFrom(rig(), ['trade'])
    expect(await createPreinstaller({ ...withSites(base, [listed]), settle }).run()).toEqual([{ origin: ORIGIN, outcome: 'installed' }])
    expect(settle).toHaveBeenCalledWith(listed.site, ORIGIN)

    const refused = setup({ outcome: 'refused', refusals: [{ code: 'bundle-unavailable', words: 'Not now.' }] })
    const settleRefused = vi.fn()
    await createPreinstaller({ ...withSites(refused.base, [listed]), settle: settleRefused }).run()
    expect(settleRefused).not.toHaveBeenCalled()

    const failing = setup()
    const log = vi.fn()
    const outcome = await createPreinstaller({ ...withSites({ ...failing.base, log }, [listed]), settle: () => { throw new Error('boom') } }).run()
    expect(outcome).toEqual([{ origin: ORIGIN, outcome: 'installed' }])
    expect(log).toHaveBeenCalledWith(expect.stringContaining('boom'))
  })

  it('never tries a site again, so what the person removed stays removed', async () => {
    const { base, requests } = setup()
    const listed = await listedFrom(rig(), ['trade'])
    const preinstaller = createPreinstaller(withSites(base, [listed]))
    await preinstaller.run()
    expect(await preinstaller.run()).toEqual([])
    expect(requests).toHaveLength(1)
  })

  it('tries a site again that was only started when the browser went away', async () => {
    const { base, requests, record } = setup()
    record.start(ORIGIN)
    expect(await createPreinstaller(withSites(base, [await listedFrom(rig(), ['trade'])])).run()).toEqual([{ origin: ORIGIN, outcome: 'installed' }])
    expect(requests).toHaveLength(1)
    expect(record.triesOf(ORIGIN)).toBe(2)
  })

  it('does not try it a fourth time, and the third try says in its report that it will not be tried again', async () => {
    const refusal: InstallRunResult = { outcome: 'refused', refusals: [{ code: 'bundle-unavailable', words: 'Not now.' }] }
    const { base, requests, problems, record } = setup(refusal)
    const preinstaller = createPreinstaller(withSites(base, [await listedFrom(rig(), ['trade'])]))
    for (const _ of [1, 2, 3]) expect(await preinstaller.run()).toEqual([{ origin: ORIGIN, outcome: 'refused-bundle-unavailable' }])
    expect(await preinstaller.run()).toEqual([])
    expect(requests).toHaveLength(3)
    expect(record.triesOf(ORIGIN)).toBe(3)
    expect(problems.map((problem) => problem.detail)).toEqual([
      `${ORIGIN}: try 1 of 3, and it is tried again the next time the browser starts`,
      `${ORIGIN}: try 2 of 3, and it is tried again the next time the browser starts`,
      `${ORIGIN}: try 3 of 3, and it will not be tried again`
    ])
  })

  it('stops trying once a later try adds the site, and then never adds it again', async () => {
    const refusal: InstallRunResult = { outcome: 'refused', refusals: [{ code: 'bundle-unavailable', words: 'Not now.' }] }
    const { base, requests, answer, record } = setup(refusal)
    const preinstaller = createPreinstaller(withSites(base, [await listedFrom(rig(), ['trade'])]))
    expect(await preinstaller.run()).toEqual([{ origin: ORIGIN, outcome: 'refused-bundle-unavailable' }])
    answer.result = installed
    expect(await preinstaller.run()).toEqual([{ origin: ORIGIN, outcome: 'installed' }])
    expect(await preinstaller.run()).toEqual([])
    expect(requests).toHaveLength(2)
    expect(record.outcomeOf(ORIGIN)).toBe('installed')
  })

  it('counts a site whose integrations the profile already holds as added: nothing is reported, and it is not tried again', async () => {
    const held: InstallRunResult = { outcome: 'refused', refusals: [{ code: 'already-added', words: 'Trade is added already.' }] }
    const { base, requests, problems, record } = setup(held)
    const preinstaller = createPreinstaller(withSites(base, [await listedFrom(rig(), ['trade'])]))
    expect(await preinstaller.run()).toEqual([{ origin: ORIGIN, outcome: 'present' }])
    expect(problems).toEqual([])
    expect(record.outcomeOf(ORIGIN)).toBe('present')
    expect(record.mayTry(ORIGIN)).toBe(false)
    expect(await preinstaller.run()).toEqual([])
    expect(requests).toHaveLength(1)
  })

  it('still refuses a site when the install says something besides that it is added already, and tries it again', async () => {
    const mixed: InstallRunResult = { outcome: 'refused', refusals: [{ code: 'already-added', words: 'Trade is added already.' }, { code: 'declared-differently', words: 'Quote is added already, as an older version.' }] }
    const { base, requests, problems, record } = setup(mixed)
    const preinstaller = createPreinstaller(withSites(base, [await listedFrom(rig(), ['trade'])]))
    expect(await preinstaller.run()).toEqual([{ origin: ORIGIN, outcome: 'refused-already-added' }])
    expect(problems.map((problem) => problem.code)).toEqual(['preinstall-refused:already-added'])
    expect(record.mayTry(ORIGIN)).toBe(true)
    expect(await preinstaller.run()).toEqual([{ origin: ORIGIN, outcome: 'refused-already-added' }])
    expect(requests).toHaveLength(2)
  })

  it('is reported when the install was stopped, and tried again', async () => {
    const { base, problems, requests } = setup({ outcome: 'cancelled' })
    const preinstaller = createPreinstaller(withSites(base, [await listedFrom(rig(), ['trade'])]))
    expect(await preinstaller.run()).toEqual([{ origin: ORIGIN, outcome: 'cancelled' }])
    expect(await preinstaller.run()).toEqual([{ origin: ORIGIN, outcome: 'cancelled' }])
    expect(requests).toHaveLength(2)
    expect(problems.map((problem) => problem.code)).toEqual(['preinstall-refused:cancelled', 'preinstall-refused:cancelled'])
  })

  it('names in a report, once, a site whose three tries were all cut short, and does not try it', async () => {
    const { base, problems, requests, record } = setup()
    for (const _ of [1, 2, 3]) record.start(ORIGIN)
    const preinstaller = createPreinstaller(withSites(base, [await listedFrom(rig(), ['trade'])]))
    expect(await preinstaller.run()).toEqual([])
    expect(await preinstaller.run()).toEqual([])
    expect(requests).toEqual([])
    expect(problems.map((problem) => problem.code)).toEqual(['preinstall-refused:interrupted'])
    expect(problems[0]?.detail).toContain('will not be tried again')
    expect(record.outcomeOf(ORIGIN)).toBe('refused-interrupted')
  })

  it('adds nothing in a private session and writes nothing', async () => {
    const { base, requests, record } = setup()
    expect(await createPreinstaller({ ...withSites(base, [await listedFrom(rig(), ['trade'])]), privateSession: true }).run()).toEqual([])
    expect(requests).toEqual([])
    expect(record.mayTry(ORIGIN)).toBe(true)
    expect(record.triesOf(ORIGIN)).toBe(0)
  })

  it('adds nothing when the list of sites tried cannot be written, and says so in a report', async () => {
    const { base, requests, problems } = setup()
    const refusing = { ...base.record, start: () => false }
    await createPreinstaller({ ...withSites(base, [await listedFrom(rig(), ['trade'])]), record: refusing }).run()
    expect(requests).toEqual([])
    expect(problems.map((problem) => problem.code)).toEqual(['preinstall-not-recorded'])
  })
})

describe('the extensions a site carries follow the default profile', () => {
  const CRX = new Uint8Array([0x43, 0x72, 0x32, 0x34, 1, 2, 3, 4])
  const blocker = { type: 'extension', id: 'blocker', name: 'Blocker', crx: 'blocker.crx', hash: sha256(CRX) } as Integration
  const carrying = (...integrations: Integration[]): Rig => {
    const made = createRig({ site: { integrations, files: { 'blocker.crx': CRX, 'trade.json': tradeFile() } } })
    rigs.push(made)
    return made
  }

  it.each([[undefined], [true]])('adds the whole list when the extensions are on (%s), which is how a start with no word on it runs', async (withExtensions) => {
    const { base, requests } = setup()
    const listed = await listedFrom(carrying(blocker, standardDeclaration()), ['blocker', 'trade'])
    await createPreinstaller({ ...withSites(base, [listed]), ...(withExtensions === undefined ? {} : { withExtensions }) }).run()
    expect(requests).toEqual([{ hintedUrl: `${ORIGIN}/`, ids: ['blocker', 'trade'] }])
  })

  it('leaves the extension out of what it asks the install for when they are off, and adds the rest', async () => {
    const { base, requests, record } = setup()
    const listed = await listedFrom(carrying(blocker, standardDeclaration()), ['blocker', 'trade'])
    expect(await createPreinstaller({ ...withSites(base, [listed]), withExtensions: false }).run()).toEqual([{ origin: ORIGIN, outcome: 'installed' }])
    expect(requests).toEqual([{ hintedUrl: `${ORIGIN}/`, ids: ['trade'] }])
    expect(record.outcomeOf(ORIGIN)).toBe('installed')
  })

  it('skips a site that lists nothing but extensions when they are off: nothing is tried or written down, and a later start with them on adds it', async () => {
    const { base, requests, record, problems } = setup()
    const listed = await listedFrom(carrying(blocker), ['blocker'])
    expect(await createPreinstaller({ ...withSites(base, [listed]), withExtensions: false }).run()).toEqual([{ origin: ORIGIN, outcome: 'skipped' }])
    expect(requests).toEqual([])
    expect(problems).toEqual([])
    expect(record.outcomeOf(ORIGIN)).toBeUndefined()
    expect(record.triesOf(ORIGIN)).toBe(0)
    expect(await createPreinstaller({ ...withSites(base, [listed]), withExtensions: true }).run()).toEqual([{ origin: ORIGIN, outcome: 'installed' }])
    expect(requests).toEqual([{ hintedUrl: `${ORIGIN}/`, ids: ['blocker'] }])
  })

  it('still refuses a site whose files cannot be read, as it does with the extensions on, and writes the refusal down', async () => {
    const { base, requests, record, problems } = setup()
    const listed = { ...(await listedFrom(carrying(blocker), ['blocker'])), read: undefined }
    expect(await createPreinstaller({ ...withSites(base, [listed]), withExtensions: false }).run()).toEqual([{ origin: ORIGIN, outcome: 'refused-no-files' }])
    expect(requests).toEqual([])
    expect(problems.map((problem) => problem.code)).toEqual(['preinstall-refused:no-files'])
    expect(record.outcomeOf(ORIGIN)).toBe('refused-no-files')
  })
})

describe('a site that is not added', () => {
  it('is reported with the site and the reason, and recorded with that reason', async () => {
    const refusal: InstallRunResult = { outcome: 'refused', refusals: [{ code: 'bundle-unavailable', words: 'Not now.' }] }
    const { base, problems, record } = setup(refusal)
    const results = await createPreinstaller(withSites(base, [await listedFrom(rig(), ['trade'])])).run()
    expect(results).toEqual([{ origin: ORIGIN, outcome: 'refused-bundle-unavailable' }])
    expect(problems).toEqual([expect.objectContaining({ area: 'integration', code: 'preinstall-refused:bundle-unavailable', summary: expect.stringContaining('app.example.com') as string, detail: `${ORIGIN}: try 1 of 3, and it is tried again the next time the browser starts` })])
    expect(problems[0]?.summary).toContain('Not now.')
    expect(record.outcomeOf(ORIGIN)).toBe('refused-bundle-unavailable')
    expect(record.mayTry(ORIGIN)).toBe(true)
  })

  it('is reported when the build carried none of its files', async () => {
    const { base, problems, requests } = setup()
    const listed = await listedFrom(rig(), ['trade'])
    const results = await createPreinstaller(withSites(base, [{ site: listed.site, read: undefined }])).run()
    expect(results).toEqual([{ origin: ORIGIN, outcome: 'refused-no-files' }])
    expect(problems.map((problem) => problem.code)).toEqual(['preinstall-refused:no-files'])
    expect(requests).toEqual([])
  })

  it('is reported when its folder of the packet store cannot be read, and nothing is installed', async () => {
    const { base, problems, requests } = setup()
    const listed = await listedFrom(rig(), ['trade'])
    const gone = join(tmpdir(), `orivon-no-such-packet-${String(process.pid)}`)
    const results = await createPreinstaller(withSites(base, [{ site: listed.site, read: async () => await readPacketFolder(gone) }])).run()
    expect(results).toEqual([{ origin: ORIGIN, outcome: 'refused-no-files' }])
    expect(problems.map((problem) => problem.code)).toEqual(['preinstall-refused:no-files'])
    expect(requests).toEqual([])
  })

  it('is reported when a file of its folder changed after the build hashed it, and nothing is installed from them', async () => {
    const { base, problems, requests } = setup()
    const listed = await listedFrom(rig(), ['trade'])
    const files = new Map(await listed.read?.())
    files.set('/index.html', new TextEncoder().encode('<!doctype html><title>changed</title>'))
    const results = await createPreinstaller(withSites(base, [{ site: listed.site, read: async () => files }])).run()
    expect(results).toEqual([{ origin: ORIGIN, outcome: 'refused-other-files' }])
    expect(problems.map((problem) => problem.code)).toEqual(['preinstall-refused:other-files'])
    expect(requests).toEqual([])
  })

  it('is reported when the files are not the ones the list records, and nothing is installed from them', async () => {
    const { base, problems, requests } = setup()
    const listed = await listedFrom(rig(), ['trade'])
    const results = await createPreinstaller(withSites(base, [{ ...listed, site: { ...listed.site, bundleHash: `sha256:${'0'.repeat(64)}` } }])).run()
    expect(results).toEqual([{ origin: ORIGIN, outcome: 'refused-other-files' }])
    expect(problems.map((problem) => problem.code)).toEqual(['preinstall-refused:other-files'])
    expect(requests).toEqual([])
  })

  it('is reported when the install fails, and the next site is still tried', async () => {
    const { base, problems, requests } = setup(new Error('disk full'))
    const first = await listedFrom(rig(), ['trade'])
    const second = { ...first, site: { ...first.site, address: 'second.example', folder: 'second' } }
    const results = await createPreinstaller(withSites(base, [first, second])).run()
    expect(results.map((result) => result.outcome)).toEqual(['refused-error', 'refused-error'])
    expect(problems.map((problem) => problem.code)).toEqual(['preinstall-refused:error', 'preinstall-refused:error'])
    expect(requests).toHaveLength(2)
  })
})
