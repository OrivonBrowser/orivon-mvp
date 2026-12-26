// What a start does about the grants the broker holds for an integration that no row lists: it takes them back, and never those of an integration a row, a record or an on-the-fly choice holds,
// of a site, or of one whose rows were not all read.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createBroker } from '../../../broker/index.js'
import { baseDeps, memoryLedgerStorage } from '../../../broker/tests/index.test-helpers.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { Integration } from '../../../contracts/index.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { forgetGrantsWithoutRows } from '../grants-without-rows.js'
import type { GrantsWithoutRows } from '../grants-without-rows.js'
import { grantAtInstall } from '../principal-grants.js'
import { createRig } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { ORIGIN, OTHER_ORIGIN, grantFor, installed, nodeDeclaration } from './support.js'

const rigs: Rig[] = []
afterEach(() => {
  setProblemNoter(() => undefined)
  vi.restoreAllMocks()
  for (const made of rigs.splice(0)) made.dispose()
})

const GONE = integrationPrincipal(ORIGIN, 'gone') ?? ''
const LISTED = integrationPrincipal(ORIGIN, 'listed') ?? ''
const RECORDED = integrationPrincipal(ORIGIN, 'recorded') ?? ''
const FLY = integrationPrincipal(ORIGIN, 'fly') ?? ''
const ELSEWHERE = integrationPrincipal(OTHER_ORIGIN, 'gone') ?? ''
const GROUPS = ['read']
const CODE = 'ETH_NET_0_1_READONLY'

/** A rig whose ledger holds grants for each principal named, with the row of `LISTED` and the record of `RECORDED` as an install leaves them. */
function started (): { made: Rig, logged: string[], run: (over?: Partial<GrantsWithoutRows>) => ReturnType<typeof forgetGrantsWithoutRows>, held: (principal: string) => boolean } {
  const made = createRig()
  rigs.push(made)
  const declaration = nodeDeclaration('listed', [CODE])
  expect(made.integrations.install(installed(declaration, CODE)).ok).toBe(true)
  for (const principal of [GONE, LISTED, RECORDED, FLY, ELSEWHERE]) made.ledger.grant(principal, CODE, GROUPS, { duration: 'remembered', askedAtInstall: true })
  made.integrations.grants.put(grantFor(nodeDeclaration('recorded', [CODE]), ORIGIN))
  const logged: string[] = []
  return {
    made,
    logged,
    held: (principal) => made.ledger.has(principal, CODE, 'read'),
    run: async (over = {}) => await forgetGrantsWithoutRows({ integrations: made.integrations, use: made.use, broker: made.broker, onTheFly: (principal) => principal === FLY, log: (line) => logged.push(line), ...over })
  }
}

