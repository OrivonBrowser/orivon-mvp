import { describe, expect, it, vi } from 'vitest'
import type { CodeGrantPlan } from '../../../broker/use-contracts.js'
import { replaceActive } from '../../../integrations/registry-edit.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { dashboardCommands, dashboardQuestion, INTEGRATION_LIST_CODE, restoreListGrant } from '../dashboard-commands.js'
import { builtinRow, installedRow, SITE } from './dashboard-fixtures.js'
import { widgetRow } from './widget-fixtures.js'

const plan = (granted: boolean, known = true): CodeGrantPlan => ({
  origin: SITE,
  codes: [{ code: INTEGRATION_LIST_CODE, known, declined: false, groups: [{ id: 'read', words: 'See every integration you installed', risk: 10, section: 'integration-list', alreadyGranted: granted }] }],
  unasked: !granted
})

function rig (options: { granted?: boolean, known?: boolean, answer?: number, turnedOff?: boolean, privateSession?: boolean, extra?: readonly IntegrationEntry[] } = {}) {
  let rows: readonly IntegrationEntry[] = [builtinRow(), installedRow({ state: 'idle' }), ...(options.extra ?? [])]
  const grant = vi.fn()
  const ask = vi.fn(async () => ({ response: options.answer ?? 1, checkboxChecked: false }))
  const settled = vi.fn(async () => {})
  const tryAgain = vi.fn()
  const commands = dashboardCommands({
    service: {
      privateSession: options.privateSession === true,
      entries: () => rows,
      change: (edit) => {
        const result = edit(rows)
        if (!result.ok) return { ok: false, reason: result.reason }
        rows = result.entries
        return { ok: true, entries: rows }
      }
    },
    dashboard: () => ({ settled, tryAgain }),
    broker: () => ({ use: { plan: () => plan(options.granted ?? false, options.known ?? true), grant } }) as never,
    ask,
    turnedOff: () => options.turnedOff === true
  })
  return { commands, grant, ask, settled, tryAgain, state: () => rows.map((row) => `${row.id}:${row.state}`) }
}

const CALLER = {} as never
const DASH = { id: installedRow().id, key: 'dashboard' }

describe('choosing the dashboard', () => {
  it('asks at the highest risk with a second press, names the origin, and grants only the one group when the person agrees', async () => {
    const { commands, ask, grant, settled, state } = rig()
    expect(await commands.use(DASH, CALLER)).toEqual({ ok: true })
    const [, spec] = ask.mock.calls[0] as unknown as [unknown, ReturnType<typeof dashboardQuestion>]
    expect(spec).toMatchObject({ title: 'Let https://dash.eth see every integration you installed?', risk: 'severe', doublePress: [1], cancelId: 0, buttons: ['Not now', 'Use this dashboard'] })
    expect(grant).toHaveBeenCalledWith(SITE, expect.anything(), { decision: 'remembered', groups: [{ code: INTEGRATION_LIST_CODE, groups: ['read'] }] })
    expect(settled).toHaveBeenCalledTimes(1)
    expect(state()).toEqual(['builtin:newtab:idle', `${installedRow().id}:on`])
  })

  it('changes nothing when the person says not now, closes the panel or leaves', async () => {
    for (const answer of [0, 2, -1]) {
      const { commands, grant, state } = rig({ answer })
      expect(await commands.use(DASH, CALLER)).toEqual({ ok: false, reason: 'declined' })
      expect(grant).not.toHaveBeenCalled()
      expect(state()).toEqual(['builtin:newtab:on', `${installedRow().id}:idle`])
    }
  })

  it('refuses before asking in a private window and for a ref the registry does not hold, granting nothing', async () => {
    const privateRig = rig({ privateSession: true })
    expect(await privateRig.commands.use(DASH, CALLER)).toEqual({ ok: false, reason: 'private-session' })
    expect(privateRig.ask).not.toHaveBeenCalled()
    expect(privateRig.grant).not.toHaveBeenCalled()
    const stale = rig()
    expect(await stale.commands.use({ id: 'gone', key: 'dashboard' }, CALLER)).toEqual({ ok: false, reason: 'unknown-entry' })
    expect(stale.ask).not.toHaveBeenCalled()
    expect(stale.grant).not.toHaveBeenCalled()
  })

  it('does not ask again for a site that already holds the grant', async () => {
    const { commands, ask, grant, state } = rig({ granted: true })
    expect(await commands.use(DASH, CALLER)).toEqual({ ok: true })
    expect(ask).not.toHaveBeenCalled()
    expect(grant).not.toHaveBeenCalled()
    expect(state()[1]).toBe(`${installedRow().id}:on`)
  })

  it('chooses Orivon\'s own new tab with no question and no grant', async () => {
    const { commands, ask, grant, state } = rig()
    await commands.use(DASH, CALLER)
    expect(await commands.use({ id: 'builtin:newtab', key: 'dashboard' }, CALLER)).toEqual({ ok: true })
    expect(ask).toHaveBeenCalledTimes(1)
    expect(grant).toHaveBeenCalledTimes(1)
    expect(state()).toEqual(['builtin:newtab:on', `${installedRow().id}:idle`])
  })

  it('refuses a row that is not a dashboard, one Orivon turned off, and a build that does not describe the code', async () => {
    expect(await rig().commands.use({ id: 'nothing', key: 'dashboard' }, CALLER)).toEqual({ ok: false, reason: 'unknown-entry' })
    expect(await rig({ turnedOff: true }).commands.use(DASH, CALLER)).toEqual({ ok: false, reason: 'turned-off' })
    const unknown = rig({ known: false })
    expect(await unknown.commands.use(DASH, CALLER)).toEqual({ ok: false, reason: 'unavailable' })
    expect(unknown.state()[0]).toBe('builtin:newtab:on')
  })

  it('never takes a widget for a dashboard', async () => {
    const widget = widgetRow()
    const { commands, ask, grant } = rig({ extra: [widget] })
    expect(await commands.use({ id: widget.id, key: widget.key }, CALLER)).toEqual({ ok: false, reason: 'unknown-entry' })
    expect(ask).not.toHaveBeenCalled()
    expect(grant).not.toHaveBeenCalled()
  })

  it('asks the dashboard to try again', () => {
    const { commands, tryAgain } = rig()
    expect(commands.tryAgain()).toEqual({ ok: true })
    expect(tryAgain).toHaveBeenCalledTimes(1)
  })

  it('uses the registry\'s own replacement, which leaves the old dashboard installed and idle', () => {
    const result = replaceActive([builtinRow(), installedRow({ state: 'idle' })], { id: installedRow().id, key: 'dashboard' })
    expect(result.ok && result.replaced?.id).toBe('builtin:newtab')
  })
})

