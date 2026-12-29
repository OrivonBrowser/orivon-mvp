// An origin under the unpacked name is refused by the install plan unless the plan's own deps say a folder is being installed: a site cannot
// hold that name, and nothing a request carries can set the flag.
import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { UNPACKED_HOST, slugOf, unpackedOrigin } from '../../../integrations/unpacked-origin.js'
import { buildInstallPlan, checkDeclaration } from '../install-plan.js'
import type { DeclarationContext } from '../install-plan.js'
import { manifestRead, planDeps, standardsWith } from './plan-support.js'

const score: Integration = { type: 'web3-score', id: 'score', name: 'Site score', address: 'ipfs://bafy' }
const FOLDER = unpackedOrigin(slugOf('/home/dev/my-names', 'a'.repeat(64)))
const codesOf = async (origin: string, over: { unpacked?: true } = {}): Promise<readonly string[]> => {
  const result = await buildInstallPlan(planDeps(manifestRead([score], origin), over).deps, { hintedUrl: `${origin}/` })
  if (!result.ok) throw new Error(result.refusal.words)
  return result.plan.items.flatMap((item) => item.refusals.map((refusal) => refusal.code))
}

describe('an origin under the unpacked name', () => {
  it('is the name of a folder, under `unpacked.invalid`', () => {
    expect(FOLDER.endsWith(`.${UNPACKED_HOST}`)).toBe(true)
  })

  it('is refused as an unsafe origin when the plan was not built for a folder', async () => {
    expect(await codesOf(FOLDER)).toEqual(['unsafe-origin'])
  })

  it('is refused at any depth under the name, when the plan was not built for a folder', async () => {
    expect(await codesOf(`https://deeper.${new URL(FOLDER).hostname}`)).toEqual(['unsafe-origin'])
  })

  it('is not an origin of a folder when it is the name alone, so the unpacked rule has nothing to say of it', async () => {
    expect(await codesOf(`https://${UNPACKED_HOST}`)).toEqual([])
  })

  it('goes on to the plan once the plan\'s own deps say a folder is being installed', async () => {
    expect(await codesOf(FOLDER, { unpacked: true })).toEqual([])
  })

  it('is refused by the check on one declaration, as by the plan, unless the context carries the flag', () => {
    const context: DeclarationContext = { origin: FOLDER, entries: [], standards: standardsWith(), revocationFor: () => undefined }
    expect(checkDeclaration(score, context).map((refusal) => refusal.code)).toEqual(['unsafe-origin'])
    expect(checkDeclaration(score, { ...context, unpacked: true })).toEqual([])
  })

  it('still refuses the reserved built-in name when the flag is set: a folder is never the browser\'s own', async () => {
    expect(await codesOf('https://orivon.invalid', { unpacked: true })).toEqual(['unsafe-origin'])
  })
})

describe('the other origins', () => {
  it('are planned as before, with the flag set or not', async () => {
    expect(await codesOf('https://site.example')).toEqual([])
    expect(await codesOf('https://site.example', { unpacked: true })).toEqual([])
  })
})
