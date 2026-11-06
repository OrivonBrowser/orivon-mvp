import { describe, expect, it } from 'vitest'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import { builtIn, installed, nodeDeclaration, profile } from './support.js'

const row = (name: string) => builtIn(name, 'network-node', 'LLM_0_1', { provides: ['LLM_0_1'] })
const open = (userData: string, privateSession = false): IntegrationsService => createIntegrationsService({ userData, privateSession, log: () => {} })
const names = (service: IntegrationsService): string[] => service.entries().map((entry) => entry.id)

describe('retiring built-in rows', () => {
  it('removes the named rows and keeps the others in the order the person gave them', () => {
    const service = open(profile())
    service.seedBuiltIns([row('model-a'), row('model-b'), row('model-c')])
    service.retireBuiltIns(['builtin:model-b'])
    expect(names(service)).toEqual(['builtin:model-a', 'builtin:model-c'])
    const orders = service.entries().map((entry) => entry.order)
    expect(orders[0]).toBeLessThan(orders[1] ?? -1)
  })

  it('tells whoever listens to the rows', () => {
    const service = open(profile())
    service.seedBuiltIns([row('model-a')])
    let heard = 0
    service.onChange(() => { heard += 1 })
    service.retireBuiltIns(['builtin:model-a'])
    service.retireBuiltIns(['builtin:model-a'])
    expect(heard, 'a row that is not there is no change').toBe(1)
  })

  it('forgets the row on disk, and the choices the person kept for it', () => {
    const userData = profile()
    const first = open(userData)
    first.seedBuiltIns([row('model-a'), row('model-b')])
    first.change((entries) => ({ ok: true, entries: entries.map((entry) => entry.id === 'builtin:model-a' ? { ...entry, state: 'off' as const } : entry) }))
    first.retireBuiltIns(['builtin:model-a'])
    const second = open(userData)
    second.seedBuiltIns([row('model-a'), row('model-b')])
    expect(second.entries().find((entry) => entry.id === 'builtin:model-a')?.state, 'a row that comes back starts as a new one').toBe('on')
  })

  it('never takes an installed row, whatever id it is named by', () => {
    const service = open(profile())
    service.seedBuiltIns([row('model-a')])
    expect(service.install(installed(nodeDeclaration('scripted', ['LLM_0_1']), 'LLM_0_1')).ok).toBe(true)
    const before = names(service)
    service.retireBuiltIns(before)
    expect(names(service), 'only the built-in went').toEqual(before.filter((id) => !id.startsWith('builtin:')))
    expect(names(service)).toHaveLength(1)
  })

  it('removes the rows in a private session, in memory', () => {
    const service = open(profile(), true)
    service.seedBuiltIns([row('model-a')])
    service.retireBuiltIns(['builtin:model-a'])
    expect(names(service)).toEqual([])
  })
})
