import { describe, expect, it } from 'vitest'
import type { AccountIntegration, Integration } from '../../../contracts/index.js'
import type { IntegrationGrant } from '../../../integrations/grant-record.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { entryDetail, verificationOf } from '../entry-detail.js'
import { KEPT_REMOVE_WARNING } from '../kept-words.js'
import type { DetailFacts, EntryDetail, ResolvedFacts, SiteCodeGrant } from '../entry-detail.js'
import { widgetRow } from '../../newtab/tests/widget-fixtures.js'
import { pageList } from '../page-rows.js'
import type { ModuleFacts } from '../page-rows.js'
import { capabilityRowsOf } from '../planned-grants.js'
import { optionsFor } from '../uses-facts.js'
import { describing, plain, resolverOf } from './name-call-world.js'
import { slugOf, unpackedOrigin } from '../../../integrations/unpacked-origin.js'
import { ORIGIN, builtIn, grantFor, installed, seeded } from './support.js'

const READ = 'ETH_NET_0_1_READONLY'
const WALLET: Integration = { type: 'crypto', id: 'wallet', name: 'Wallet', codes: ['XMR_0_1'], uses: [{ code: READ, why: 'reads balances' }, { code: 'BTC_NET_0_1_READONLY', optional: true, why: 'reads bitcoin balances' }] }
const NODE: Integration = { type: 'network-node', id: 'mine', name: 'My node', codes: [READ] }
const helios = builtIn('helios', 'network-node', READ, { provides: [READ], name: 'Helios' })
const spare = builtIn('spare', 'network-node', READ, { provides: [READ], name: 'Spare' })

const facts = (extra: Partial<DetailFacts> = {}): DetailFacts => ({
  titleOf: (code) => code === READ ? 'Ethereum network' : undefined,
  healthOf: (entry) => entry.state === 'off' ? { status: 'off' } : { status: 'working' },
  connectionOf: async () => 'not rated',
  siteGrants: () => [],
  restarts: new Map(),
  ...extra
})
const resolved: ResolvedFacts = { connection: { level: 2, by: 'Orivon' }, score: undefined }

const detailOf = (all: readonly IntegrationEntry[], id: string, grant?: IntegrationGrant, extra: Partial<DetailFacts> = {}, with_: ResolvedFacts = resolved): EntryDetail => {
  const detail = entryDetail({ all, id, grant, facts: facts(extra), resolved: with_ })
  if (detail === undefined) throw new Error('no such integration')
  return detail
}

const conformance = (run: Partial<NonNullable<IntegrationGrant['conformance']>> = {}): NonNullable<IntegrationGrant['conformance']> =>
  ({ passed: 12, answered: 7, ran: 12, skipped: 3, failed: [], at: 5, ...run })

describe('the badge on an integration\'s page', () => {
  it.each([
    ['a run that passed and answered something', conformance(), true, 'Verified implementation · 12 tests passed at install'],
    ['a run that passed only refusals', conformance({ answered: 0 }), false, '12 tests passed at install'],
    ['a single test', conformance({ passed: 1, ran: 1, answered: 1 }), true, 'Verified implementation · 1 test passed at install'],
    ['a run that executed nothing', conformance({ passed: 0, ran: 0, answered: 0 }), false, 'Not checked'],
    ['a run with a failure', conformance({ passed: 10, failed: [{ fn: 'call', reason: 'wrong' }] }), false, '10 of 12 tests passed at install'],
    ['a run where some did not pass', conformance({ passed: 11 }), false, '11 of 12 tests passed at install']
  ])('reads %s', (_name, run, verified, words) => {
    expect(verificationOf(grantFor(NODE, ORIGIN, { conformance: run }))).toEqual({ verified, words })
  })

  it('says Not checked when no run was made', () => {
    expect(verificationOf(grantFor(NODE))).toEqual({ verified: false, words: 'Not checked' })
    expect(verificationOf(undefined)).toEqual({ verified: false, words: 'Not checked' })
  })

  it('says a row of a package the build carries came with the browser when its record holds no count, and keeps the count a record holds', () => {
    const all = seeded(installed(NODE, READ))
    const carried = { carried: (origin: string) => origin === ORIGIN }
    expect(verificationOf(grantFor(NODE), true)).toEqual({ verified: false, words: 'Came with this browser', carried: true })
    expect(verificationOf(grantFor(NODE, ORIGIN, { conformance: conformance() }), true)).toEqual({ verified: true, words: 'Verified implementation · 12 tests passed at install' })
    expect(detailOf(all, `${ORIGIN}#mine`, grantFor(NODE), carried).verification).toEqual({ verified: false, words: 'Came with this browser', carried: true })
    expect(detailOf(all, `${ORIGIN}#mine`, grantFor(NODE), { carried: () => false }).verification).toEqual({ verified: false, words: 'Not checked' })
  })

  it('is on an installed integration that provides a code, and on no built-in and no integration that provides none', () => {
    const all = seeded(helios, installed(NODE, READ), installed(WALLET, 'XMR_0_1'), installed({ type: 'dashboard', id: 'quiet', name: 'Quiet' }, 'dashboard'))
    expect(detailOf(all, `${ORIGIN}#mine`, grantFor(NODE, ORIGIN, { conformance: conformance() })).verification).toEqual({ verified: true, words: 'Verified implementation · 12 tests passed at install' })
    expect(detailOf(all, `${ORIGIN}#mine`, grantFor(NODE)).verification).toEqual({ verified: false, words: 'Not checked' })
    expect(detailOf(all, 'builtin:helios').verification).toBeUndefined()
    expect(detailOf(all, `${ORIGIN}#quiet`).verification).toBeUndefined()
  })
})

