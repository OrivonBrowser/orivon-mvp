import { describe, expect, it, vi } from 'vitest'
import type { SubsystemContext } from '../../registry.js'
import { seedPrivateGrants } from '../dashboard-subsystem.js'
import { INTEGRATION_LIST_CODE } from '../dashboard-commands.js'
import { installedRow } from './dashboard-fixtures.js'
import { widgetRow } from './widget-fixtures.js'

function brokerRig () {
  const grant = vi.fn()
  const plan = vi.fn((_origin: string, codes: readonly string[]) => ({ codes: codes.map((code) => ({ code, known: true })) }))
  return { grant, plan, ctx: { broker: { use: { plan, grant } } } as unknown as SubsystemContext }
}

describe('the list grant a private window gives its dashboards', () => {
  it('is given to an allowed dashboard and never to a widget row, which asks for nothing', () => {
    const { ctx, grant } = brokerRig()
    seedPrivateGrants(ctx, [installedRow({ privateWindows: true }), widgetRow(undefined, { privateWindows: true })])
    expect(grant).toHaveBeenCalledTimes(1)
    expect(grant.mock.calls[0]?.[2]).toMatchObject({ groups: [{ code: INTEGRATION_LIST_CODE, groups: ['read'] }] })
  })
})
