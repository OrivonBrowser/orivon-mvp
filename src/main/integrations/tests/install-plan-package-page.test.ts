// The rows a plan adds for a dashboard: under the key of a package's page when the manifest's `package.gui` is its entry, and under the dashboard's key otherwise.
import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { buildInstallPlan } from '../install-plan.js'
import { manifestRead, planDeps } from './plan-support.js'
import { ORIGIN } from './support.js'

const records: Integration = { type: 'dashboard', id: 'records', name: 'Records', entry: 'records.html' }
const home: Integration = { type: 'dashboard', id: 'home', name: 'Home', entry: 'home.html' }

async function keysOfPlan (declarations: readonly Integration[], over: Record<string, unknown>): Promise<string[]> {
  const result = await buildInstallPlan(planDeps(manifestRead(declarations, ORIGIN, over)).deps, { hintedUrl: ORIGIN })
  if (!result.ok) throw new Error(`refused: ${result.refusal.code}`)
  return result.plan.items.flatMap((item) => item.entries.map((row) => `${item.declaration.id}:${row.key}`))
}

describe('the keys of the rows a plan adds for a dashboard', () => {
  it('are page:<id> for the dashboard whose entry is the manifest\'s package page', async () => {
    expect(await keysOfPlan([records], { package: { gui: 'records.html' } })).toEqual(['records:page:records'])
  })

  it('are the dashboard\'s own key for one whose entry is not that page, and with no package page at all', async () => {
    expect(await keysOfPlan([records], { package: { gui: 'other.html' } })).toEqual(['records:dashboard'])
    expect(await keysOfPlan([records], { package: { summary: 'Records' } })).toEqual(['records:dashboard'])
    expect(await keysOfPlan([records], {})).toEqual(['records:dashboard'])
  })

  it('differ for two dashboards of one site: the page is the package\'s, the other stays a dashboard to choose', async () => {
    expect(await keysOfPlan([records, home], { package: { gui: 'records.html' } })).toEqual(['records:page:records', 'home:dashboard'])
  })
})