describe('who an integration is and how it connects', () => {
  it('names the type and the codes it provides, and draws the connection line from the level', () => {
    const all = seeded(helios)
    const detail = detailOf(all, 'builtin:helios')
    expect(detail).toMatchObject({ name: 'Helios', builtIn: true, chips: ['Network node', READ], connection: 'Integration L2 · Orivon', removable: false })
    expect(detail.provides).toEqual([{ label: 'Codes', values: [READ] }])
    expect(detail.origin).toBeUndefined()
    expect(detailOf(all, 'builtin:helios', undefined, {}, { connection: 'not rated', score: undefined }).connection).toBe('Integration not rated')
    expect(detailOf(all, 'builtin:helios', undefined, {}, { connection: { level: 1, by: 'Attila' }, score: undefined }).connection).toBe('Integration L1 · Attila')
  })

  it('says where an installed integration came from, and its score when the providers gave one', () => {
    const all = seeded(installed(NODE, READ))
    const detail = detailOf(all, `${ORIGIN}#mine`, grantFor(NODE), {}, { connection: 'not rated', score: { level: 3, by: 'Attila' } })
    expect(detail).toMatchObject({ origin: ORIGIN, site: 'site.example', score: { level: 3, by: 'Attila' }, removable: true })
    expect(detail.update.hash).toMatch(/^[0-9a-f]{64}$/)
  })

  it('carries the manifest version the record kept beside the declaration the person accepted, and none for a record that kept none', () => {
    const all = seeded(installed(NODE, READ))
    const detail = detailOf(all, `${ORIGIN}#mine`, grantFor(NODE, ORIGIN, { version: '0.1.0' }))
    expect(detail.update.version).toBe('0.1.0')
    expect(detail.update.hash).toMatch(/^[0-9a-f]{64}$/)
    expect(detailOf(all, `${ORIGIN}#mine`, grantFor(NODE)).update).not.toHaveProperty('version')
    expect(detailOf(all, `${ORIGIN}#mine`).update).not.toHaveProperty('version')
  })

  it('says why a newer version of its site is not applied, for the site of an installed integration only', () => {
    const all = seeded(installed(NODE, READ), helios)
    const heldBack = (origin: string): string | undefined => origin === ORIGIN ? 'A record is kept.' : undefined
    expect(detailOf(all, `${ORIGIN}#mine`, grantFor(NODE), { updateHeldBack: heldBack }).update.heldBack).toBe('A record is kept.')
    expect(detailOf(all, `${ORIGIN}#mine`, grantFor(NODE)).update).not.toHaveProperty('heldBack')
    expect(detailOf(all, 'builtin:helios', undefined, { updateHeldBack: () => 'x' }).update).not.toHaveProperty('heldBack')
  })

  it('warns before a removal while a record this version cannot read holds the files of its site, names the way out, and not otherwise', () => {
    const all = seeded(installed(NODE, READ), helios)
    const keptFiles = (origin: string): boolean => origin === ORIGIN
    const warned = detailOf(all, `${ORIGIN}#mine`, grantFor(NODE), { keptFiles })
    expect(warned.removeWarning).toBe(KEPT_REMOVE_WARNING)
    expect(warned.removeWarning).toContain('adding it back is refused while the site serves other files')
    expect(warned.removeWarning).toContain('set the record aside under Health in the Integrations page')
    expect(detailOf(all, `${ORIGIN}#mine`, grantFor(NODE), { keptFiles: () => false })).not.toHaveProperty('removeWarning')
    expect(detailOf(all, `${ORIGIN}#mine`, grantFor(NODE))).not.toHaveProperty('removeWarning')
    expect(detailOf(all, 'builtin:helios', undefined, { keptFiles: () => true })).not.toHaveProperty('removeWarning')
  })

  it('asks whether it is the declaration of the entry that needs the site\'s files, so an entry that needs none carries no warning', () => {
    const all = seeded(installed(NODE, READ), installed(WALLET, 'XMR_0_1'), helios)
    const asked: string[] = []
    const keptFiles = (_origin: string, declaration: { type: string }): boolean => { asked.push(declaration.type); return declaration.type === 'network-node' }
    expect(detailOf(all, `${ORIGIN}#mine`, grantFor(NODE), { keptFiles }).removeWarning).toBe(KEPT_REMOVE_WARNING)
    expect(detailOf(all, `${ORIGIN}#wallet`, grantFor(WALLET), { keptFiles })).not.toHaveProperty('removeWarning')
    expect(asked).toEqual(['network-node', 'crypto'])
  })

  it('lists the record types, the names and the schemes an integration answers, each by its own heading', () => {
    const all = seeded(
      installed({ type: 'name-resolution', id: 'sol', name: 'Sol', namespaces: ['.sol', '.sui'] }, '.sol'),
      installed({ type: 'name-resolution', id: 'sol', name: 'Sol', namespaces: ['.sol', '.sui'] }, '.sui'),
      installed({ type: 'link-scheme', id: 'torrents', name: 'Torrents', schemes: ['magnet'] }, 'magnet')
    )
    expect(detailOf(all, `${ORIGIN}#sol`).provides).toEqual([{ label: 'Codes', values: ['NAMES_0_1'] }, { label: 'Names ending', values: ['.sol', '.sui'] }])
    expect(detailOf(all, `${ORIGIN}#torrents`).provides).toEqual([{ label: 'Link schemes', values: ['magnet'] }])
  })

  it('reports the health of the row, with when a failing one began, and offers Restart for a node that has one', () => {
    const all = seeded(helios, spare)
    const since = 1_700_000_000_000
    const failing = detailOf(all, 'builtin:helios', undefined, { healthOf: () => ({ status: 'failing', reason: 'It stopped answering', since, strikes: 3 }), restarts: new Map([['builtin:helios', async () => {}]]) })
    expect(failing.health).toEqual({ status: 'failing', reason: 'It stopped answering', since })
    expect(failing.canRestart).toBe(true)
    expect(detailOf(all, 'builtin:helios', undefined, { restarts: new Map([['builtin:helios', async () => {}]]) }).canRestart).toBe(true)
    expect(detailOf(all, 'builtin:spare').canRestart).toBe(false)
    expect(detailOf(all, 'builtin:helios', undefined, { healthOf: () => ({ status: 'needs-setup', reason: 'Turned off in Settings' }) }).health).toEqual({ status: 'needs-setup', reason: 'Turned off in Settings' })
  })

  it('says Orivon turned it off, and why, when the kill switch did', () => {
    const all = seeded(installed(NODE, READ))
    expect(detailOf(all, `${ORIGIN}#mine`, grantFor(NODE), { revocationOf: () => 'It sent addresses away.' }).turnedOffByOrivon).toBe('It sent addresses away.')
    expect(detailOf(all, `${ORIGIN}#mine`, grantFor(NODE)).turnedOffByOrivon).toBeUndefined()
  })
})

