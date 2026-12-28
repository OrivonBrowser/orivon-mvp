import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ConfirmedCall } from '../../../../standards/registry.js'
import type { SubsystemContext } from '../../../registry.js'
import type { AskConfirmEachCall } from '../../router-types.js'
import type { StandardsService } from '../../standards-service.js'
import { confirmCallsReading, setConfirmCallsReader } from '../../../diagnostics/confirm-each-call-hook.js'
import { ALLOW } from '../confirm-sheet.js'
import { installConfirmEachCall } from '../install-confirm-each-call.js'
import type { ForgetNotices } from '../install-confirm-each-call.js'

const { askInTab } = vi.hoisted(() => ({ askInTab: vi.fn() }))
vi.mock('../../../publish-scan/ask-in-tab.js', () => ({ askInTab }))

beforeEach(() => {
  askInTab.mockReset()
  askInTab.mockResolvedValue({ clicked: true, response: ALLOW, checkboxChecked: false })
})

// What the book of yes answers does when it is told that cached data was cleared.

const CONFIRMED: ConfirmedCall = { moduleCode: 'FIXTURE_PUBLISH_0_1', title: 'Fixture publishing', group: 'publish', words: 'Publish files from this computer', learns: 'which folders the site announces', privacy: 'that this computer serves these files', risk: 6, address: 'bafy-folder-one' }

/** A call of a site to the group above, as the router puts it to the gate. */
const callOfSite = (): Parameters<AskConfirmEachCall>[0] => ({ confirmed: CONFIRMED, fn: 'announce', caller: 'https://alpha.eth', sender: 7, signal: new AbortController().signal })

function rig () {
  const cleared = new Set<() => void>()
  const forgets: ForgetNotices = { onCleared: (listener) => { cleared.add(listener); return () => { cleared.delete(listener) } } }
  const gates: AskConfirmEachCall[] = []
  const standards = { confirmEachCallFrom: (gate: () => AskConfirmEachCall) => { gates.push(gate()) } } as unknown as StandardsService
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

  it('seats the counts of how its calls ended where the report reads them: an Allow, then the yes it kept', async () => {
    const { standards, gates } = rig()
    setConfirmCallsReader(() => [])
    installConfirmEachCall({} as SubsystemContext, standards, {})
    const gate = gates[0] as AskConfirmEachCall
    await gate(callOfSite())
    await gate(callOfSite())
    expect(confirmCallsReading()).toEqual([{ code: 'FIXTURE_PUBLISH_0_1', group: 'publish', allowed: 1, remembered: 1, 'by-mode': 0, declined: 0 }])
  })

  it('forgets every yes the gate was given: the same call is asked about again once the notice has been told', async () => {
    const { forgets, gates, standards, tell } = rig()
    installConfirmEachCall({} as SubsystemContext, standards, { forgets })
    const gate = gates[0] as AskConfirmEachCall
    await expect(gate(callOfSite())).resolves.toBe('go')
    expect(askInTab).toHaveBeenCalledTimes(1)
    await expect(gate(callOfSite()), 'a yes is remembered for the run').resolves.toBe('go')
    expect(askInTab).toHaveBeenCalledTimes(1)
    tell()
    await expect(gate(callOfSite())).resolves.toBe('go')
    expect(askInTab, 'the call asks again once cached data was cleared').toHaveBeenCalledTimes(2)
  })
})
