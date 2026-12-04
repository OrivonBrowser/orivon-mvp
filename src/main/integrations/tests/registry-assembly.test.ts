import { describe, expect, it } from 'vitest'
import { moveInList, replaceActive, setPrivateWindows, setState } from '../../../integrations/registry-edit.js'
import type { RegistryEdit, RegistryReplacement } from '../../../integrations/registry-edit.js'
import { entriesOfType } from '../../../integrations/registry-model.js'
import type { EntryState, IntegrationEntry } from '../../../integrations/registry-model.js'
import { loadingGapsSource, loadingSource } from '../builtins/loading.js'
import { choiceOf } from '../entry-codec.js'
import type { BuiltInChoice } from '../entry-codec.js'
import { choiceKey, choicesToKeep, privateView, withBuiltIns } from '../registry-assembly.js'
import { builtIn, cryptoDeclaration, installed, nodeDeclaration, seeded } from './support.js'

const BTC = { type: 'crypto', key: 'BTC_0_1' } as const
const wallet = cryptoDeclaration('wallet', ['BTC_0_1'])
const WALLET_REF = { id: 'https://site.example#wallet', key: 'BTC_0_1' }

const apply = (entries: readonly IntegrationEntry[], edit: (rows: readonly IntegrationEntry[]) => RegistryEdit | RegistryReplacement): readonly IntegrationEntry[] => {
  const result = edit(entries)
  if (!result.ok) throw new Error(`refused: ${result.reason}`)
  return result.entries
}
const states = (entries: readonly IntegrationEntry[]): string[] => entries.map((entry) => `${entry.id}:${entry.state}`)

/** The group as a person with an installed wallet active leaves it: the built-in sits idle beside it. */
const installedActive = (): readonly IntegrationEntry[] =>
  apply(seeded(builtIn('btc', 'crypto', 'BTC_0_1'), installed(wallet, 'BTC_0_1')), (rows) => replaceActive(rows, WALLET_REF))

/** The group as a person who switched the active row off leaves it: nothing active, the built-in idle. */
const nothingActive = (state: EntryState = 'idle'): readonly IntegrationEntry[] =>
  apply(installedActive(), (rows) => setState(rows, WALLET_REF, state))

describe('the private view of an exclusive group', () => {
  it('hands the group to its idle built-in when the installed row that was active is left out', () => {
    expect(states(privateView(installedActive(), [BTC]))).toEqual(['builtin:btc:on'])
  })

  it('leaves the group with nothing active when the person left nothing active', () => {
    expect(states(privateView(nothingActive(), []))).toEqual(['builtin:btc:idle'])
    expect(states(privateView(nothingActive('off'), []))).toEqual(['builtin:btc:idle'])
  })

  it('hands back no group the list does not name, whatever else is in the file', () => {
    expect(states(privateView(installedActive(), []))).toEqual(['builtin:btc:idle'])
    expect(states(privateView(installedActive(), [{ type: 'crypto', key: 'XMR_0_1' }]))).toEqual(['builtin:btc:idle'])
  })

  it('keeps an allowed row that is active, and does not also wake the built-in', () => {
    const allowed = apply(installedActive(), (rows) => setPrivateWindows(rows, 'https://site.example#wallet', true))
    expect(states(privateView(allowed, [BTC]))).toEqual(['builtin:btc:idle', 'https://site.example#wallet:on'])
  })

  it('hands back only to a built-in that runs in private windows', () => {
    const held = apply(installedActive(), (rows) => setPrivateWindows(rows, 'builtin:btc', false))
    expect(privateView(held, [BTC])).toEqual([])
  })

  it('hands the group to its idle built-in when the active built-in is kept out of private windows by its own switch', () => {
    const rows = apply(seeded(builtIn('btc', 'crypto', 'BTC_0_1'), builtIn('spare', 'crypto', 'BTC_0_1')), (each) => setPrivateWindows(each, 'builtin:btc', false))
    expect(states(rows)).toEqual(['builtin:btc:on', 'builtin:spare:idle'])
    expect(states(privateView(rows, []))).toEqual(['builtin:spare:on'])
  })

  it('leaves a group with nothing active when the built-in kept out of private windows was idle', () => {
    const rows = apply(seeded(builtIn('btc', 'crypto', 'BTC_0_1'), builtIn('spare', 'crypto', 'BTC_0_1')), (each) => setPrivateWindows(each, 'builtin:spare', false))
    expect(states(privateView(rows, []))).toEqual(['builtin:btc:on'])
    const idle = apply(rows, (each) => setState(each, { id: 'builtin:btc', key: 'BTC_0_1' }, 'idle'))
    expect(states(privateView(idle, []))).toEqual(['builtin:btc:idle'])
  })

  it('wakes the first idle built-in and no other', () => {
    const rows = apply(seeded(builtIn('btc', 'crypto', 'BTC_0_1'), builtIn('spare', 'crypto', 'BTC_0_1'), installed(wallet, 'BTC_0_1')), (each) => replaceActive(each, WALLET_REF))
    expect(states(privateView(rows, [BTC]))).toEqual(['builtin:btc:on', 'builtin:spare:idle'])
  })

  it('names no group of a type that has no single active row', () => {
    const nodes = seeded(builtIn('node', 'network-node', 'IPFS_0_1'), installed(nodeDeclaration('mynode', ['IPFS_0_1']), 'IPFS_0_1'))
    const view = privateView(nodes, [{ type: 'network-node', key: 'IPFS_0_1' }])
    expect(states(view)).toEqual(['builtin:node:on'])
    expect(view).toEqual(nodes.filter((entry) => entry.builtIn))
  })

  it('serves a built-in that is the active row as it is', () => {
    const rows = seeded(builtIn('btc', 'crypto', 'BTC_0_1'), installed(wallet, 'BTC_0_1'))
    expect(states(privateView(rows, [BTC]))).toEqual(['builtin:btc:on'])
  })
})

