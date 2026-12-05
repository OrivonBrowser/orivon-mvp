import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createRig, standardDeclaration, tradeFile } from '../../integrations/tests/install-rig.js'
import type { Rig } from '../../integrations/tests/install-rig.js'
import { resolverDeclaration } from '../../integrations/tests/support.js'
import { noteGivenUp, resolverPacketsOf } from '../pending.js'
import { MAX_CUT_SHORT, MAX_PREINSTALL_TRIES, PREINSTALLED_FILE, createPreinstallRecord } from '../record.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { listedFrom } from './site-fixture.js'

const ORIGIN = 'https://app.example.com'
const rigs: Rig[] = []
const dirs: string[] = []
afterEach(() => {
  for (const made of rigs.splice(0)) made.dispose()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

async function listedResolver (namespaces: readonly string[]) {
  const made = createRig({ site: { integrations: [resolverDeclaration('names', namespaces), standardDeclaration()], files: { 'trade.json': tradeFile() } } })
  rigs.push(made)
  return await listedFrom(made, ['names', 'trade'])
}
const profile = (): string => { const dir = mkdtempSync(join(tmpdir(), 'orivon-pending-')); dirs.push(dir); return dir }

const closedOf = async (packets: Parameters<typeof resolverPacketsOf>[0], userData: string, privateSession = false) => await resolverPacketsOf(packets, userData, privateSession).closed()

describe('the namespaces of the name resolvers a build lists', () => {
  it('are closed until the record says the packet is added', async () => {
    const userData = profile()
    const closed = resolverPacketsOf([await listedResolver(['.eth', '.og'])], userData, false).closed
    expect([...await closed()].sort()).toEqual(['.eth', '.og'])
    const record = createPreinstallRecord({ userData, log: () => {} })
    record.start(ORIGIN)
    expect([...await closed()].sort(), 'a try under way is not an added packet').toEqual(['.eth', '.og'])
    record.finish(ORIGIN, 'installed', true)
    expect(await closed()).toEqual([])
  })

  it('stay closed while a try may be made again, after the packet is given up, and after a start cut short too often', async () => {
    const userData = profile()
    const packets = resolverPacketsOf([await listedResolver(['.eth'])], userData, false)
    const record = createPreinstallRecord({ userData, log: () => {} })
    record.start(ORIGIN)
    record.finish(ORIGIN, 'refused-error', true)
    expect(await packets.closed()).toEqual(['.eth'])
    expect(await packets.givenUp(), 'one counted try of three is not a give-up').toEqual([])
    for (let tries = 1; tries < MAX_PREINSTALL_TRIES; tries++) {
      record.start(ORIGIN)
      record.finish(ORIGIN, 'refused-error', true)
    }
    expect(await packets.closed(), 'its tries are spent').toEqual(['.eth'])
    expect(await packets.givenUp()).toEqual([{ origin: ORIGIN, namespaces: ['.eth'], outcome: 'refused-error' }])
    record.giveUp(ORIGIN, 'refused-error')
    expect(await packets.closed()).toEqual(['.eth'])
    const cut = profile()
    const cutPackets = resolverPacketsOf([await listedResolver(['.eth'])], cut, false)
    const cutRecord = createPreinstallRecord({ userData: cut, log: () => {} })
    for (let start = 0; start < MAX_CUT_SHORT; start++) cutRecord.start(ORIGIN)
    expect(await cutPackets.closed(), 'its starts were cut short').toEqual(['.eth'])
    expect((await cutPackets.givenUp()).map(({ namespaces }) => namespaces)).toEqual([['.eth']])
  })

  it('open only for a packet the record says was added, or the profile already held: the person\'s removal of it hands them to the engine row', async () => {
    const [first, second] = [profile(), profile()]
    for (const [userData, outcome] of [[first, 'installed'], [second, 'present']] as const) {
      const record = createPreinstallRecord({ userData, log: () => {} })
      record.start(ORIGIN)
      record.finish(ORIGIN, outcome, true)
      const packets = resolverPacketsOf([await listedResolver(['.eth'])], userData, false)
      expect(await packets.closed(), outcome).toEqual([])
      expect(await packets.givenUp(), outcome).toEqual([])
    }
  })

  it('never count a quit as a give-up: a try the browser ended is put back as it stood, however many there are', async () => {
    const userData = profile()
    const packets = resolverPacketsOf([await listedResolver(['.eth'])], userData, false)
    const record = createPreinstallRecord({ userData, log: () => {} })
    for (let quit = 0; quit < MAX_CUT_SHORT * 2; quit++) {
      record.start(ORIGIN)
      record.release(ORIGIN)
      expect(record.mayTry(ORIGIN)).toBe(true)
    }
    expect(await packets.givenUp()).toEqual([])
    expect(await packets.closed(), 'not added yet').toEqual(['.eth'])
    expect(await packets.reopen(), 'nothing was given up').toEqual([])
  })

  it('stay closed while the record cannot be read: nothing says the person removed the packet', async () => {
    const userData = profile()
    mkdirSync(join(userData, 'integrations'), { recursive: true })
    // A file a later build wrote is kept as it is, and answers that no site may be tried.
    writeFileSync(join(userData, 'integrations', PREINSTALLED_FILE), '{"version":999,"origins":[]}')
    const packets = resolverPacketsOf([await listedResolver(['.eth'])], userData, false)
    expect(await packets.closed()).toEqual(['.eth'])
    expect(await packets.givenUp()).toEqual([{ origin: ORIGIN, namespaces: ['.eth'], outcome: 'unreadable' }])
  })

  it('leave `*` out, since the engine row always holds it, and name nothing for a packet whose files are not the listed ones', async () => {
    const userData = profile()
    expect(await closedOf([await listedResolver(['*', '.eth'])], userData)).toEqual(['.eth'])
    const listed = await listedResolver(['.eth'])
    expect(await closedOf([{ ...listed, read: async () => new Map() }], userData)).toEqual([])
    expect(await closedOf([{ ...listed, read: undefined }], userData)).toEqual([])
    expect(await closedOf([{ ...listed, read: undefined }], userData, true)).toEqual([])
  })

  it('stay closed in a private session whatever the profile\'s record says, since it reads none and cannot tell a packet the person removed from one not added', async () => {
    const listed = await listedResolver(['*', '.eth', '.og'])
    for (const outcome of ['never tried', 'under way', 'refused', 'given up', 'installed'] as const) {
      const userData = profile()
      const record = createPreinstallRecord({ userData, log: () => {} })
      if (outcome === 'under way') record.start(ORIGIN)
      if (outcome === 'refused') { record.start(ORIGIN); record.finish(ORIGIN, 'refused-error', true) }
      if (outcome === 'given up') record.giveUp(ORIGIN, 'refused-error')
      if (outcome === 'installed') { record.start(ORIGIN); record.finish(ORIGIN, 'installed', true) }
      const privately = resolverPacketsOf([listed], userData, true)
      expect([...await privately.closed()].sort(), outcome).toEqual(['.eth', '.og'])
      expect(await privately.givenUp(), outcome).toEqual([])
      expect(await privately.reopen(), outcome).toEqual([])
      expect(createPreinstallRecord({ userData, log: () => {} }).outcomeOf(ORIGIN), `${outcome}: the record is as it was`).toBe(outcome === 'never tried' ? undefined : outcome === 'under way' ? 'started' : outcome === 'given up' || outcome === 'refused' ? 'refused-error' : 'installed')
    }
  })
})

describe('a packet that declares a namespace and that was given up', () => {
  it('is tried again once for each start, with none of its earlier tries counted, and stays closed until it is added', async () => {
    const userData = profile()
    const packets = resolverPacketsOf([await listedResolver(['.eth'])], userData, false)
    const record = createPreinstallRecord({ userData, log: () => {} })
    record.giveUp(ORIGIN, 'refused-error')
    expect(createPreinstallRecord({ userData, log: () => {} }).mayTry(ORIGIN)).toBe(false)
    expect(await packets.reopen()).toEqual([ORIGIN])
    const reopened = createPreinstallRecord({ userData, log: () => {} })
    expect(reopened.mayTry(ORIGIN)).toBe(true)
    expect(reopened.outcomeOf(ORIGIN)).toBe('refused-error')
    expect(await packets.closed(), 'closed until the try adds it').toEqual(['.eth'])
    expect(await packets.givenUp()).toEqual([])
    expect(await packets.reopen(), 'a packet that may be tried is left').toEqual([])
  })

  it('is said to be tried again at each start only when it declares a namespace in a session that adds packets', async () => {
    const userData = profile()
    const listed = await listedResolver(['.eth'])
    expect(await resolverPacketsOf([listed], userData, false).retriedAtStart(ORIGIN)).toBe(true)
    expect(await resolverPacketsOf([listed], userData, false).retriedAtStart('https://other.example')).toBe(false)
    expect(await resolverPacketsOf([listed], userData, true).retriedAtStart(ORIGIN)).toBe(false)
    const made = createRig({ site: { integrations: [standardDeclaration()], files: { 'trade.json': tradeFile() } } })
    rigs.push(made)
    expect(await resolverPacketsOf([await listedFrom(made, ['trade'])], userData, false).retriedAtStart(ORIGIN)).toBe(false)
  })

  it('is left given up when it declares no namespace, so the rule for every other packet stands', async () => {
    const userData = profile()
    const made = createRig({ site: { integrations: [standardDeclaration()], files: { 'trade.json': tradeFile() } } })
    rigs.push(made)
    const packets = resolverPacketsOf([await listedFrom(made, ['trade'])], userData, false)
    createPreinstallRecord({ userData, log: () => {} }).giveUp(ORIGIN, 'refused-error')
    expect(await packets.reopen()).toEqual([])
    expect(createPreinstallRecord({ userData, log: () => {} }).mayTry(ORIGIN)).toBe(false)
  })
})

describe('the report of a packet given up', () => {
  it('names the namespaces and the outcome once for each, and never a name a person looked up', async () => {
    const noted: NewProblem[] = []
    setProblemNoter((problem) => { noted.push(problem); return 'id' })
    try {
      const told = new Set<string>()
      const given = [{ origin: ORIGIN, namespaces: ['.eth', '.og'], outcome: 'refused-error' }]
      noteGivenUp(given, told)
      noteGivenUp(given, told)
      expect(noted).toHaveLength(1)
      expect(noted[0]?.code).toBe('preinstall-resolver-closed')
      expect(noted[0]?.summary).toContain('.eth, .og')
      expect(noted[0]?.detail).toContain('refused-error')
      noteGivenUp([{ ...given[0]!, outcome: 'refused-no-files' }], told)
      expect(noted).toHaveLength(2)
    } finally {
      setProblemNoter(() => undefined)
    }
  })
})
