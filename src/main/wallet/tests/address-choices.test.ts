// The rule behind T9 (no two sites share an address): one counter per code, shared by every account and every list, never lowered.
// This runs allocations, list switches, a change of the default list, a list taken away and put back, and a forget, then checks that
// no two groups hold one index of a code, that a site with an address of its own shares no index with any other site or with the
// main group, and that the sites on the main group share its one index (that is what the main group is). A change of account is
// the account views' to test; no choice here names a second account.
import { describe, expect, it } from 'vitest'
import { setState, makeDefault } from '../../../integrations/registry-edit.js'
import { choiceFor, MAIN_GROUP_ID } from '../../../wallet/address-groups.js'
import type { TriageState } from '../../../wallet/address-groups.js'
import { createConnections } from '../connections.js'
import { applyChoices } from '../site-choice.js'
import { createWalletConnect } from '../wallet-connect.js'
import { walletFixture } from './wallet-fixture.js'

const SITES = ['https://a.example', 'https://b.example', 'https://c.example', 'https://d.example', 'https://e.example']
const ETH = 'ETH_0_1'
const METAMASK = 'builtin:eth-metamask'
const LEDGER_LIVE = 'builtin:eth-ledger-live'
const LEGACY = 'builtin:eth-legacy'

/** No two groups hold one index of a code, and every counter is above every index a group holds. */
function expectIndexesUnique (state: TriageState): void {
  const seen = new Set<string>()
  for (const group of state.groups) {
    for (const [code, index] of Object.entries(group.indexes)) {
      const key = `${code}:${String(index)}`
      expect(seen.has(key), `${key} is held by two groups`).toBe(false)
      seen.add(key)
      expect(state.next[code] ?? 0, `the counter of ${code} is above ${String(index)}`).toBeGreaterThan(index)
    }
  }
}

describe('addresses given to sites stay apart through every change of group, list and account', () => {
  it('holds one index per group and a distinct address per origin, whatever the person does in between', async () => {
    const fixture = await walletFixture()
    const { service, triage, integrations } = fixture
    const connections = createConnections({ triage, log: () => {} })
    const connect = createWalletConnect({ service, triage, connections })
    const rows = [{ code: ETH, group: 'addresses' }]
    const connectSite = async (origin: string, separate: boolean): Promise<void> => {
      const offer = await connect.offer(origin, origin, rows, { unlock: false, autoConnectOn: true })
      await offer?.settle('asked', { codes: [ETH], separate })
    }
    const addressesOf = async (): Promise<Map<string, string>> => {
      const given = new Map<string, string>()
      for (const origin of SITES) {
        const found = await service.siteAddress(origin, ETH)
        if (found.ok) given.set(origin, `${found.address.listId}|${found.address.path}`)
      }
      return given
    }
    const paths = (given: Map<string, string>): string[] => [...given.values()].map((value) => value.split('|')[1] ?? '')

    // Allocations: two sites with an address of their own, three on the main one.
    await connectSite(SITES[0] ?? '', true)
    await connectSite(SITES[1] ?? '', true)
    for (const origin of SITES.slice(2)) await connectSite(origin, false)
    expectIndexesUnique(triage.state())
    const mainIndex = triage.state().groups.find((group) => group.id === MAIN_GROUP_ID)?.indexes[ETH]

    // A list switch for one separate site and one main site moves only those two.
    const before = await addressesOf()
    expect(await applyChoices({ service, triage }, SITES[0] ?? '', new Map([[ETH, { listId: LEGACY }]]), 'a')).toBe('ok')
    expect(await applyChoices({ service, triage }, SITES[2] ?? '', new Map([[ETH, { listId: LEGACY }]]), 'c')).toBe('ok')
    const moved = await addressesOf()
    expect([...moved].filter(([origin, value]) => before.get(origin) !== value).map(([origin]) => origin)).toEqual([SITES[0], SITES[2]])
    expectIndexesUnique(triage.state())

    // The default list changes: the sites that followed it move, the ones that chose a list do not, and no two sites meet.
    expect(integrations.change((entries) => makeDefault(entries, { id: LEDGER_LIVE, key: ETH })).ok).toBe(true)
    // A list is taken away and put back: no index is handed out twice by it.
    expect(integrations.change((entries) => setState(entries, { id: METAMASK, key: ETH }, 'off')).ok).toBe(true)
    expect(integrations.change((entries) => setState(entries, { id: METAMASK, key: ETH }, 'on')).ok).toBe(true)
    await connectSite('https://f.example', true)
    expectIndexesUnique(triage.state())

    // A site is forgotten, and asks for an address of its own again.
    const spent = triage.state().next[ETH] ?? 0
    connections.forget(SITES[1] ?? '')
    expect(triage.state().next[ETH]).toBe(spent)
    await connectSite(SITES[1] ?? '', true)
    expect(triage.state().next[ETH]).toBeGreaterThan(spent)
    expectIndexesUnique(triage.state())

    // Every origin that holds an address of its own has an index no other origin and not the main group holds, on any list.
    const own = SITES.filter((origin) => choiceFor(triage.state(), origin, ETH)?.groupId !== undefined && choiceFor(triage.state(), origin, ETH)?.groupId !== MAIN_GROUP_ID)
    const ownIndexes = own.map((origin) => {
      const group = triage.state().groups.find((candidate) => candidate.id === choiceFor(triage.state(), origin, ETH)?.groupId)
      return group?.indexes[ETH]
    })
    expect(new Set(ownIndexes).size).toBe(own.length)
    expect(ownIndexes).not.toContain(mainIndex)
    const final = await addressesOf()
    const mainSites = SITES.filter((origin) => !own.includes(origin))
    expect(own.length).toBeGreaterThanOrEqual(2)
    // Sites on the main group share its index (that is the main group), and no site with an address of its own shares an index with them.
    const indexOfSite = async (origin: string): Promise<number | undefined> => {
      const found = await service.siteAddress(origin, ETH)
      return found.ok ? found.address.index : undefined
    }
    const mainIndexes = new Set(await Promise.all(mainSites.map(indexOfSite)))
    expect(mainIndexes.size).toBe(1)
    for (const origin of own) expect(mainIndexes.has(await indexOfSite(origin))).toBe(false)
    expect(paths(final).length).toBe(SITES.length)
  })
})

