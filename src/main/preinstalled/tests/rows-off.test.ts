import { describe, expect, it } from 'vitest'
import { setState } from '../../../integrations/registry-edit.js'
import { BROWSER_SCOPE } from '../../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import type { ListedSite } from '../listed.js'
import { switchOffNamed, testRowsOff } from '../rows-off.js'

const ORIGIN = 'https://helios.orivon.eth'
const site = (folder: string, address: string): ListedSite => ({ site: { address, folder, ids: ['x'], bundleHash: '', publisher: { kind: 'owner', owner: '0x0c8b0442753e888b6261bc94a02cefed4c56b90c' } }, read: undefined })
const packets = [site('helios', 'helios.orivon.eth'), site('nodes', 'nodes.orivon.eth')]
const row = (origin: string, key: string): IntegrationEntry => ({ id: `${origin}#x-${key}`, type: 'network-node', key, origin, builtIn: false, name: 'x', scope: BROWSER_SCOPE, state: 'on', order: 0, installedAt: 0 })

function service (rows: IntegrationEntry[]) {
  const switched: string[] = []
  return {
    switched,
    entries: () => rows,
    change: (edit: (entries: readonly IntegrationEntry[]) => ReturnType<typeof setState>) => {
      const made = edit(rows)
      if (made.ok) switched.push(...made.entries.filter((entry) => entry.state === 'off').map((entry) => entry.id))
      return made as never
    }
  }
}

describe('packet rows a test build adds off', () => {
  it('names nothing in a build without the developer grant', () => {
    expect([...testRowsOff({ ORIVON_TEST_ROWS_OFF: 'orivon.helios' })]).toEqual([])
  })

  it('switches every row of a named packet this start added, and no other', () => {
    const rows = [row(ORIGIN, 'ETH_NET_0_1'), row(ORIGIN, 'SEPOLIA_NET_0_1'), row('https://nodes.orivon.eth', 'BTC_NET_0_1')]
    const s = service(rows)
    const switched = switchOffNamed([{ origin: ORIGIN, outcome: 'installed' }, { origin: 'https://nodes.orivon.eth', outcome: 'installed' }], packets, s as never, new Set(['orivon.helios']))
    expect(switched).toEqual([ORIGIN])
    expect(s.switched).toEqual([`${ORIGIN}#x-ETH_NET_0_1`, `${ORIGIN}#x-SEPOLIA_NET_0_1`])
  })

  it('leaves a packet the profile already held, so a row the person turned on stays on', () => {
    const s = service([row(ORIGIN, 'ETH_NET_0_1')])
    expect(switchOffNamed([{ origin: ORIGIN, outcome: 'present' }], packets, s as never, new Set(['orivon.helios']))).toEqual([])
    expect(s.switched).toEqual([])
  })

  it('does nothing when no package is named', () => {
    const s = service([row(ORIGIN, 'ETH_NET_0_1')])
    expect(switchOffNamed([{ origin: ORIGIN, outcome: 'installed' }], packets, s as never, new Set())).toEqual([])
  })
})
