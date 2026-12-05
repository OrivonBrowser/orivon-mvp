// A dashboard that is its package's page is never a choice for a new tab, and nothing that chooses a dashboard or gives it the list of integrations reaches it: Use is refused before
// any question or grant, the choice stays Orivon's own new tab, and the list is given back to no origin on its account.
import { describe, expect, it, vi } from 'vitest'
import type { CodeGrantPlan } from '../../../broker/use-contracts.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { chooseDashboard, dashboardOriginLeft } from '../dashboard-choice.js'
import { dashboardCommands, INTEGRATION_LIST_CODE, restoreListGrant } from '../dashboard-commands.js'
import { builtinRow, installedRow, SITE } from './dashboard-fixtures.js'

const PAGE = installedRow({ key: 'page:home', state: 'on', order: 0 })
const REF = { id: PAGE.id, key: 'page:home' }
const plan: CodeGrantPlan = { origin: SITE, codes: [{ code: INTEGRATION_LIST_CODE, known: true, declined: false, groups: [{ id: 'read', words: 'See every integration you installed', risk: 10, section: 'integration-list', alreadyGranted: false }] }], unasked: true }

function commandsOver (rows: readonly IntegrationEntry[]) {
  const ask = vi.fn(async () => ({ response: 1, checkboxChecked: false }))
  const grant = vi.fn()
  const change = vi.fn(() => ({ ok: true, entries: rows }))
  const commands = dashboardCommands({
    service: { privateSession: false, entries: () => rows, wouldRefuse: () => undefined, change } as never,
    dashboard: () => ({ settled: async () => {}, tryAgain: () => {} }),
    broker: () => ({ use: { plan: () => plan, grant } }) as never,
    ask,
    turnedOff: () => false
  })
  return { commands, ask, grant, change }
}

describe('the page of a package among the dashboards', () => {
  it('is refused by Use as an entry that is not a dashboard, with no question, no grant and no change', async () => {
    const { commands, ask, grant, change } = commandsOver([builtinRow(), PAGE])
    expect(await commands.use(REF, {} as never)).toEqual({ ok: false, reason: 'unknown-entry' })
    expect(ask).not.toHaveBeenCalled()
    expect(grant).not.toHaveBeenCalled()
    expect(change).not.toHaveBeenCalled()
  })

  it('is no dashboard a new tab opens, with the built-in off or on, so its session is never the one the list goes to', () => {
    const inputs = { privateSession: false, healthOf: () => ({ status: 'ready' }) as never, bundleHashOf: () => 'c'.repeat(64), failedToLoad: new Set<string>() }
    expect(chooseDashboard({ ...inputs, entries: [builtinRow(), PAGE] }).pick).toEqual({ kind: 'builtin' })
    expect(chooseDashboard({ ...inputs, entries: [builtinRow({ state: 'off' }), PAGE] }).pick).toEqual({ kind: 'builtin' })
  })

  it('is no dashboard in use: the list is given back to no origin for it, and losing it takes the list from no origin', () => {
    const rows = [builtinRow(), PAGE]
    const broker = { use: { plan: vi.fn(() => plan), grant: vi.fn(), revoke: vi.fn() } }
    expect(restoreListGrant(broker as never, rows, SITE, 'remembered')).toBe(false)
    expect(broker.use.grant).not.toHaveBeenCalled()
    expect(dashboardOriginLeft(rows, [builtinRow()])).toBeUndefined()
    expect(dashboardOriginLeft([builtinRow({ state: 'idle' }), installedRow()], [builtinRow(), PAGE])).toBe(SITE)
  })

  it('leaves a dashboard whose key is its own a choice as before', async () => {
    const { commands, ask } = commandsOver([builtinRow(), installedRow({ state: 'idle' })])
    expect(await commands.use({ id: PAGE.id, key: 'dashboard' }, {} as never)).toEqual({ ok: true })
    expect(ask).toHaveBeenCalledTimes(1)
  })
})
