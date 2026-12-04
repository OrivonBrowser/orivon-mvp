import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SubsystemContext } from '../../registry.js'
import { GATEWAY_TABLE } from '../../name-gateways/gateway-table.js'

const noteProblem = vi.fn()
vi.mock('../../diagnostics/problem-hook.js', () => ({ noteProblem: (...args: unknown[]) => { noteProblem(...args) } }))

const { gatewaysSubsystem } = await import('../gateways-subsystem.js')

afterEach(() => { GATEWAY_TABLE.set([]); noteProblem.mockReset(); vi.restoreAllMocks() })

const registry = (rows: readonly unknown[]): SubsystemContext['integrations'] => ({
  entries: () => rows,
  revocationOf: () => undefined,
  onChange: () => () => {},
  grants: { get: () => undefined, onChange: () => () => {} }
}) as never

describe('the subsystem that feeds the table of gateways in force', () => {
  it('gives the table its list from the registry before any window opens', () => {
    const row = { id: 'builtin:ens', type: 'name-resolution', key: '.eth', builtIn: true, state: 'on', order: 0, gateways: [{ host: 'names.example', namespace: '.eth' }] }
    gatewaysSubsystem.afterReady?.({ integrations: registry([row]) } as SubsystemContext)
    expect(GATEWAY_TABLE.list()).toEqual([{ host: 'names.example', namespace: '.eth' }])
    expect(GATEWAY_TABLE.firstFor('.eth')).toEqual({ host: 'names.example', namespace: '.eth' })
    expect(noteProblem).not.toHaveBeenCalled()
  })

  it('leaves the table empty and says so when the registry did not start', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    gatewaysSubsystem.afterReady?.({ integrations: undefined } as SubsystemContext)
    expect(GATEWAY_TABLE.list()).toEqual([])
    expect(noteProblem).toHaveBeenCalledWith(expect.objectContaining({ area: 'names', code: 'gateways-unread' }))
  })
})
