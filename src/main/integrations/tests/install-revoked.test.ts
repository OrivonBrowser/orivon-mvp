import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { declarationHashOf } from '../../../loader/manifest/integrations.js'
import { indexRevocations } from '../../../integrations/revocations.js'
import type { RevocationEntry } from '../../../integrations/revocations.js'
import { buildInstallPlan, checkDeclaration } from '../install-plan.js'
import { MODULES, SHA, manifestRead, planDeps, standardsWith } from './plan-support.js'
import { ORIGIN, installed, seeded } from './support.js'

const search: Integration = { type: 'search', id: 'search', name: 'Search', url: 'https://s.example/?q=%s' }
const catalogue: Integration = { type: 'catalogue', id: 'cat', name: 'Catalogue', feed: 'https://feed.example/a.json' }
const standard: Integration = { type: 'standard', id: 'std', name: 'Std', code: 'TRADE_0_1@site.example', module: 'std.json', hash: SHA }
const entries = (...list: RevocationEntry[]) => indexRevocations({ issued: 1, entries: list })
const plan = async (revoked: ReturnType<typeof entries>, ...declarations: Integration[]) => {
  const { deps } = planDeps(manifestRead(declarations), { integrations: { entries: () => [], privateSession: false, holdsUnreadable: () => false, holdsUnreadableId: () => false, holdsPastCapId: () => false, roomForRows: () => 1024, roomForRecords: () => 1024, blockedFiles: () => [], noteBlocked: () => undefined, revocationFor: revoked.reasonFor } })
  const result = await buildInstallPlan(deps, { hintedUrl: ORIGIN })
  if (!result.ok) throw new Error(result.refusal.words)
  return result.plan
}

describe('an install the revocation list names', () => {
  it('is refused in the words of the list when the hash of the declaration is named', async () => {
    const built = await plan(entries({ kind: 'hash', value: declarationHashOf(search), reason: 'It sent addresses away.' }), search, catalogue)
    expect(built.items[0]?.refusals).toEqual([{ code: 'revoked', words: 'Orivon has turned this integration off: It sent addresses away.' }])
    expect(built.items[1]?.refusals).toEqual([])
    expect(built.needsBundle).toBe(false)
  })

  it('is refused for every integration of a site the list names', async () => {
    const built = await plan(entries({ kind: 'origin', value: ORIGIN, reason: 'A fake site.' }), search, catalogue)
    expect(built.items.map((item) => item.refusals.map((refusal) => refusal.code))).toEqual([['revoked'], ['revoked']])
  })

  it('is refused for the module a standard names by its hash and for the code it defines', async () => {
    const byHash = await plan(entries({ kind: 'hash', value: SHA, reason: 'The module is bad.' }), standard)
    expect(byHash.items[0]?.refusals.map((refusal) => refusal.code)).toEqual(['revoked'])
    const byCode = await plan(entries({ kind: 'code', value: 'TRADE_0_1@site.example', reason: 'The code is bad.' }), standard)
    expect(byCode.items[0]?.refusals[0]?.words).toBe('Orivon has turned this integration off: The code is bad.')
  })

  it('is not refused when the list names something else', async () => {
    const built = await plan(entries({ kind: 'origin', value: 'https://other.example', reason: 'Fake.' }, { kind: 'hash', value: 'dd'.repeat(32), reason: 'Bad.' }), search)
    expect(built.items[0]?.refusals).toEqual([])
  })

  it('is refused by the check on one declaration too, so use on the fly cannot run it', () => {
    const revokedBy = entries({ kind: 'origin', value: ORIGIN, reason: 'A fake site.' })
    const context = { origin: ORIGIN, entries: [], standards: standardsWith(), revocationFor: revokedBy.reasonFor }
    expect(checkDeclaration(search, context).map((refusal) => refusal.code)).toEqual(['revoked'])
    expect(checkDeclaration(search, { origin: ORIGIN, entries: [], standards: standardsWith(), revocationFor: () => undefined })).toEqual([])
  })
})

describe('a new definition of the code of a standard Orivon turned off', () => {
  const CODE = 'TRADE_0_1@site.example'
  const std = (id: string, hash: string, code = CODE): Integration => ({ type: 'standard', id, name: 'Std', code, module: 'std.json', hash })
  const old = std('old', 'aa'.repeat(32))
  const redefined = std('new', 'bb'.repeat(32))
  const planFor = async (declaration: Integration, revokedBy: ReturnType<typeof entries>, rows: ReturnType<typeof seeded>, live?: string) => {
    const { deps } = planDeps(manifestRead([declaration]), { integrations: { entries: () => rows, privateSession: false, holdsUnreadable: () => false, holdsUnreadableId: () => false, holdsPastCapId: () => false, roomForRows: () => 1024, roomForRecords: () => 1024, blockedFiles: () => [], noteBlocked: () => undefined, revocationFor: revokedBy.reasonFor }, ...(live === undefined ? {} : { standards: standardsWith([{ ...MODULES.read, code: live }]) }) })
    const result = await buildInstallPlan(deps, { hintedUrl: ORIGIN })
    if (!result.ok) throw new Error(result.refusal.words)
    return result.plan.items[0]?.refusals.map((refusal) => refusal.code)
  }
  const held = seeded(installed(old, 'standard'))
  const turnedOff = entries({ kind: 'hash', value: 'aa'.repeat(32), reason: 'The module hides a transfer.' })

  it('is refused while the turned-off row is installed, though the list names only the hash of its module', async () => {
    expect(await planFor(redefined, turnedOff, held)).toEqual(['revoked-code'])
  })

  it('is refused in words that say what to do, and by the check on one declaration too', () => {
    const [refusal] = checkDeclaration(redefined, { origin: ORIGIN, entries: held, standards: standardsWith(), revocationFor: turnedOff.reasonFor })
    expect(refusal?.words).toContain('Remove that integration first, or define a new MAJOR version of the code')
    expect(checkDeclaration(redefined, { origin: ORIGIN, entries: [], standards: standardsWith(), revocationFor: turnedOff.reasonFor })).toEqual([])
  })

  it('is not refused when the row is not turned off, when the list no longer names it, or for another code', async () => {
    expect(await planFor(redefined, entries(), held, CODE)).toEqual([])
    expect(await planFor(redefined, entries({ kind: 'hash', value: 'cc'.repeat(32), reason: 'Other.' }), held, CODE)).toEqual([])
    expect(await planFor(std('new', 'bb'.repeat(32), 'TRADE_0_2@site.example'), turnedOff, held, CODE)).toEqual([])
  })

  it('does not count the integration itself, which the update of a row decides', async () => {
    expect(await planFor(std('old', 'bb'.repeat(32)), turnedOff, held)).toEqual([])
  })

  it('is refused for the lower and higher minors the grants cover at MAJOR 1 or above, and allowed for another MAJOR', async () => {
    const trade = (minor: number, major = 1): string => `TRADE_${String(major)}_${String(minor)}@site.example`
    const rows = seeded(installed(std('old', 'aa'.repeat(32), trade(2)), 'standard'))
    expect(await planFor(std('new', 'bb'.repeat(32), trade(3)), turnedOff, rows)).toEqual(['revoked-code'])
    expect(await planFor(std('new', 'bb'.repeat(32), trade(1)), turnedOff, rows)).toEqual(['revoked-code'])
    expect(await planFor(std('new', 'bb'.repeat(32), trade(0, 2)), turnedOff, rows)).toEqual([])
  })

  it('is refused while the row\'s definition is not live, though the list no longer names it', async () => {
    expect(await planFor(redefined, entries(), held)).toEqual(['revoked-code'])
  })
})