describe('what an integration uses from the browser', () => {
  const all = (): readonly IntegrationEntry[] => seeded(helios, spare, installed(WALLET, 'XMR_0_1'))
  const id = `${ORIGIN}#wallet`

  it('is answered by the first provider the person ordered unless a row was named for this integration alone', () => {
    const grant = grantFor(WALLET, ORIGIN, { uses: [{ code: READ, groups: ['read'] }] })
    const [use, optional] = detailOf(all(), id, grant).uses
    expect(use).toMatchObject({ code: READ, words: 'Ethereum network (read)', optional: false, why: 'reads balances', answeredBy: 'Helios', browserDefault: 'Helios', changeable: true })
    expect(use?.options).toEqual([{ id: 'builtin:helios', name: 'Helios' }, { id: 'builtin:spare', name: 'Spare' }])
    expect(use?.chosen).toBeUndefined()
    expect(optional).toMatchObject({ code: 'BTC_NET_0_1_READONLY', optional: true, words: 'BTC_NET_0_1_READONLY', options: [], changeable: false })
    expect(optional?.answeredBy).toBeUndefined()

    const named = grantFor(WALLET, ORIGIN, { uses: [{ code: READ, groups: ['read'] }], providerOverrides: { [READ]: 'builtin:spare' } })
    expect(detailOf(all(), id, named).uses[0]).toMatchObject({ answeredBy: 'Spare', chosen: 'builtin:spare', browserDefault: 'Helios', changeable: true })
  })

  it('goes back to the person\'s order when the row named is off or gone', () => {
    const named = grantFor(WALLET, ORIGIN, { providerOverrides: { [READ]: 'builtin:spare' } })
    const off = all().map((row) => row.id === 'builtin:spare' ? { ...row, state: 'off' as const } : row)
    expect(detailOf(off, id, named).uses[0]).toMatchObject({ answeredBy: 'Helios', changeable: false })
    expect(detailOf(off, id, named).uses[0]?.chosen).toBeUndefined()
  })

  it('offers no change for a built-in, whose calls are the browser\'s own, nor when only one row can answer', () => {
    const one = seeded(helios, installed(WALLET, 'XMR_0_1'))
    expect(detailOf(one, id, grantFor(WALLET)).uses[0]).toMatchObject({ answeredBy: 'Helios', changeable: false })
    const builtInUser = seeded(builtIn('shop', 'crypto', 'XMR_0_1', { uses: [{ code: READ }] }), helios, spare)
    expect(detailOf(builtInUser, 'builtin:shop').uses[0]).toMatchObject({ answeredBy: 'Helios', changeable: false })
  })

  it('leaves out the integration itself and any row that is off from what can answer', () => {
    const own = seeded(helios, installed({ ...NODE, id: 'wallet', name: 'Wallet node', uses: [{ code: READ, why: 'itself' }] }, READ))
    expect(optionsFor(own, READ, id)).toEqual([{ id: 'builtin:helios', name: 'Helios' }])
  })

  it('serves a read by the node of the module that states no profile, and a code with no profile by no node of one, as the router does', () => {
    const wide = seeded(builtIn('wide', 'network-node', 'ETH_NET_0_1', { provides: ['ETH_NET_0_1'], name: 'Wide' }), installed(WALLET, 'XMR_0_1'))
    expect(optionsFor(wide, READ, id)).toEqual([{ id: 'builtin:wide', name: 'Wide' }])
    expect(optionsFor(seeded(helios), 'ETH_NET_0_1', id)).toEqual([])
  })

  it('leaves out a row the router passes over: one Orivon turned off, and a hosted one that keeps failing', () => {
    const mine = installed(NODE, READ)
    const rows = seeded(helios, mine, installed(WALLET, 'XMR_0_1'))
    const nodeId = `${ORIGIN}#mine`
    const principal = rows.find((row) => row.id === nodeId)?.principal
    const grant = grantFor(WALLET, ORIGIN, { uses: [{ code: READ, groups: ['read'] }], providerOverrides: { [READ]: nodeId } })
    const idsOf = (detail: EntryDetail): Array<string | undefined> => detail.uses[0]?.options.map((option) => option.id) ?? []
    expect(idsOf(detailOf(rows, id, grant))).toEqual(['builtin:helios', nodeId])
    const skipped = detailOf(rows, id, grant, { skipped: (who) => who === principal })
    expect(idsOf(skipped)).toEqual(['builtin:helios'])
    expect(skipped.uses[0]).toMatchObject({ answeredBy: 'Helios', changeable: false })
    expect(skipped.uses[0]?.chosen).toBeUndefined()
    const revoked = detailOf(rows, id, grant, { revocationOf: (row) => row.id === nodeId ? 'It sent addresses away.' : undefined })
    expect(idsOf(revoked)).toEqual(['builtin:helios'])
  })

  it('names no row for a use the browser answers itself in every group the integration was granted', () => {
    const rows = seeded(helios, spare, installed(WALLET, 'XMR_0_1'))
    const grant = grantFor(WALLET, ORIGIN, { uses: [{ code: READ, groups: ['read'] }] })
    const core = detailOf(rows, id, grant, { isCoreAnswered: (_code, group) => group === 'read' })
    expect(core.uses[0]).toMatchObject({ options: [], changeable: false })
    expect(core.uses[0]?.answeredBy).toBeUndefined()
    const partly = detailOf(rows, id, grantFor(WALLET, ORIGIN, { uses: [{ code: READ, groups: ['read', 'send'] }] }), { isCoreAnswered: (_code, group) => group === 'read' })
    expect(partly.uses[0]?.options).toHaveLength(2)
  })
})