describe('giving the dashboard in use its list back after the site\'s own grants were taken', () => {
  const OTHER = 'https://other.eth'

  function brokerOf (granted: boolean, known = true) {
    const grant = vi.fn()
    const broker = { use: { plan: () => plan(granted, known), grant } } as never
    return { broker, grant }
  }

  it('grants the one group again, remembered, to the origin of the dashboard in use', () => {
    const { broker, grant } = brokerOf(false)
    expect(restoreListGrant(broker, [builtinRow({ state: 'idle' }), installedRow()], SITE, 'remembered')).toBe(true)
    expect(grant).toHaveBeenCalledWith(SITE, expect.anything(), { decision: 'remembered', groups: [{ code: INTEGRATION_LIST_CODE, groups: ['read'] }] })
  })

  it('grants it for this time in a private window, where nothing is written', () => {
    const { broker, grant } = brokerOf(false)
    expect(restoreListGrant(broker, [builtinRow({ state: 'idle' }), installedRow()], SITE, 'this-time')).toBe(true)
    expect(grant).toHaveBeenCalledWith(SITE, expect.anything(), { decision: 'this-time', groups: [{ code: INTEGRATION_LIST_CODE, groups: ['read'] }] })
  })

  it('grants nothing when the dashboard of that origin is not the one in use, or was removed: the list ends with the dashboard', () => {
    const { broker, grant } = brokerOf(false)
    expect(restoreListGrant(broker, [builtinRow(), installedRow({ state: 'idle' })], SITE, 'remembered')).toBe(false)
    expect(restoreListGrant(broker, [builtinRow()], SITE, 'remembered')).toBe(false)
    expect(restoreListGrant(broker, [builtinRow({ state: 'idle' }), installedRow()], OTHER, 'remembered')).toBe(false)
    expect(grant).not.toHaveBeenCalled()
  })

  it('grants nothing again when the origin still holds it, and nothing when the build does not describe the code', () => {
    const held = brokerOf(true)
    expect(restoreListGrant(held.broker, [builtinRow({ state: 'idle' }), installedRow()], SITE, 'remembered')).toBe(true)
    expect(held.grant).not.toHaveBeenCalled()
    const unknown = brokerOf(false, false)
    expect(restoreListGrant(unknown.broker, [builtinRow({ state: 'idle' }), installedRow()], SITE, 'remembered')).toBe(false)
    expect(unknown.grant).not.toHaveBeenCalled()
  })
})