describe('an address of its own is kept for the site while it is on the main one', () => {
  it('returns to the same address, and spends no index, when the site asks for one of its own again', async () => {
    const { service, triage } = await walletFixture()
    const site = SITES[0] ?? ''
    expect(await applyChoices({ service, triage }, site, new Map([[ETH, { mode: 'separate' }]]), 'a')).toBe('ok')
    const own = await service.siteAddress(site, ETH)
    const spent = triage.state().next[ETH]
    expect(await applyChoices({ service, triage }, site, new Map([[ETH, { mode: 'main' }]]), 'a')).toBe('ok')
    expect(choiceFor(triage.state(), site, ETH)).toMatchObject({ groupId: MAIN_GROUP_ID })
    expect(await applyChoices({ service, triage }, site, new Map([[ETH, { mode: 'separate' }]]), 'a')).toBe('ok')
    const again = await service.siteAddress(site, ETH)
    expect(own.ok && again.ok && again.address.index === own.address.index).toBe(true)
    expect(triage.state().next[ETH]).toBe(spent)
    expect(triage.state().groups.filter((group) => group.id !== MAIN_GROUP_ID)).toHaveLength(1)
  })

  it('forgets the group with the site\'s choice, so a forgotten site is given another', async () => {
    const { service, triage } = await walletFixture()
    const connections = createConnections({ triage, log: () => {} })
    const site = SITES[0] ?? ''
    await applyChoices({ service, triage }, site, new Map([[ETH, { mode: 'separate' }]]), 'a')
    await applyChoices({ service, triage }, site, new Map([[ETH, { mode: 'main' }]]), 'a')
    connections.forget(site)
    expect(choiceFor(triage.state(), site, ETH)).toBeUndefined()
    await applyChoices({ service, triage }, site, new Map([[ETH, { mode: 'separate' }]]), 'a')
    expect(triage.state().groups.filter((group) => group.id !== MAIN_GROUP_ID)).toHaveLength(2)
  })
})
