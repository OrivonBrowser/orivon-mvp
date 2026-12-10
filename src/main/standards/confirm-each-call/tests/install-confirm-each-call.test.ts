import { describe, expect, it, vi } from 'vitest'
import type { SubsystemContext } from '../../../registry.js'
import type { StandardsService } from '../../standards-service.js'
import { installConfirmEachCall } from '../install-confirm-each-call.js'
import type { ForgetNotices } from '../install-confirm-each-call.js'

vi.mock('../../../publish-scan/ask-in-tab.js', () => ({ askInTab: async () => ({ clicked: true, response: 'Allow', checkboxChecked: false }) }))

// What the book of yes answers does when it is told that cached data was cleared.

function rig () {
  const cleared = new Set<() => void>()
  const forgets: ForgetNotices = { onCleared: (listener) => { cleared.add(listener); return () => { cleared.delete(listener) } } }
  const gates: unknown[] = []
  const standards = { confirmEachCallFrom: (gate: () => unknown) => { gates.push(gate()) } } as unknown as StandardsService
  return { forgets, cleared, gates, standards, tell: (): void => { for (const listener of [...cleared]) listener() } }
}

describe('what the confirm gate does when told that cached data was cleared', () => {
  it('listens for it, and lists the gate it installs', () => {
    const { forgets, cleared, gates, standards } = rig()
    installConfirmEachCall({} as SubsystemContext, standards, { forgets })
    expect(gates).toHaveLength(1)
    expect(cleared.size).toBe(1)
  })

  it('subscribes to nothing when it was told nothing to listen to', () => {
    const { cleared, standards } = rig()
    installConfirmEachCall({} as SubsystemContext, standards, {})
    expect(cleared.size).toBe(0)
  })
})