describe('what a row in the list and the page of the integration say it uses', () => {
  const all = (): readonly IntegrationEntry[] => seeded(helios, spare, installed(NODE, READ), installed(WALLET, 'XMR_0_1'))
  const modules: readonly ModuleFacts[] = [{ code: 'ETH_NET_0_1', title: 'Ethereum network', kind: 'network-node', profiles: { READONLY: ['read'] } }]
  const id = `${ORIGIN}#wallet`
  const nodeId = `${ORIGIN}#mine`

  const scenarios: ReadonlyArray<[string, (rows: readonly IntegrationEntry[]) => readonly IntegrationEntry[], Partial<IntegrationGrant>, Partial<DetailFacts>]> = [
    ['the browser-wide order', (rows) => rows, {}, {}],
    ['a row chosen for the integration alone', (rows) => rows, { providerOverrides: { [READ]: 'builtin:spare' } }, {}],
    ['a chosen row that is off', (rows) => rows.map((row) => row.id === 'builtin:spare' ? { ...row, state: 'off' as const } : row), { providerOverrides: { [READ]: 'builtin:spare' } }, {}],
    ['a chosen host that keeps failing', (rows) => rows, { providerOverrides: { [READ]: nodeId } }, { skipped: () => true }],
    ['a chosen row Orivon turned off', (rows) => rows, { providerOverrides: { [READ]: nodeId } }, { revocationOf: (row: IntegrationEntry) => row.id === nodeId ? 'It sent addresses away.' : undefined }],
    ['nothing that answers', (rows) => rows.filter((row) => row.id === id), {}, {}],
    ['a node that is on and cannot answer', (rows) => rows, {}, { serves: (row: IntegrationEntry) => row.id !== 'builtin:helios' }],
    ['a chosen row that is on and cannot answer', (rows) => rows, { providerOverrides: { [READ]: 'builtin:spare' } }, { serves: (row: IntegrationEntry) => row.id !== 'builtin:spare' }],
    ['no node that can answer', (rows) => rows, {}, { serves: () => false }],
    ['the browser answering itself', (rows) => rows, { providerOverrides: { [READ]: 'builtin:spare' } }, { isCoreAnswered: () => true }]
  ]

  it.each(scenarios)('say one thing for %s', (_name, shape, grantExtra, factsExtra) => {
    const rows = shape(all())
    const grant = grantFor(WALLET, ORIGIN, grantExtra)
    const detail = detailOf(rows, id, grant, factsExtra).uses
    const listed = pageList(rows, modules, undefined, factsExtra.revocationOf, { grantOf: (row) => row.id === id ? grant : undefined, browser: factsExtra }).rows.find((row) => row.id === id)?.uses ?? []
    expect(listed.map((use) => use.code)).toEqual(detail.map((use) => use.code))
    for (const [at, use] of listed.entries()) {
      const shown = detail[at]
      expect(use.optional).toBe(shown?.optional)
      expect(use.via.kind === 'integration' ? use.via.id : undefined).toBe(shown?.chosen)
      expect(use.answered).toBe(shown?.answeredBy !== undefined || shown?.byBrowser === true)
      expect(use.notAnswering).toBe(shown?.notAnswering)
    }
  })
})

describe('the sites that use an integration', () => {
  it('lists each site once, by the first time it was allowed, for the codes this integration answers', () => {
    const all = seeded(helios, installed(NODE, READ))
    const held: SiteCodeGrant[] = [
      { origin: 'https://b.example', code: READ, grantedAt: 30 },
      { origin: 'https://a.example', code: READ, grantedAt: 20 },
      { origin: 'https://a.example', code: READ, grantedAt: 10 },
      { origin: 'https://c.example', code: 'IPFS_0_1', grantedAt: 5 }
    ]
    expect(detailOf(all, 'builtin:helios', undefined, { siteGrants: () => held }).usedBy).toEqual([{ site: 'a.example', grantedAt: 10 }, { site: 'b.example', grantedAt: 30 }])
    const off = all.map((row) => row.id === 'builtin:helios' ? { ...row, state: 'off' as const } : row)
    expect(detailOf(off, 'builtin:helios', undefined, { siteGrants: () => held }).usedBy).toEqual([])
  })
})

