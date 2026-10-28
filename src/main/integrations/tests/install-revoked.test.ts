import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { declarationHashOf } from '../../../loader/manifest/integrations.js'
import { indexRevocations } from '../../../integrations/revocations.js'
import type { RevocationEntry } from '../../../integrations/revocations.js'
import { buildInstallPlan, checkDeclaration } from '../install-plan.js'
import { SHA, manifestRead, planDeps, standardsWith } from './plan-support.js'
import { ORIGIN } from './support.js'

const search: Integration = { type: 'search', id: 'search', name: 'Search', url: 'https://s.example/?q=%s' }
const catalogue: Integration = { type: 'catalogue', id: 'cat', name: 'Catalogue', feed: 'https://feed.example/a.json' }
const standard: Integration = { type: 'standard', id: 'std', name: 'Std', code: 'TRADE_0_1@site.example', module: 'std.json', hash: SHA }
const entries = (...list: RevocationEntry[]) => indexRevocations({ issued: 1, entries: list })
const plan = async (revoked: ReturnType<typeof entries>, ...declarations: Integration[]) => {
  const { deps } = planDeps(manifestRead(declarations), { integrations: { entries: () => [], privateSession: false, revocationFor: revoked.reasonFor } })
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
