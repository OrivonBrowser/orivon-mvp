// The Web3sites section's limits: the rows each site is listed with, and the one request that changes a daily budget. The page is
// Settings alone (`pages`), the origin is a canonical one, and every field is checked here before the broker is asked.
import { describe, expect, it, vi } from 'vitest'
import { MAX_DAILY_BUDGET } from '../../../broker/grants/code-grant-storage.js'
import type { InternalCaller } from '../../pages/internal-ipc.js'
import { SchemeChoices } from '../../scheme-routing/scheme-choices.js'
import type { BudgetRow, BudgetSettings } from '../../standards/budget-rows.js'
import { appsDomain } from '../apps-domain.js'

const CALLER = {} as InternalCaller
const SITE = 'https://chat.eth'
const ROW: BudgetRow = { code: 'LLM_0_1', group: 'respond', words: 'AI model (respond)', unit: 'tokens', budget: 200_000, used: 5, refused: 0, usage: '5 of 200,000 tokens used today', after: 'tokens a day', min: 1, max: MAX_DAILY_BUDGET }
const NO_ROUTES: Parameters<typeof appsDomain>[0]['routes'] = { stateOf: () => 'off' as const, kindOf: () => null, unreadable: () => false, blockedFor: () => undefined, integration: () => undefined, set: () => {} }

function setup (budgets?: BudgetSettings) {
  const domain = appsDomain({
    permissions: { list: async () => [{ origin: SITE, appName: 'Chat', rows: [], pickedPathRows: [] }], revokePickedPath: async () => {} },
    switches: { rowsFor: async () => [], idleApps: async () => [], set: async () => 'ok' },
    devices: { rows: () => [], forget: () => false },
    links: new SchemeChoices(null),
    userDataPath: '/nonexistent',
    identity: async () => 'session-only',
    routes: NO_ROUTES,
    keptOffline: async () => null,
    iconFor: () => null,
    keptName: async () => null,
    pinnedOrigins: async () => [],
    ...(budgets === undefined ? {} : { budgets })
  })
  return async (command: unknown): Promise<unknown> => await domain.handle(command, CALLER)
}

const settings = (held = true): { settings: BudgetSettings, set: ReturnType<typeof vi.fn> } => {
  const set = vi.fn(() => held)
  return { settings: { rowsFor: (holder) => holder === SITE ? [ROW] : [], set }, set }
}
const ask = { type: 'setBudget', origin: SITE, code: 'LLM_0_1', group: 'respond', dailyBudget: 50_000 }

describe('the limits in the Web3sites list', () => {
  it('gives each site the metered groups it holds, and none when the section is wired without budgets', async () => {
    const withBudgets = await setup(settings().settings)({ type: 'list' }) as { apps: Array<{ budgets?: unknown }> }
    expect(withBudgets.apps[0]?.budgets).toEqual([ROW])
    const without = await setup()({ type: 'list' }) as { apps: Array<{ budgets?: unknown }> }
    expect(without.apps[0]).not.toHaveProperty('budgets')
  })
})

describe('a site that holds only a metered group', () => {
  it('is asked for as a listed site when the section is wired with budgets, so its limit can be reached', async () => {
    const idleApps = vi.fn(async (_listed: ReadonlySet<string>, holdsMore?: (origin: string) => boolean) => holdsMore?.('https://only-limits.eth') === true ? [{ origin: 'https://only-limits.eth', appName: 'Only limits' }] : [])
    const domain = appsDomain({
      permissions: { list: async () => [], revokePickedPath: async () => {} },
      switches: { rowsFor: async () => [], idleApps, set: async () => 'ok' },
      devices: { rows: () => [], forget: () => false },
      links: new SchemeChoices(null),
      userDataPath: '/nonexistent',
      identity: async () => 'session-only',
      routes: NO_ROUTES,
      keptOffline: async () => null,
      iconFor: () => null,
      keptName: async () => null,
      pinnedOrigins: async () => [],
      budgets: { rowsFor: (holder) => holder === 'https://only-limits.eth' ? [ROW] : [], set: () => true }
    })
    const listed = await domain.handle({ type: 'list' }, CALLER) as { apps: Array<{ origin: string, budgets?: unknown }> }
    expect(listed.apps.map((app) => [app.origin, app.budgets])).toEqual([['https://only-limits.eth', [ROW]]])
  })
})

describe('the request that changes a daily budget', () => {
  it('is for Settings only', () => {
    expect(appsDomain({ permissions: {} as never, switches: {} as never, devices: { rows: () => [], forget: () => false }, links: new SchemeChoices(null), userDataPath: '/x', identity: async () => 'keychain', routes: NO_ROUTES, keptOffline: async () => null, iconFor: () => null, keptName: async () => null, pinnedOrigins: async () => [] }).pages).toEqual(['settings'])
  })

  it('names the site, the module\'s code, the group and the number, and answers whether the site held the grant', async () => {
    const { settings: wired, set } = settings()
    expect(await setup(wired)(ask)).toEqual({ ok: true })
    expect(set).toHaveBeenCalledWith(SITE, { code: 'LLM_0_1', group: 'respond', dailyBudget: 50_000 })
    const none = settings(false)
    expect(await setup(none.settings)(ask)).toEqual({ ok: false })
  })

  it.each([
    ['an origin that is not canonical', { origin: 'https://Chat.eth/path' }],
    ['no origin', { origin: undefined }],
    ['a code that is not a standard code', { code: '../../etc' }],
    ['a group that is not a name', { group: 'a b' }],
    ['a budget of zero', { dailyBudget: 0 }],
    ['a fraction', { dailyBudget: 0.5 }],
    ['a budget over the ceiling', { dailyBudget: MAX_DAILY_BUDGET + 1 }],
    ['a budget as text', { dailyBudget: '50000' }],
    ['no budget', { dailyBudget: undefined }]
  ])('refuses %s without asking the broker', async (_name, over) => {
    const { settings: wired, set } = settings()
    expect(await setup(wired)({ ...ask, ...over })).toEqual({ ok: false })
    expect(set).not.toHaveBeenCalled()
  })

  it('refuses when the section has no budgets wired, and when the broker throws', async () => {
    expect(await setup()(ask)).toEqual({ ok: false })
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await setup({ rowsFor: () => [], set: () => { throw new Error('boom') } })(ask)).toEqual({ ok: false })
    quiet.mockRestore()
  })
})