const described = [...loadingSource(), ...loadingGapsSource()]
const idsOf = (rows: readonly IntegrationEntry[]): string[] => entriesOfType(rows, 'data-gathering').map((row) => row.id.replace('builtin:load-', '').replace('builtin:no-source-', 'gap:'))
const keptBy = (rows: readonly IntegrationEntry[]): Map<string, BuiltInChoice> => new Map(rows.filter((row) => row.builtIn).map((row) => [choiceKey(row), choiceOf(row)]))

describe('the places of the record types no built-in source gathers, in the load order', () => {
  it('stand before the rows a server is trusted for on a profile with no order yet, Arweave before Torrent', () => {
    expect(idsOf(withBuiltIns([], described, new Map(), () => {}))).toEqual(['owner', 'ipfs-node', 'swarm-node', 'ethfs', 'ipfs-gateways', 'web3', 'gap:arw', 'gap:magnet', 'https', 'http'])
  })

  it('are added after the rows of a profile that kept an order without them, which nothing else moves', () => {
    const before = withBuiltIns([], loadingSource(), new Map(), () => {})
    const moved = moveInList(before, { id: 'builtin:load-https', key: 'https' }, 0)
    if (!moved.ok) throw new Error(`refused: ${moved.reason}`)
    const kept = idsOf(moved.entries)
    expect(kept).toEqual(['https', 'owner', 'ipfs-node', 'swarm-node', 'ethfs', 'ipfs-gateways', 'web3', 'http'])
    expect(idsOf(withBuiltIns([], described, keptBy(moved.entries), () => {}))).toEqual([...kept, 'gap:arw', 'gap:magnet'])
  })

  it('keep the place a profile stored for them', () => {
    const first = withBuiltIns([], described, new Map(), () => {})
    const moved = moveInList(first, { id: 'builtin:no-source-arw', key: 'arw' }, 0)
    if (!moved.ok) throw new Error(`refused: ${moved.reason}`)
    expect(idsOf(withBuiltIns([], described, keptBy(moved.entries), () => {}))).toEqual(['gap:arw', 'owner', 'ipfs-node', 'swarm-node', 'ethfs', 'ipfs-gateways', 'web3', 'gap:magnet', 'https', 'http'])
  })
})

