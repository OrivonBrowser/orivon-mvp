import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createRig, standardDeclaration, tradeFile } from '../../integrations/tests/install-rig.js'
import type { Rig } from '../../integrations/tests/install-rig.js'
import { resolverDeclaration } from '../../integrations/tests/support.js'
import { noteClosed, resolverPacketsOf } from '../pending.js'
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
    expect(await packets.givenUp()).toEqual([{ origin: ORIGIN, namespaces: ['.eth'], outcome: 'refused-error', reason: 'it could not be installed' }])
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

  it('are the ones the build embedded, so a packet whose files fail their check, or that has none, closes them all the same and says why', async () => {
    const userData = profile()
    const good = await listedResolver(['.eth'])
    const embedded = ['.eth', '.og']
    const damaged = { ...good, namespaces: embedded, site: { ...good.site, bundleHash: `sha256:${'0'.repeat(64)}` } }
    const missing = { site: good.site, read: undefined, namespaces: embedded }
    const record = createPreinstallRecord({ userData, log: () => {} })
    record.start(ORIGIN)
    record.finish(ORIGIN, 'refused-other-files', true)
    for (const [what, listed] of [['files that differ from the hash', damaged], ['no files', missing], ['files that cannot be read', { ...good, namespaces: embedded, read: async () => { throw new Error('unreadable') } }]] as const) {
      const packets = resolverPacketsOf([listed], userData, false)
      expect([...await packets.closed()].sort(), what).toEqual(['.eth', '.og'])
      expect((await packets.pending()).map(({ namespace, origin, state, reason }) => [namespace, origin, state, reason]), what).toEqual([
        ['.eth', ORIGIN, 'refused', 'its files are not the ones this build lists'],
        ['.og', ORIGIN, 'refused', 'its files are not the ones this build lists']
      ])
    }
  })

  it('are read from the build\'s list and never from the files when the build gave one: what the files declare changes nothing', async () => {
    const userData = profile()
    const listed = { ...await listedResolver(['.eth']), namespaces: ['.og'] }
    expect(await resolverPacketsOf([listed], userData, false).closed()).toEqual(['.og'])
    expect(await resolverPacketsOf([{ ...listed, namespaces: [] }], userData, false).closed(), 'a packet the build gave no namespace declares none').toEqual([])
  })

  it('stay closed while a file of the registry cannot be used, whatever the record says: the registry then lists no row of the packet', async () => {
    const userData = profile()
    const record = createPreinstallRecord({ userData, log: () => {} })
    record.start(ORIGIN)
    record.finish(ORIGIN, 'installed', true)
    let blocked = false
    const packets = resolverPacketsOf([await listedResolver(['.eth'])], userData, false, { blocked: () => blocked, holds: () => false })
    expect(await packets.closed(), 'added, and the registry is read').toEqual([])
    blocked = true
    expect(await packets.closed(), 'added in the record, installed.json blocked').toEqual(['.eth'])
    expect(await packets.pending()).toEqual([{ namespace: '.eth', origin: ORIGIN, state: 'unreadable', reason: 'the list of integrations this profile added cannot be used' }])
    expect(await packets.givenUp(), 'nothing was refused: there is no try to give up').toEqual([])
    expect(await packets.canTryAgain(ORIGIN), 'nor to press').toBe(false)
    blocked = false
    expect(await packets.closed(), 'the person\'s removal is told apart again once the file can be read').toEqual([])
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
    expect(await packets.givenUp()).toEqual([{ origin: ORIGIN, namespaces: ['.eth'], outcome: 'unreadable', reason: 'the record of what this profile added cannot be read' }])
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

describe('the report of a name resolver not added', () => {
  /** The problems a report is told of the packet the record `prepare`s, and the reason its row gives. */
  async function reported (prepare: (record: ReturnType<typeof createPreinstallRecord>) => void, namespaces: readonly string[] = ['.eth', '.og']) {
    const userData = profile()
    prepare(createPreinstallRecord({ userData, log: () => {} }))
    const listed = [await listedResolver(namespaces)]
    const pending = await resolverPacketsOf(listed, userData, false).pending()
    const noted: NewProblem[] = []
    setProblemNoter((problem) => { noted.push(problem); return 'id' })
    try {
      const told = new Set<string>()
      noteClosed(pending, told)
      noteClosed(pending, told)
      return { noted, reason: pending[0]?.reason ?? '', pending, told }
    } finally {
      setProblemNoter(() => undefined)
    }
  }

  const SAYS = 'preinstall-resolver-closed'

  it('names a refused packet with the reason its row gives, once, for every namespace it declares', async () => {
    const { noted, reason } = await reported((record) => { record.start(ORIGIN); record.finish(ORIGIN, 'refused-node-not-started', true) })
    expect(reason).toBe('its install was refused: node-not-started')
    expect(noted).toHaveLength(1)
    expect(noted[0]?.code).toBe(SAYS)
    expect(noted[0]?.summary).toContain('.eth, .og')
    expect(noted[0]?.summary, 'the words the page of a name says').toContain('not added (its install was refused: node-not-started)')
    expect(noted[0]?.detail).toContain('refused')
  })

  it('names a packet whose starts the browser stopped, with the words for a stop', async () => {
    const { noted, reason } = await reported((record) => { record.start(ORIGIN); record.start(ORIGIN) })
    expect(reason).toBe('the browser stopped while adding it')
    expect(noted).toHaveLength(1)
    expect(noted[0]?.code).toBe(SAYS)
    expect(noted[0]?.summary).toContain('not added (the browser stopped while adding it)')
  })

  it('names a packet given up, and says it is tried again at each start', async () => {
    const { noted } = await reported((record) => { record.giveUp(ORIGIN, 'refused-error') })
    expect(noted).toHaveLength(1)
    expect(noted[0]?.code).toBe(SAYS)
    expect(noted[0]?.summary).toContain('not added (it could not be installed)')
    expect(noted[0]?.detail).toContain('given up')
    expect(noted[0]?.detail).toContain('each time it starts')
  })

  it('names a packet that is being added, so a start that ends before it is added still tells why', async () => {
    const { noted } = await reported(() => {})
    expect(noted).toHaveLength(1)
    expect(noted[0]?.code).toBe(SAYS)
    expect(noted[0]?.summary).toContain('not added (it is being added now)')
    expect(noted[0]?.detail).toContain('being added')
  })

  it('names a packet again when its state or reason changes, never for one it told already, and never a private window\'s', async () => {
    const userData = profile()
    const record = createPreinstallRecord({ userData, log: () => {} })
    const listed = [await listedResolver(['.eth'])]
    const noted: NewProblem[] = []
    setProblemNoter((problem) => { noted.push(problem); return 'id' })
    try {
      const told = new Set<string>()
      noteClosed(await resolverPacketsOf(listed, userData, false).pending(), told)
      record.start(ORIGIN)
      record.finish(ORIGIN, 'refused-no-files', true)
      noteClosed(await resolverPacketsOf(listed, userData, false).pending(), told)
      noteClosed(await resolverPacketsOf(listed, userData, false).pending(), told)
      expect(noted.map(({ summary }) => summary.match(/\(([^)]*)\)/)?.[1])).toEqual(['it is being added now', 'this build carries none of its files'])
      noteClosed(await resolverPacketsOf(listed, userData, true).pending(), new Set<string>())
      expect(noted, 'a private window adds nothing, so it notes nothing').toHaveLength(2)
    } finally {
      setProblemNoter(() => undefined)
    }
  })

  it('says only a code the browser wrote, never text a record holds', async () => {
    const { noted, reason } = await reported((record) => { record.start(ORIGIN); record.finish(ORIGIN, 'refused-Bearer/ABC123=', true) })
    expect(reason).toBe('it has not been added')
    expect(noted[0]?.summary).toContain('not added (it has not been added)')
    expect(JSON.stringify(noted)).not.toContain('Bearer')
    expect(JSON.stringify(noted)).not.toContain('ABC123')
  })
})

describe('the state and the reason of each listed resolver that is not added', () => {
  const stateOf = async (userData: string, privateSession = false) => (await resolverPacketsOf([await listedResolver(['.eth'])], userData, privateSession).pending()).map(({ namespace, state, reason }) => [namespace, state, reason])

  it('say it is being added while it was never tried or its last try may be made again, and refused once a refusal is recorded', async () => {
    const never = profile()
    expect(await stateOf(never)).toEqual([['.eth', 'installing', 'it is being added now']])
    const refused = profile()
    const record = createPreinstallRecord({ userData: refused, log: () => {} })
    record.start(ORIGIN)
    record.finish(ORIGIN, 'refused-node-not-started', true)
    expect(await stateOf(refused)).toEqual([['.eth', 'refused', 'its install was refused: node-not-started']])
  })

  it('say it is given up, with the words for how its last try ended, once its tries are spent', async () => {
    const userData = profile()
    createPreinstallRecord({ userData, log: () => {} }).giveUp(ORIGIN, 'refused-interrupted')
    expect(await stateOf(userData)).toEqual([['.eth', 'given-up', 'the browser stopped while adding it']])
  })

  it('give no row for a packet the record says was added', async () => {
    const userData = profile()
    const record = createPreinstallRecord({ userData, log: () => {} })
    record.start(ORIGIN)
    record.finish(ORIGIN, 'installed', true)
    expect(await stateOf(userData)).toEqual([])
  })

  it('say only a code the browser wrote: a record edited to hold other text gives none of it', async () => {
    const userData = profile()
    createPreinstallRecord({ userData, log: () => {} }).giveUp(ORIGIN, 'refused-Bearer/ABC123=')
    const [row] = await stateOf(userData)
    expect(row?.[2]).not.toContain('ABC123')
    expect(row?.[2]).toBe('it has not been added')
  })

  it('are all private in a private session, which reads no record, with no reason to say but that it adds nothing', async () => {
    const userData = profile()
    createPreinstallRecord({ userData, log: () => {} }).giveUp(ORIGIN, 'refused-error')
    expect(await stateOf(userData, true)).toEqual([['.eth', 'private', 'a private window adds nothing']])
  })
})

describe('placing the engine row above a resolver that is not added', () => {
  it('marks the namespace\'s packets engine first, until the person takes it back, and remembers it for the next start', async () => {
    const userData = profile()
    const listed = await listedResolver(['.eth'])
    createPreinstallRecord({ userData, log: () => {} }).giveUp(ORIGIN, 'refused-error')
    const packets = resolverPacketsOf([listed], userData, false)
    expect((await packets.pending())[0]?.engineFirst).toBeUndefined()
    expect(await packets.place('.eth', true)).toBe(true)
    expect((await packets.pending())[0]?.engineFirst).toBe(true)
    expect((await resolverPacketsOf([listed], userData, false).pending())[0]?.engineFirst, 'a later start reads it').toBe(true)
    expect(await packets.place('.eth', false)).toBe(true)
    expect((await packets.pending())[0]?.engineFirst).toBeUndefined()
  })

  it('refuses a namespace no packet declares, and writes nothing in a private session', async () => {
    const userData = profile()
    const listed = await listedResolver(['.eth'])
    expect(await resolverPacketsOf([listed], userData, false).place('.com', true)).toBe(false)
    const privately = resolverPacketsOf([listed], userData, true)
    expect(await privately.place('.eth', true)).toBe(false)
    expect((await resolverPacketsOf([listed], userData, false).pending())[0]?.engineFirst).toBeUndefined()
  })
})

describe('whether the person may ask a packet to be added again', () => {
  it('is yes for a listed packet that is not added, and no for an added one, an unknown origin and a private session', async () => {
    const userData = profile()
    const listed = await listedResolver(['.eth'])
    expect(await resolverPacketsOf([listed], userData, false).canTryAgain(ORIGIN)).toBe(true)
    expect(await resolverPacketsOf([listed], userData, false).canTryAgain('https://other.example')).toBe(false)
    expect(await resolverPacketsOf([listed], userData, true).canTryAgain(ORIGIN)).toBe(false)
    const record = createPreinstallRecord({ userData, log: () => {} })
    record.start(ORIGIN)
    record.finish(ORIGIN, 'installed', true)
    expect(await resolverPacketsOf([listed], userData, false).canTryAgain(ORIGIN)).toBe(false)
  })

  it('reopens only the packet named, when one is', async () => {
    const userData = profile()
    createPreinstallRecord({ userData, log: () => {} }).giveUp(ORIGIN, 'refused-error')
    const packets = resolverPacketsOf([await listedResolver(['.eth'])], userData, false)
    expect(await packets.reopen('https://other.example')).toEqual([])
    expect(createPreinstallRecord({ userData, log: () => {} }).mayTry(ORIGIN)).toBe(false)
    expect(await packets.reopen(ORIGIN)).toEqual([ORIGIN])
    expect(createPreinstallRecord({ userData, log: () => {} }).mayTry(ORIGIN)).toBe(true)
  })
})