describe('the grants no row lists, at a start', () => {
  it('are taken back for an integration that no row, record or choice holds, and for the ones of another site as well', async () => {
    const { run, held, logged } = started()
    expect(await run()).toEqual({ forgotten: 2, spared: 0, failed: 0 })
    expect(held(GONE)).toBe(false)
    expect(held(ELSEWHERE)).toBe(false)
    expect(logged).toEqual(['[integrations] the grants of 2 integrations that no row lists were taken back at the start'])
  })

  it('are kept for an integration a row lists, one a grant record names, and one a site was chosen to run on the fly', async () => {
    const { run, held } = started()
    await run()
    expect(held(LISTED)).toBe(true)
    expect(held(RECORDED)).toBe(true)
    expect(held(FLY)).toBe(true)
  })

  it('are kept for a built-in row that names the principal, which no install listed', async () => {
    const { made, run, held } = started()
    const entries = made.integrations.entries()
    const builtIn = { ...entries[0], builtIn: true, principal: GONE } as (typeof entries)[number]
    expect(await run({ integrations: { ...made.integrations, entries: () => [...entries, builtIn] } as never })).toMatchObject({ forgotten: 1 })
    expect(held(GONE)).toBe(true)
    expect(held(ELSEWHERE)).toBe(false)
  })

  it('are taken back at the next start only: a row that is gone loses them, and a row that is listed again at once keeps them', async () => {
    const { made, run, held } = started()
    expect(made.integrations.entries().some((entry) => entry.principal === LISTED)).toBe(true)
    await run()
    expect(held(LISTED)).toBe(true)
    const row = made.integrations.entries().find((entry) => entry.principal === LISTED)
    expect(made.integrations.uninstall(row?.id ?? '').ok).toBe(true)
    await run()
    expect(held(LISTED)).toBe(false)
  })

  it('never touch a site\'s own grants, whoever holds none of its rows', async () => {
    const { made, run } = started()
    made.ledger.grant(ORIGIN, CODE, GROUPS, { duration: 'remembered' })
    await run()
    expect(made.ledger.has(ORIGIN, CODE, 'read')).toBe(true)
  })

  it('are left when the rows of the integration\'s site were not all read, and counted as left only for the integration no row lists', async () => {
    const { made, run, held, logged } = started()
    const result = await run({ integrations: { ...made.integrations, loadedWholeFor: (origin: string) => origin !== ORIGIN } as never })
    expect(result).toEqual({ forgotten: 1, spared: 1, failed: 0 })
    expect(held(GONE)).toBe(true)
    expect(held(ELSEWHERE)).toBe(false)
    expect(logged).toHaveLength(2)
    expect(logged.join('\n')).toContain('the rows of their site were not all read')
  })

  it('are left, and nothing is asked of the broker, in a private session and while a file of the registry cannot be used', async () => {
    const { made, run, held } = started()
    const asked: string[] = []
    const use = { integrationPrincipals: () => { asked.push('listed'); return [] }, forgetPrincipal: () => { asked.push('forgotten') } }
    expect(await run({ use, integrations: { ...made.integrations, privateSession: true } as never })).toEqual({ forgotten: 0, spared: 0, failed: 0 })
    expect(await run({ use, integrations: { ...made.integrations, blockedFiles: () => [{ name: 'installed.json', reason: 'unreadable' }] } as never })).toEqual({ forgotten: 0, spared: 0, failed: 0 })
    expect(asked).toEqual([])
    expect(held(GONE)).toBe(true)
  })

  it('are left, with one line, when the broker cannot say which integrations hold any', async () => {
    const { run, held, logged } = started()
    expect(await run({ use: { integrationPrincipals: () => { throw new Error('the stored grants could not be listed') }, forgetPrincipal: () => { throw new Error('not asked') } } })).toEqual({ forgotten: 0, spared: 0, failed: 0 })
    expect(held(GONE)).toBe(true)
    expect(logged).toHaveLength(1)
    expect(logged[0]).toContain('could not be listed')
  })

  it('go on with the next integration when one cannot be taken from, noting it once, with no principal in the note', async () => {
    const { made, run, held, logged } = started()
    const noted: NewProblem[] = []
    setProblemNoter((problem) => { noted.push(problem); return 'note' })
    const result = await run({ use: { integrationPrincipals: () => made.use.integrationPrincipals(), forgetPrincipal: (principal) => { if (principal === GONE) throw new Error('the disk refused'); made.use.forgetPrincipal(principal) } } })
    expect(result).toEqual({ forgotten: 1, spared: 0, failed: 1 })
    expect(held(ELSEWHERE)).toBe(false)
    expect(logged.join('\n')).toContain('the disk refused')
    expect(noted).toHaveLength(1)
    expect(noted[0]?.code).toBe('grants-without-row-kept')
    expect(JSON.stringify(noted)).not.toContain('example')
  })

  it('are found again at the next start when the capability kinds could not be taken back, since the code grants that list the integration are taken last', async () => {
    const { made, run, held } = started()
    const noted: NewProblem[] = []
    setProblemNoter((problem) => { noted.push(problem); return 'note' })
    const stuck = { integrationPrincipalsWithKinds: made.broker.integrationPrincipalsWithKinds, forgetOrigin: async (principal: string) => { if (principal === GONE) throw new Error('the revoke could not be written'); await made.broker.forgetOrigin(principal) } }
    expect(await run({ broker: stuck })).toEqual({ forgotten: 1, spared: 0, failed: 1 })
    expect(noted.map((note) => note.code)).toEqual(['grants-without-row-kept'])
    expect(held(GONE)).toBe(true)
    expect(made.use.integrationPrincipals()).toContain(GONE)
    expect(await run()).toEqual({ forgotten: 1, spared: 0, failed: 0 })
    expect(held(GONE)).toBe(false)
    expect(made.use.integrationPrincipals()).not.toContain(GONE)
  })

  it('name no principal and no site in the count it logs', async () => {
    const { run, logged } = started()
    await run()
    expect(logged.join('\n')).not.toMatch(/integration:|example/)
  })
})

