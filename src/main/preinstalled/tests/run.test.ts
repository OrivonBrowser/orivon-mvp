import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import type { Integration } from '../../../contracts/index.js'
import type { InstallRunner, InstallRunResult } from '../../integrations/install-runner.js'
import { createRig, sha256, standardDeclaration, tradeFile } from '../../integrations/tests/install-rig.js'
import type { Rig } from '../../integrations/tests/install-rig.js'
import { MAX_CUT_SHORT, MAX_PREINSTALL_TRIES, createPreinstallRecord, laterKey } from '../record.js'
import { createPreinstaller } from '../run.js'
import type { PreinstalledSite } from '../sites.js'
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

  it('sets how the rows start when the try before was cut short after they were added', async () => {
    const { base, record } = setup({ outcome: 'refused', refusals: [{ code: 'already-added', words: 'Already added.' }] })
    const settle = vi.fn()
    const listed = await listedFrom(rig(), ['trade'])
    record.start(ORIGIN)
    expect(await createPreinstaller({ ...withSites(base, [listed]), settle }).run()).toEqual([{ origin: ORIGIN, outcome: 'present' }])
    expect(settle).toHaveBeenCalledWith(listed.site, ORIGIN)
  })

  it('sets how the row of a later id starts when the try before was cut short after it was added, and leaves one the profile held before any try', async () => {
    const held: InstallRunResult = { outcome: 'refused', refusals: [{ code: 'already-added', words: 'Already added.' }] }
    for (const cutShort of [true, false]) {
      const { base, record } = setup(held)
      const settle = vi.fn()
      const listed = await listedFrom(rig(), ['trade'], { later: ['trade'], starts: { trade: { aheadOf: 'other' } } })
      record.finish(ORIGIN, 'installed', true)
      if (cutShort) record.start(laterKey(ORIGIN, 'trade'))
      await createPreinstaller({ ...withSites(base, [listed]), settle, holdsRows: () => true }).run()
      expect(record.outcomeOf(laterKey(ORIGIN, 'trade'))).toBe('present')
      expect(settle).toHaveBeenCalledTimes(cutShort ? 1 : 0)
    }
  })

  it('leaves the rows of a site the profile held before any try as they are', async () => {
    const { base } = setup({ outcome: 'refused', refusals: [{ code: 'already-added', words: 'Already added.' }] })
    const settle = vi.fn()
    await createPreinstaller({ ...withSites(base, [await listedFrom(rig(), ['trade'])]), settle }).run()
    expect(settle).not.toHaveBeenCalled()
  })

  it('never adds a declaration that runs a program on this computer: the rest of its site is added, and a site with nothing else is neither tried nor written down', async () => {
    const program = { type: 'network-node', id: 'chat', name: 'Chat', codes: ['LLM_0_1'], entry: 'node.html', capabilities: { native: { programs: [{ name: 'tool', title: 'Tool', file: 'tool', commands: { run: [] } }] } } } as unknown as Integration
    const made = createRig({ site: { integrations: [standardDeclaration(), program], files: { 'trade.json': tradeFile(), 'node.html': '<!doctype html>' } } })
    rigs.push(made)
    const both = setup()
    await createPreinstaller(withSites(both.base, [await listedFrom(made, ['trade', 'chat'])])).run()
    expect(both.requests).toEqual([{ hintedUrl: `${ORIGIN}/`, ids: ['trade'] }])

    for (const withExtensions of [true, false]) {
      const alone = setup()
      expect(await createPreinstaller({ ...withSites(alone.base, [await listedFrom(made, ['chat'])]), withExtensions }).run()).toEqual([{ origin: ORIGIN, outcome: 'skipped' }])
      expect(alone.requests).toEqual([])
      expect(alone.record.outcomeOf(ORIGIN)).toBeUndefined()
      expect(alone.record.triesOf(ORIGIN)).toBe(0)
      expect(alone.record.mayTry(ORIGIN)).toBe(true)
    }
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
    expect(record.triesOf(ORIGIN)).toBe(1)
  })

  it('does not try it a fourth time, and the third try says in its report that it will not be tried again', async () => {
    const refusal: InstallRunResult = { outcome: 'refused', refusals: [{ code: 'module-hash', words: 'Not this file.' }] }
    const { base, requests, problems, record } = setup(refusal)
    const preinstaller = createPreinstaller(withSites(base, [await listedFrom(rig(), ['trade'])]))
    for (const _ of [1, 2, 3]) expect(await preinstaller.run()).toEqual([{ origin: ORIGIN, outcome: 'refused-module-hash' }])
    expect(await preinstaller.run()).toEqual([])
    expect(requests).toHaveLength(3)
    expect(record.triesOf(ORIGIN)).toBe(3)
    expect(problems.map((problem) => problem.detail)).toEqual([
      `${ORIGIN}: try 1 of 3, and it is tried again the next time the browser starts`,
      `${ORIGIN}: try 2 of 3, and it is tried again the next time the browser starts`,
      `${ORIGIN}: try 3 of 3, and it will not be tried again`
    ])
  })

  it('says in the report of the last try that a site its caller retries at each start is tried again, and never that it will not be', async () => {
    const refusal: InstallRunResult = { outcome: 'refused', refusals: [{ code: 'module-hash', words: 'Not this file.' }] }
    const { base, problems } = setup(refusal)
    const asked: string[] = []
    const preinstaller = createPreinstaller({ ...withSites(base, [await listedFrom(rig(), ['trade'])]), retriedAtStart: async (origin) => { asked.push(origin); return true } })
    for (const _ of [1, 2, 3]) await preinstaller.run()
    expect(problems.map((problem) => problem.detail)).toEqual([
      `${ORIGIN}: try 1 of 3, and it is tried again the next time the browser starts`,
      `${ORIGIN}: try 2 of 3, and it is tried again the next time the browser starts`,
      `${ORIGIN}: try 3 of 3, and it is tried again the next time the browser starts, counting from none`
    ])
    expect(asked, 'asked only for the try that uses the count up').toEqual([ORIGIN])
    expect(problems.some((problem) => problem.detail?.includes('will not be tried again'))).toBe(false)
  })

  it('says a site whose starts were all cut short is tried again when its caller retries it at each start', async () => {
    const { base, problems, record } = setup()
    for (let start = 0; start < MAX_CUT_SHORT; start++) record.start(ORIGIN)
    await createPreinstaller({ ...withSites(base, [await listedFrom(rig(), ['trade'])]), retriedAtStart: async () => true }).run()
    expect(problems).toHaveLength(1)
    expect(problems[0]?.detail).toContain('is tried again the next time the browser starts')
    expect(problems[0]?.detail).not.toContain('will not be tried again')
  })

  it('tries a site again at every start while the source it reads does not answer, never counting those tries, and says so in its report', async () => {
    const silent: InstallRunResult = { outcome: 'refused', refusals: [{ code: 'feed-unreadable', words: 'This catalogue did not answer with a feed Orivon can read.' }] }
    const { base, requests, problems, record } = setup(silent)
    const preinstaller = createPreinstaller(withSites(base, [await listedFrom(rig(), ['trade'])]))
    for (const _ of [1, 2, 3, 4]) expect(await preinstaller.run()).toEqual([{ origin: ORIGIN, outcome: 'refused-feed-unreadable' }])
    expect(requests).toHaveLength(4)
    expect(record.triesOf(ORIGIN)).toBe(0)
    expect(record.mayTry(ORIGIN)).toBe(true)
    expect(problems.map((problem) => problem.detail)).toEqual(Array.from({ length: 4 }, () => `${ORIGIN}: it does not count as one of its 3 tries, so it is tried again`))
    expect(problems.some((problem) => problem.detail?.includes('will not be tried again'))).toBe(false)
  })

  it('still allows a third counted try after two wrong answers and one silent start, and stops after the third wrong answer', async () => {
    const wrong: InstallRunResult = { outcome: 'refused', refusals: [{ code: 'module-hash', words: 'Not this file.' }] }
    const silent: InstallRunResult = { outcome: 'refused', refusals: [{ code: 'feed-unreadable', words: 'This catalogue did not answer with a feed Orivon can read.' }] }
    const { base, requests, problems, record, answer } = setup(wrong)
    const preinstaller = createPreinstaller(withSites(base, [await listedFrom(rig(), ['trade'])]))
    await preinstaller.run()
    await preinstaller.run()
    answer.result = silent
    await preinstaller.run()
    expect(record.triesOf(ORIGIN)).toBe(2)
    expect(record.mayTry(ORIGIN)).toBe(true)
    answer.result = wrong
    expect(await preinstaller.run()).toEqual([{ origin: ORIGIN, outcome: 'refused-module-hash' }])
    expect(record.triesOf(ORIGIN)).toBe(3)
    expect(await preinstaller.run()).toEqual([])
    expect(requests).toHaveLength(4)
    expect(problems.map((problem) => problem.detail)).toEqual([
      `${ORIGIN}: try 1 of 3, and it is tried again the next time the browser starts`,
      `${ORIGIN}: try 2 of 3, and it is tried again the next time the browser starts`,
      `${ORIGIN}: it does not count as one of its 3 tries, so it is tried again`,
      `${ORIGIN}: try 3 of 3, and it will not be tried again`
    ])
  })

  it('counts the starts a crash cut short even when the try before them got no answer', async () => {
    const silent: InstallRunResult = { outcome: 'refused', refusals: [{ code: 'feed-unreadable', words: 'This catalogue did not answer with a feed Orivon can read.' }] }
    const { base, record } = setup(silent)
    const preinstaller = createPreinstaller(withSites(base, [await listedFrom(rig(), ['trade'])]))
    await preinstaller.run()
    for (let start = 0; start < MAX_CUT_SHORT; start++) record.start(ORIGIN)
    expect(record.mayTry(ORIGIN)).toBe(false)
    expect(await preinstaller.run()).toEqual([])
  })

  it('counts a refusal as a wrong answer when any of its reasons is one, so only a site every reason of which is silence is tried for free', async () => {
    const mixed: InstallRunResult = { outcome: 'refused', refusals: [{ code: 'feed-unreadable', words: 'This catalogue did not answer with a feed Orivon can read.' }, { code: 'module-hash', words: 'Not this file.' }] }
    const { base, record } = setup(mixed)
    const preinstaller = createPreinstaller(withSites(base, [await listedFrom(rig(), ['trade'])]))
    await preinstaller.run()
    expect(record.triesOf(ORIGIN)).toBe(1)
  })

  it('stops trying once a later try adds the site, and then never adds it again', async () => {
    const refusal: InstallRunResult = { outcome: 'refused', refusals: [{ code: 'module-hash', words: 'Not this file.' }] }
    const { base, requests, answer, record } = setup(refusal)
    const preinstaller = createPreinstaller(withSites(base, [await listedFrom(rig(), ['trade'])]))
    expect(await preinstaller.run()).toEqual([{ origin: ORIGIN, outcome: 'refused-module-hash' }])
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

  it('names in a report, once, a site whose tries were all cut short, and does not try it', async () => {
    const { base, problems, requests, record } = setup()
    for (let start = 0; start < MAX_CUT_SHORT; start++) record.start(ORIGIN)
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
    const refusal: InstallRunResult = { outcome: 'refused', refusals: [{ code: 'module-hash', words: 'Not this file.' }] }
    const { base, problems, record } = setup(refusal)
    const results = await createPreinstaller(withSites(base, [await listedFrom(rig(), ['trade'])])).run()
    expect(results).toEqual([{ origin: ORIGIN, outcome: 'refused-module-hash' }])
    expect(problems).toEqual([expect.objectContaining({ area: 'integration', code: 'preinstall-refused:module-hash', summary: expect.stringContaining('app.example.com') as string, detail: `${ORIGIN}: try 1 of 3, and it is tried again the next time the browser starts` })])
    expect(problems[0]?.summary).toContain('Not this file.')
    expect(record.outcomeOf(ORIGIN)).toBe('refused-module-hash')
    expect(record.mayTry(ORIGIN)).toBe(true)
  })

  it('carries what a check found of the refusal into the report, so a host that did not start says why', async () => {
    const refusal: InstallRunResult = { outcome: 'refused', refusals: [{ code: 'node-not-started', words: 'Orivon could not start Node to test it, so it is not added.', detail: 'its host did not start: no host can be started for it' }] }
    const { base, problems } = setup(refusal)
    await createPreinstaller(withSites(base, [await listedFrom(rig(), ['trade'])])).run()
    expect(problems.map((problem) => problem.detail)).toEqual([`${ORIGIN}: it does not count as one of its 3 tries, so it is tried again. Why: its host did not start: no host can be started for it`])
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

describe('a try that says nothing about the site', () => {
  const stopped = (reason?: string): InstallRunResult => ({ outcome: 'refused', refusals: [{ code: 'node-not-started', words: 'Orivon could not start it.', ...(reason === undefined ? {} : { detail: reason }) }] })

  it('is not counted, so the site is tried at every start however many there are, and is added by the first that gets through', async () => {
    const { base, requests, record, answer } = setup(stopped('restarting'))
    const preinstaller = createPreinstaller(withSites(base, [await listedFrom(rig(), ['trade'])]))
    for (let start = 1; start <= MAX_PREINSTALL_TRIES * 3; start++) expect(await preinstaller.run()).toEqual([{ origin: ORIGIN, outcome: 'refused-node-not-started' }])
    expect(requests).toHaveLength(MAX_PREINSTALL_TRIES * 3)
    expect(record.triesOf(ORIGIN)).toBe(0)
    expect(record.mayTry(ORIGIN)).toBe(true)
    answer.result = installed
    expect(await preinstaller.run()).toEqual([{ origin: ORIGIN, outcome: 'installed' }])
    expect(record.triesOf(ORIGIN)).toBe(1)
    expect(record.mayTry(ORIGIN)).toBe(false)
  })

  it('carries the reason the host gave into the report, which says the refusal is not counted', async () => {
    const { base, problems } = setup(stopped('the host of the node did not open: page did not load'))
    await createPreinstaller(withSites(base, [await listedFrom(rig(), ['trade'])])).run()
    expect(problems).toEqual([expect.objectContaining({ code: 'preinstall-refused:node-not-started', summary: expect.stringContaining('Orivon could not start it.') as string })])
    expect(problems[0]?.detail).toBe(`${ORIGIN}: it does not count as one of its 3 tries, so it is tried again. Why: the host of the node did not open: page did not load`)
  })

  it('keeps the reason to what a report can hold, and names the try as counted when the refusal is about the site', async () => {
    const long = 'x'.repeat(2_000)
    const refusal: InstallRunResult = { outcome: 'refused', refusals: [{ code: 'conformance-failed', words: 'It failed its tests.', detail: long }] }
    const { base, problems } = setup(refusal)
    await createPreinstaller(withSites(base, [await listedFrom(rig(), ['trade'])])).run()
    expect(problems[0]?.detail).toBe(`${ORIGIN}: try 1 of 3, and it is tried again the next time the browser starts. Why: ${'x'.repeat(300)}`)
  })

  it('is a lasting one when any refusal of the try is about the site: it counts, and the report names that refusal', async () => {
    const mixed: InstallRunResult = { outcome: 'refused', refusals: [{ code: 'node-not-started', words: 'Orivon could not start it.' }, { code: 'module-hash', words: 'Not this file.' }] }
    const { base, problems, record } = setup(mixed)
    expect(await createPreinstaller(withSites(base, [await listedFrom(rig(), ['trade'])])).run()).toEqual([{ origin: ORIGIN, outcome: 'refused-module-hash' }])
    expect(record.triesOf(ORIGIN)).toBe(1)
    expect(problems.map((problem) => problem.code)).toEqual(['preinstall-refused:module-hash'])
  })

  it('is not counted when the install was stopped either', async () => {
    const { base, record } = setup({ outcome: 'cancelled' })
    const preinstaller = createPreinstaller(withSites(base, [await listedFrom(rig(), ['trade'])]))
    for (let start = 1; start <= MAX_PREINSTALL_TRIES + 1; start++) await preinstaller.run()
    expect(record.triesOf(ORIGIN)).toBe(0)
    expect(record.mayTry(ORIGIN)).toBe(true)
  })

  it('is tried once more by `again`, which leaves every other site alone: the one added and the one refused for a lasting reason', async () => {
    const { base, requests, record } = setup()
    const listed = await listedFrom(rig(), ['trade'])
    const at = (address: string) => ({ ...listed, site: { ...listed.site, address, folder: address } })
    const outcomes: Record<string, InstallRunResult> = { 'done.example': installed, 'lasting.example': { outcome: 'refused', refusals: [{ code: 'module-hash', words: 'Not this file.' }] }, 'passing.example': stopped() }
    const runnerFor = (site: PreinstalledSite): InstallRunner => ({ install: async (request) => { requests.push(request); return outcomes[site.address] ?? installed } })
    const preinstaller = createPreinstaller({ ...base, runnerFor, sites: [at('done.example'), at('lasting.example'), at('passing.example')] })
    expect((await preinstaller.run()).map((result) => result.outcome)).toEqual(['installed', 'refused-module-hash', 'refused-node-not-started'])
    expect(requests).toHaveLength(3)
    outcomes['passing.example'] = installed
    expect(await preinstaller.again()).toEqual([{ origin: 'https://passing.example', outcome: 'installed' }])
    expect(requests).toHaveLength(4)
    expect(record.outcomeOf('https://lasting.example')).toBe('refused-module-hash')
    expect(await preinstaller.again()).toEqual([])
  })
})