describe('Allow in private windows', () => {
  it('is on for a built-in node and off for an installed one until the person says otherwise, and says what it does', () => {
    const all = seeded(helios, installed(NODE, READ))
    const builtInAnswer = detailOf(all, 'builtin:helios').privateWindows
    expect(builtInAnswer).toMatchObject({ settable: true, allowed: true })
    expect(builtInAnswer.words).toContain('Orivon runs it there too')
    const installedAnswer = detailOf(all, `${ORIGIN}#mine`, grantFor(NODE)).privateWindows
    expect(installedAnswer).toMatchObject({ settable: true, allowed: false })
    expect(installedAnswer.words).toBe('It runs there as a copy. What changes there is forgotten when the window closes, but it can see the sites that use it in that window. A private window that is already open is not changed.')
  })

  it('leaves the switch of a built-in extension to the extension, as for an installed one', () => {
    const answer = detailOf(seeded(builtIn('shield', 'extension', 'extension')), 'builtin:shield').privateWindows
    expect(answer.settable).toBe(false)
    expect(answer.words).toBe('Whether an extension runs in a private window is set on the extensions page, in its details.')
  })

  it('says what an Account keeps there: what a built-in row says of itself, and the copy of its own storage for an installed one, the wallet package\'s Account and one a site offered alike', () => {
    const all = seeded(builtIn('wallet', 'account', 'account'), installed({ type: 'account', id: 'ledger', name: 'Ledger', descriptors: [] }, 'account'), installed({ type: 'account', id: 'wallet', name: 'Wallet', descriptors: [] }, 'account'))
    const own = detailOf(all, 'builtin:wallet').privateWindows
    expect(own.allowed).toBe(false)
    expect(own.words).toContain('Orivon runs it there too')
    const packaged = detailOf(all, `${ORIGIN}#wallet`, grantFor({ type: 'account', id: 'wallet', name: 'Wallet', descriptors: [] })).privateWindows.words
    expect(packaged).toContain('same keys')
    expect(packaged).toContain('a key created there is lost')
    const theirs = detailOf(all, `${ORIGIN}#ledger`, grantFor({ type: 'account', id: 'ledger', name: 'Ledger', descriptors: [] })).privateWindows.words
    expect(theirs).toContain('copy of its own storage')
    expect(theirs).toContain('a key created there is lost')
  })

  it('says the saved passwords are not offered there, not that it signs', () => {
    const all = seeded(builtIn('saved-passwords', 'account', 'account'))
    expect(detailOf(all, 'builtin:saved-passwords').privateWindows.words).toBe('Saved passwords are not offered in a private window.')
  })

  it('is not a switch for a payment, which a private window never has', () => {
    const all = seeded(installed({ type: 'payment', id: 'swap', name: 'Swap', legs: ['atomic-swap:BTC>XMR'] }, 'payment'))
    expect(detailOf(all, `${ORIGIN}#swap`).privateWindows).toMatchObject({ settable: false, allowed: false, words: 'Payments are not available in a private window.' })
  })

  it('is a switch for an integration loaded from a folder, as for an installed one: off until the person allows it, in the words of an installed one', () => {
    const origin = unpackedOrigin(slugOf('/home/dev/my-names', 'ab'.repeat(32)))
    const folder = seeded(installed(NODE, READ, origin))
    const site = seeded(installed(NODE, READ))
    const asSite = detailOf(site, `${ORIGIN}#mine`, grantFor(NODE)).privateWindows
    expect(detailOf(folder, `${origin}#mine`, grantFor(NODE, origin)).privateWindows).toEqual({ settable: true, allowed: false, words: asSite.words })
    expect(detailOf(folder.map((entry) => ({ ...entry, privateWindows: true })), `${origin}#mine`, grantFor(NODE, origin)).privateWindows).toEqual({ settable: true, allowed: true, words: asSite.words })
  })
})

describe('the site on the page of an integration', () => {
  const origin = unpackedOrigin(slugOf('/home/dev/my-names', 'ab'.repeat(32)))

  it('is the folder an unpacked integration was loaded from, and Unpacked alone once no folder is known for it', () => {
    const all = seeded(installed(NODE, READ, origin))
    const grant = grantFor(NODE, origin)
    expect(detailOf(all, `${origin}#mine`, grant, { folderName: (each) => each === origin ? 'my-names' : undefined }).site).toBe('Unpacked · my-names')
    expect(detailOf(all, `${origin}#mine`, grant, { folderName: () => undefined }).site).toBe('Unpacked')
    expect(detailOf(all, `${origin}#mine`, grant).site).toBe('Unpacked')
  })

  it('is the host of a site for an integration a site offered', () => {
    expect(detailOf(seeded(installed(NODE, READ)), `${ORIGIN}#mine`, grantFor(NODE, ORIGIN), { folderName: () => 'my-names' }).site).toBe(new URL(ORIGIN).hostname)
  })
})

describe('the page of a widget', () => {
  it('names it a widget of its site, not the page a new tab opens, and says what it does in a private window', () => {
    const row = widgetRow()
    const detail = detailOf([row], row.id)
    expect(detail.chips).toEqual(['Widget'])
    expect(detail.about).toBe('A small page of this site that a dashboard can show.')
    expect(detail.privateWindows).toMatchObject({ settable: true, allowed: false })
    expect(detail.privateWindows.words).not.toContain('sites that use it')
  })
})