describe('the Web3 row on a profile stored before it existed', () => {
  const withoutWeb3 = loadingSource().filter((row) => row.id !== 'builtin:load-web3')

  it('gains the row right after the public gateways, with the other rows where they were', () => {
    const stored = withBuiltIns([], withoutWeb3, new Map(), () => {})
    expect(idsOf(stored)).not.toContain('web3')
    expect(idsOf(withBuiltIns([], described, keptBy(stored), () => {}))).toEqual(['owner', 'ipfs-node', 'swarm-node', 'ethfs', 'ipfs-gateways', 'web3', 'https', 'http', 'gap:arw', 'gap:magnet'])
  })

  it('gains it on, and moves none of the rows the person ordered', () => {
    const moved = moveInList(withBuiltIns([], withoutWeb3, new Map(), () => {}), { id: 'builtin:load-https', key: 'https' }, 0)
    if (!moved.ok) throw new Error(`refused: ${moved.reason}`)
    const gained = withBuiltIns([], described, keptBy(moved.entries), () => {})
    expect(idsOf(gained).filter((id) => id !== 'web3')).toEqual([...idsOf(moved.entries), 'gap:arw', 'gap:magnet'])
    expect(gained.find((row) => row.id === 'builtin:load-web3')?.state).toBe('on')
  })

  it('puts it right after the public gateways wherever that stands', () => {
    const base = withBuiltIns([], withoutWeb3, new Map(), () => {})
    for (const [id, key, to] of [['builtin:load-https', 'https', 0], ['builtin:load-ipfs-gateways', 'ipfs', 6]] as const) {
      const moved = moveInList(base, { id, key }, to)
      if (!moved.ok) throw new Error(`refused: ${moved.reason}`)
      const ids = idsOf(withBuiltIns([], described, keptBy(moved.entries), () => {}))
      expect(ids[ids.indexOf('ipfs-gateways') + 1]).toBe('web3')
    }
  })
})

describe('the EthFS row on a profile stored before it existed', () => {
  const withoutEthfs = loadingSource().filter((row) => row.id !== 'builtin:load-ethfs')

  it('gains the row between the Swarm node and the public gateways, with the other rows where they were', () => {
    const stored = withBuiltIns([], withoutEthfs, new Map(), () => {})
    expect(idsOf(stored)).not.toContain('ethfs')
    expect(idsOf(withBuiltIns([], described, keptBy(stored), () => {}))).toEqual(['owner', 'ipfs-node', 'swarm-node', 'ethfs', 'ipfs-gateways', 'web3', 'https', 'http', 'gap:arw', 'gap:magnet'])
  })

  it('gains it on, and moves none of the rows the person ordered', () => {
    const moved = moveInList(withBuiltIns([], withoutEthfs, new Map(), () => {}), { id: 'builtin:load-https', key: 'https' }, 0)
    if (!moved.ok) throw new Error(`refused: ${moved.reason}`)
    const gained = withBuiltIns([], described, keptBy(moved.entries), () => {})
    expect(idsOf(gained).filter((id) => id !== 'ethfs')).toEqual([...idsOf(moved.entries), 'gap:arw', 'gap:magnet'])
    expect(gained.find((row) => row.id === 'builtin:load-ethfs')?.state).toBe('on')
  })

  it('puts it right after the Swarm node wherever that stands', () => {
    const base = withBuiltIns([], withoutEthfs, new Map(), () => {})
    for (const [id, key, to] of [['builtin:load-https', 'https', 0], ['builtin:load-owner', 'contenthash', 5]] as const) {
      const moved = moveInList(base, { id, key }, to)
      if (!moved.ok) throw new Error(`refused: ${moved.reason}`)
      const ids = idsOf(withBuiltIns([], described, keptBy(moved.entries), () => {}))
      expect(ids[ids.indexOf('swarm-node') + 1]).toBe('ethfs')
    }
  })
})

describe('a choice kept for a built-in this build no longer describes', () => {
  const retired: BuiltInChoice = { id: 'builtin:retired-node', key: 'BTC_0_1', order: 0, state: 'off', privateWindows: false }
  const remembered = new Map([[choiceKey(retired), retired]])

  it('is carried forward as it was written, and decides nothing about the installed rows of its type and key', () => {
    const rows = withBuiltIns(seeded(installed(wallet, 'BTC_0_1')), [], remembered, () => {})
    expect(rows.map((row) => row.id)).toEqual([WALLET_REF.id])
    expect(rows[0]).toMatchObject({ state: 'on' })
    expect(rows[0]?.privateWindows).toBeUndefined()
    expect(choicesToKeep(rows, remembered)).toEqual([retired])
  })
})