describe('the capability kinds no row lists, at a start', () => {
  const KINDS = integrationPrincipal(ORIGIN, 'kinds') ?? ''
  const CONNECT = ['a.example:443']
  const withKinds = (id: string): Integration => ({ type: 'search', id, name: id, url: 'https://search.example/?q=%s', capabilities: { net: { tcp: { connect: CONNECT } } } }) as Integration
  const principalOf = (id: string): string => integrationPrincipal(ORIGIN, id) ?? ''
  const hasKind = async (made: Rig, principal: string): Promise<boolean> => (await made.broker.app.grants(principal)).some((grant) => grant.capability === 'tcp.connect')

  /** The kinds of `id` held with no code grant, no row and no record: what a take-back whose `forgetOrigin` step failed leaves. */
  async function holdKindsOnly (made: Rig, id: string): Promise<void> {
    await grantAtInstall(made.broker, principalOf(id), withKinds(id), '1.0.0', ['tcp.connect'])
    expect(made.use.integrationPrincipals()).not.toContain(principalOf(id))
  }

  it('are taken back for an integration that holds no code grant, which no list of code grants names', async () => {
    const { made, run, logged } = started()
    await holdKindsOnly(made, 'kinds')
    expect(await hasKind(made, KINDS)).toBe(true)
    expect(await run()).toEqual({ forgotten: 3, spared: 0, failed: 0 })
    expect(await hasKind(made, KINDS)).toBe(false)
    expect(await made.broker.integrationPrincipalsWithKinds()).not.toContain(KINDS)
    expect(logged).toEqual(['[integrations] the grants of 3 integrations that no row lists were taken back at the start'])
  })

  it('are kept for an integration a row lists, a record names or a site runs on the fly, though it holds no code grant', async () => {
    const { made, run } = started()
    for (const principal of [LISTED, RECORDED, FLY]) {
      made.use.forgetPrincipal(principal)
      await grantAtInstall(made.broker, principal, withKinds(principal.slice(principal.indexOf('#') + 1)), '1.0.0', ['tcp.connect'])
    }
    await holdKindsOnly(made, 'kinds')
    expect(await run()).toMatchObject({ forgotten: 3 })
    for (const principal of [LISTED, RECORDED, FLY]) expect(await hasKind(made, principal)).toBe(true)
    expect(await hasKind(made, KINDS)).toBe(false)
  })

  it('are never a site\'s: the site\'s own kinds stay', async () => {
    const { made, run } = started()
    await made.broker.registerApp(ORIGIN, { orivonApiVersion: 0, id: 'app.test', name: 'Test', version: '1.0.0', entry: 'index.html', capabilities: { net: { tcp: { connect: CONNECT } } } })
    await made.broker.grant(ORIGIN, 'tcp.connect', CONNECT)
    await run()
    expect(await hasKind(made, ORIGIN)).toBe(true)
    expect(await made.broker.integrationPrincipalsWithKinds()).not.toContain(ORIGIN)
  })

  it('are found again at the next start when they could not be taken back, since nothing else lists the integration', async () => {
    const { made, run } = started()
    await holdKindsOnly(made, 'kinds')
    const stuck = { integrationPrincipalsWithKinds: made.broker.integrationPrincipalsWithKinds, forgetOrigin: async (principal: string) => { if (principal === KINDS) throw new Error('the revoke could not be written'); await made.broker.forgetOrigin(principal) } }
    expect(await run({ broker: stuck })).toEqual({ forgotten: 2, spared: 0, failed: 1 })
    expect(await hasKind(made, KINDS)).toBe(true)
    expect(await run()).toEqual({ forgotten: 1, spared: 0, failed: 0 })
    expect(await hasKind(made, KINDS)).toBe(false)
  })

  it('are left, with one line, when the broker cannot say which integrations hold any, and no code grant is taken back either', async () => {
    const { made, run, held, logged } = started()
    await holdKindsOnly(made, 'kinds')
    const broken = { forgetOrigin: made.broker.forgetOrigin, integrationPrincipalsWithKinds: async (): Promise<readonly string[]> => { throw new Error('the stored grants could not be listed') } }
    expect(await run({ broker: broken })).toEqual({ forgotten: 0, spared: 0, failed: 0 })
    expect(held(GONE)).toBe(true)
    expect(await hasKind(made, KINDS)).toBe(true)
    expect(logged).toHaveLength(1)
    expect(logged[0]).toContain('could not be listed')
  })

  it('are counted as left, never as taken back, and noted, when the disk will not delete the stored file, so the next start finds them again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { run, logged } = started()
    const storage = memoryLedgerStorage()
    storage.grants.set(KINDS, { 'tcp.connect': { patterns: CONNECT, grantedAt: 1 } })
    const broker = createBroker(baseDeps({ ledgerStorage: { ...storage, deleteGrants: (key: string) => { if (key === KINDS) throw new Error('the file is locked'); storage.deleteGrants(key) } } }))
    const noted: NewProblem[] = []
    setProblemNoter((problem) => { noted.push(problem); return 'note' })
    expect(await run({ broker })).toEqual({ forgotten: 2, spared: 0, failed: 1 })
    expect(noted.map((note) => note.code)).toEqual(['grants-without-row-kept'])
    expect(await broker.integrationPrincipalsWithKinds()).toContain(KINDS)
    expect(logged).toEqual([
      expect.stringContaining('could not all be taken back'),
      '[integrations] the grants of 2 integrations that no row lists were taken back at the start'
    ])
  })

  it('are counted as left, and noted, when the broker cannot say again which integrations hold any, so nothing is claimed taken back', async () => {
    const { made, run, logged } = started()
    await holdKindsOnly(made, 'kinds')
    let reads = 0
    const unsure = { forgetOrigin: made.broker.forgetOrigin, integrationPrincipalsWithKinds: async (): Promise<readonly string[]> => { if (++reads > 1) throw new Error('the stored grants could not be listed'); return await made.broker.integrationPrincipalsWithKinds() } }
    const noted: NewProblem[] = []
    setProblemNoter((problem) => { noted.push(problem); return 'note' })
    expect(await run({ broker: unsure })).toEqual({ forgotten: 2, spared: 0, failed: 1 })
    expect(noted.map((note) => note.code)).toEqual(['grants-without-row-kept'])
    expect(logged.join('\n')).toContain('could not be listed again')
  })
})
