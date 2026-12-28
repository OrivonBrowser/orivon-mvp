// An integration or a package is called by the name it declares, which the browser draws in its own rows and sheets, so a name that reads as the browser's own is refused at the
// install, whatever its case and however its letters are spelled.
import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { buildInstallPlan } from '../install-plan.js'
import type { InstallPlanResult } from '../install-plan.js'
import { manifestRead, planDeps } from './plan-support.js'
import { ORIGIN, cryptoDeclaration } from './support.js'

const named = (name: string): Integration => ({ ...cryptoDeclaration('xmr'), name })

async function planOf (declarations: readonly Integration[], over: Record<string, unknown> = {}): Promise<InstallPlanResult> {
  return await buildInstallPlan(planDeps(manifestRead(declarations, ORIGIN, over)).deps, { hintedUrl: ORIGIN })
}

const itemRefusals = async (name: string): Promise<string[]> => {
  const result = await planOf([named(name)])
  return result.ok ? result.plan.items.flatMap((item) => item.refusals.map((refusal) => refusal.code)) : [result.refusal.code]
}

describe('an install whose declared name reads as the browser', () => {
  it('refuses an integration called Orivon, in the install\'s words', async () => {
    const result = await planOf([named('Orivon')])
    const refusals = result.ok ? result.plan.items.flatMap((item) => item.refusals) : []
    expect(refusals.map((refusal) => refusal.code)).toContain('browser-name')
    expect(refusals.find((refusal) => refusal.code === 'browser-name')?.words).toContain('"Orivon" reads as the name of Orivon itself')
  })

  it.each(['ORIVON', 'orivon', '  Orivon  ', 'Ori-von', 'Оrivon', 'Orіvon'])('refuses %j, which draws the same', async (name) => {
    expect(await itemRefusals(name)).toContain('browser-name')
  })

  it('refuses a package whose declared name is Orivon, so no site is listed in the browser\'s own name', async () => {
    const result = await planOf([cryptoDeclaration('xmr')], { id: 'com.example.prices', name: 'Orivon' })
    expect(result.ok).toBe(false)
    expect(result.ok ? undefined : result.refusal.code).toBe('browser-name')
  })

  it('adds an integration and a package called anything that does not read as the browser', async () => {
    expect(await itemRefusals('Orivon Prices')).not.toContain('browser-name')
    expect(await itemRefusals('Prices')).not.toContain('browser-name')
    const plan = await planOf([cryptoDeclaration('xmr')], { id: 'com.example.prices', name: 'Prices' })
    expect(plan.ok).toBe(true)
  })
})