describe('its grants', () => {
  it('words the grant of the type and marks which can be switched', () => {
    const declaration: Integration = { ...NODE, background: true }
    const all = seeded(installed(declaration, READ))
    const grant = grantFor(declaration, ORIGIN, { grants: [{ id: 'network-node', risk: 5, optional: false, on: true }, { id: 'background', risk: 6, optional: true, on: false }] })
    expect(detailOf(all, `${ORIGIN}#mine`, grant).grants).toEqual([
      { id: 'network-node', words: 'Connects to the network on its own', icon: 'code-network', risk: 5, optional: false, on: true },
      { id: 'background', words: 'Runs while the browser runs', icon: 'grant-background', risk: 6, optional: true, on: false }
    ])
  })

  it('words the grant that shares bandwidth and storage as the install question did, and not by its id', () => {
    const all = seeded(installed(NODE, READ))
    const grant = grantFor(NODE, ORIGIN, { grants: [{ id: 'network-node', risk: 5, optional: false, on: true }, { id: 'share', risk: 6, optional: false, on: true }] })
    expect(detailOf(all, `${ORIGIN}#mine`, grant).grants.map((item) => [item.words, item.icon])).toEqual([['Connects to the network on its own', 'code-network'], ['Shares your bandwidth and storage with the network', 'code-network']])
  })

  it('words the grant to answer the browser\'s own calls as its install did, with the lines the facts give under it', () => {
    const node: Integration = { type: 'network-node', id: 'swaps', name: 'Swaps', codes: ['BOLTZ_NET_0_1'] }
    const all = seeded(installed(node, 'BOLTZ_NET_0_1'))
    const grant = grantFor(node, ORIGIN, { grants: [{ id: 'network-node', risk: 5, optional: false, on: true }, { id: 'browser-calls', risk: 6, optional: false, on: true }] })
    const asked: Integration[] = []
    const row = detailOf(all, `${ORIGIN}#swaps`, grant, { browserCallsDetail: (declaration) => { asked.push(declaration); return 'It learns the fees.' } }).grants[1]
    expect(row).toEqual({ id: 'browser-calls', words: 'Answers your browser\'s own payments', detail: 'It learns the fees.', icon: 'code-network', risk: 6, optional: false, on: true })
    expect(asked).toEqual([node])
    const plain = detailOf(all, `${ORIGIN}#swaps`, grant).grants[1]
    expect(plain).toEqual({ id: 'browser-calls', words: 'Answers your browser\'s own payments', icon: 'code-network', risk: 6, optional: false, on: true })
  })

  it('words the grant of a resolver as one that can make a node contact a server a name\'s contract chooses, and one that lists NAMES_0_3 as one that can also send a name to a server it chooses', () => {
    const plain: Integration = { type: 'name-resolution', id: 'plain', name: 'Plain', namespaces: ['.sol'] }
    const addresses: Integration = { type: 'name-resolution', id: 'addresses', name: 'Addresses', namespaces: ['.sol'], codes: ['NAMES_0_3'] }
    const all = seeded(installed(plain, '.sol'), installed(addresses, '.sol'))
    const held = (declaration: Integration): IntegrationGrant => grantFor(declaration, ORIGIN, { grants: [{ id: 'name-resolution', risk: 6, optional: false, on: true }] })
    expect(detailOf(all, `${ORIGIN}#plain`, held(plain)).grants[0]?.words).toBe('Looks up the records of names, and can make a node contact a server a name\'s contract chooses')
    expect(detailOf(all, `${ORIGIN}#addresses`, held(addresses)).grants[0]?.words).toBe('Looks up the records of names, can make a node contact a server a name\'s contract chooses, and can send a name to a server it chooses')
  })

  it('says an installed Account answered a different key for an address it gave before, and only while it is otherwise working', () => {
    const descriptor = { algorithm: { mode: 'ecdsa', scheme: 'secp256k1', capabilities: ['sign'] }, key: { keyList: ['m/44\'/60\'/0\'/0/{0-*}'], held: 'here' }, context: { chain: 'ethereum', maxPayloadSize: 4096 } } as AccountIntegration['descriptors'][number]
    const account: AccountIntegration = { type: 'account', id: 'savings', name: 'Savings', descriptors: [descriptor] }
    const all = seeded(installed(account, 'account'))
    const asked: string[] = []
    const health = detailOf(all, `${ORIGIN}#savings`, undefined, { keyChanged: (who) => { asked.push(who); return true } }).health
    expect(health).toMatchObject({ status: 'failing', reason: 'This Account answered a different key for an address it gave before; the new key was refused.' })
    expect(asked).toHaveLength(1)
    expect(health).not.toHaveProperty('since')
    expect(detailOf(all, `${ORIGIN}#savings`, undefined, { keyChanged: () => true, keyChangedSince: () => 5000 }).health).toMatchObject({ since: 5000 })
    expect(detailOf(all, `${ORIGIN}#savings`, undefined, { keyChanged: () => false }).health).toEqual({ status: 'working' })
    expect(detailOf(all, `${ORIGIN}#savings`, undefined).health).toEqual({ status: 'working' })
  })

  it('words the USB grant of the ledger by the vendors it names, with the devices the person approved under it', () => {
    const descriptor = { algorithm: { mode: 'ecdsa', scheme: 'secp256k1', capabilities: ['sign'] }, key: { keyList: ['m/44\'/60\'/0\'/0/{0-*}'], held: 'device' }, context: { chain: 'ethereum', maxPayloadSize: 4096 } } as AccountIntegration['descriptors'][number]
    const ledger: AccountIntegration = { type: 'account', id: 'ledger', name: 'Ledger', descriptors: [descriptor], capabilities: { devices: { hid: [{ vendorId: 0x2c97 }] } } }
    const all = seeded(installed(ledger, 'account'))
    const grant = grantFor(ledger, ORIGIN, { grants: [{ id: 'account', risk: 10, optional: false, on: true }] })
    const principal = grant.principal
    const asked: string[] = []
    const held = { heldKind: (who: string, kind: string) => who === principal && kind === 'devices.hid' }
    const hid = detailOf(all, `${ORIGIN}#ledger`, grant, { ...held, approvedDevices: (who) => { asked.push(who); return ['Nano X', 'Nano S'] } }).grants.find((item) => item.id === 'capability:devices.hid')
    expect(hid).toEqual({ id: 'capability:devices.hid', words: 'Use USB devices that match: Ledger (vendor 2c97)', detail: 'Nano X, Nano S (approved)', icon: 'devices.hid', risk: 8, optional: false, on: true })
    expect(asked).toEqual([principal])
    expect(detailOf(all, `${ORIGIN}#ledger`, grant, held).grants.find((item) => item.id === 'capability:devices.hid')?.detail).toBeUndefined()
    // A grant the ledger no longer holds is shown off, whatever the record says.
    expect(detailOf(all, `${ORIGIN}#ledger`, grant, { heldKind: () => false }).grants.find((item) => item.id === 'capability:devices.hid')?.on).toBe(false)
  })

  it('names the file and the commands of a program under its grant, and keeps the row with an Allow once the ledger holds it no more', () => {
    const programs = [{ name: 'tool', title: 'Tool', file: 'tool', commands: { run: ['--serve'] } }]
    const runner: Integration = { type: 'network-node', id: 'runner', name: 'Runner', codes: ['LLM_0_1'], entry: 'node.html', capabilities: { native: { programs } } }
    const all = seeded(installed(runner, 'LLM_0_1'))
    const grant = grantFor(runner, ORIGIN, { grants: [{ id: 'network-node', risk: 5, optional: false, on: true }] })
    const rowOf = (extra: Partial<DetailFacts>) => detailOf(all, `${ORIGIN}#runner`, grant, extra).grants.find((item) => item.id === 'capability:native.run')
    const allowKind = async (): Promise<void> => {}
    const { words, detail } = capabilityRowsOf(runner)[0]!
    expect(detail).toMatch(/a file named tool\b[^]*\ntool --serve$/)
    expect(rowOf({ heldKind: () => true, allowKind })).toEqual({ id: 'capability:native.run', words, detail, icon: 'native.run', risk: 10, optional: false, on: true })
    expect(rowOf({ heldKind: () => false, allowKind })).toEqual({ id: 'capability:native.run', words, detail, icon: 'native.run', risk: 10, optional: false, on: false, allow: true })
    // One Orivon turned off gets nothing back, and a page that cannot ask offers nothing.
    expect(rowOf({ heldKind: () => false, allowKind, revocationOf: () => 'It was unsafe.' })?.allow).toBeUndefined()
    expect(rowOf({ heldKind: () => false })?.allow).toBeUndefined()
  })

  it('words the camera grant of an Account as its install did, a row with the camera icon and the risk it was asked at, on while the ledger holds it', () => {
    const descriptor = { algorithm: { mode: 'ecdsa', scheme: 'secp256k1', capabilities: ['sign'] }, key: { keyList: ['m/44\'/60\'/0\'/0/{0-*}'], held: 'here' }, context: { chain: 'ethereum', maxPayloadSize: 4096 } } as AccountIntegration['descriptors'][number]
    const signer: AccountIntegration = { type: 'account', id: 'signer', name: 'Signer', descriptors: [descriptor], capabilities: { media: { camera: true } } }
    const all = seeded(installed(signer, 'account'))
    const grant = grantFor(signer, ORIGIN, { grants: [{ id: 'account', risk: 10, optional: false, on: true }] })
    const camera = detailOf(all, `${ORIGIN}#signer`, grant, { heldKind: (_who, kind) => kind === 'media.camera' }).grants.find((item) => item.id === 'capability:media.camera')
    expect(camera).toEqual({ id: 'capability:media.camera', words: 'Use the camera in its panel', icon: 'media.camera', risk: 5, optional: false, on: true })
    expect(detailOf(all, `${ORIGIN}#signer`, grant, { heldKind: () => false }).grants.find((item) => item.id === 'capability:media.camera')?.on).toBe(false)
    const rowOf = (extra: Partial<DetailFacts>) => detailOf(all, `${ORIGIN}#signer`, grant, extra).grants.find((item) => item.id === 'capability:media.camera')
    const allowKind = async (): Promise<void> => {}
    expect(rowOf({ heldKind: () => false, allowKind })).toEqual({ ...camera, on: false, allow: true })
    expect(rowOf({ heldKind: () => true, allowKind })?.allow).toBeUndefined()
    expect(rowOf({ heldKind: () => false, allowKind, revocationOf: () => 'It was unsafe.' })?.allow).toBeUndefined()
    expect(rowOf({ heldKind: () => false })?.allow).toBeUndefined()
  })

  it('words the grant of a protocol by the schemes it serves, with no clause about the servers it reaches', () => {
    const protocol: Integration = { type: 'protocol', id: 'pages', name: 'Pages', schemes: ['pages'] }
    const grant = grantFor(protocol, ORIGIN, { grants: [{ id: 'protocol', risk: 6, optional: false, on: true }] })
    expect(detailOf(seeded(installed(protocol, 'pages')), `${ORIGIN}#pages`, grant).grants).toEqual([
      { id: 'protocol', words: 'Serves the pages of pages:// addresses in your browser, with no check by Orivon of what it sends', icon: 'https.connect', risk: 6, optional: false, on: true }
    ])
  })

  it('lists no stored item of a server or of a kind: the broker\'s ledger holds the kinds, and the page lists them from it', () => {
    const protocol: Integration = { type: 'protocol', id: 'pages', name: 'Pages', schemes: ['pages'], capabilities: { net: { https: { connect: ['index.example:443'] } } } }
    const grant = grantFor(protocol, ORIGIN, { grants: [{ id: 'protocol', risk: 6, optional: false, on: true }, { id: 'net:index.example:443', risk: 5, optional: false, on: true }, { id: 'capability:https.connect', risk: 5, optional: false, on: true }] })
    expect(detailOf(seeded(installed(protocol, 'pages')), `${ORIGIN}#pages`, grant).grants.map((item) => item.id)).toEqual(['protocol'])
  })

  it('lists, read-only, each kind of the declaration that the broker holds for the integration, in the words the install question drew it', () => {
    const protocol: Integration = { type: 'protocol', id: 'pages', name: 'Pages', schemes: ['pages'], capabilities: { net: { https: { connect: ['index.example:443'] } } } }
    const all = seeded(installed(protocol, 'pages'))
    const grant = grantFor(protocol, ORIGIN, { grants: [{ id: 'protocol', risk: 6, optional: false, on: true }] })
    const row = capabilityRowsOf(protocol)[0]
    expect(row).toMatchObject({ id: 'capability:https.connect', capability: 'https.connect' })
    expect(row?.words).toBe('Connect to index.example')
    const asked: Array<[string, string]> = []
    const held = detailOf(all, `${ORIGIN}#pages`, grant, { heldKind: (who, kind) => { asked.push([who, kind]); return kind === 'https.connect' } }).grants
    expect(held.map((item) => item.id)).toEqual(['protocol', 'capability:https.connect'])
    expect(held[1]).toEqual({ id: 'capability:https.connect', words: row?.words, icon: 'https.connect', risk: row?.risk, optional: false, on: true })
    expect(asked).toEqual([[grant.principal, 'https.connect']])
    expect(detailOf(all, `${ORIGIN}#pages`, grant, { heldKind: () => false }).grants.map((item) => item.id)).toEqual(['protocol'])
    expect(detailOf(all, `${ORIGIN}#pages`, grant).grants.map((item) => item.id)).toEqual(['protocol'])
  })

  it('words the grant of a network node as its type does, and lists the kind it holds beside it', () => {
    const named: Integration = { type: 'network-node', id: 'node', name: 'Node', codes: ['BTC_NET_0_1'], capabilities: { net: { https: { connect: ['api.example.org:443'] } } } }
    const grant = grantFor(named, ORIGIN, { grants: [{ id: 'network-node', risk: 5, optional: false, on: true }] })
    const grants = detailOf(seeded(installed(named, 'BTC_NET_0_1')), `${ORIGIN}#node`, grant, { heldKind: () => true }).grants
    expect(grants).toEqual([
      { id: 'network-node', words: 'Connects to the network on its own', icon: 'code-network', risk: 5, optional: false, on: true },
      expect.objectContaining({ id: 'capability:https.connect', icon: 'https.connect', optional: false, on: true })
    ])
    const open: Integration = { type: 'network-node', id: 'node', name: 'Node', codes: ['BTC_NET_0_1'] }
    expect(detailOf(seeded(installed(open, 'BTC_NET_0_1')), `${ORIGIN}#node`, grantFor(open), { heldKind: () => true }).grants[0]?.words).toBe('Connects to the network on its own')
  })

  it('words the grant that reads a resolver\'s contracts as the install question did, and falls back to its id when the row declares none now', () => {
    const declared = resolverOf([describing(plain())])
    const held = grantFor(declared, ORIGIN, { grants: [{ id: 'name-resolution', risk: 6, optional: false, on: true }, { id: 'name-calls', risk: 3, optional: false, on: true }] })
    const words = detailOf(seeded(installed(declared, '.demo')), `${ORIGIN}#demo`, held).grants.map((item) => item.words)
    expect(words).toEqual(['Looks up the records of names, and can make a node contact a server a name\'s contract chooses', 'Reads calls to 1 contract on the Ethereum network for .demo names, once your Web3 Score providers check it'])
    const bare = resolverOf(undefined)
    expect(detailOf(seeded(installed(bare, '.demo')), `${ORIGIN}#demo`, held).grants.map((item) => item.words)[1]).toBe('name-calls')
  })

  it('words the grant of a resolver\'s gateways by the hosts whose links open as names', () => {
    const gateways = resolverOf(undefined, { gateways: [{ host: 'eth.limo', namespace: '.eth' }] } as never)
    const held = grantFor(gateways, ORIGIN, { grants: [{ id: 'name-gateways', risk: 5, optional: false, on: true }] })
    const words = detailOf(seeded(installed(gateways, '.demo')), `${ORIGIN}#demo`, held).grants[0]?.words
    expect(words).toContain('Opens links to eth.limo as .eth names')
  })

  it('has none for a built-in, and none for an integration whose record is gone', () => {
    const all = seeded(helios, installed(NODE, READ))
    expect(detailOf(all, 'builtin:helios').grants).toEqual([])
    expect(detailOf(all, `${ORIGIN}#mine`).grants).toEqual([])
  })

  it('knows nothing of an integration that is not in the registry', () => {
    expect(entryDetail({ all: seeded(helios), id: 'builtin:nobody', grant: undefined, facts: facts(), resolved })).toBeUndefined()
  })
})
