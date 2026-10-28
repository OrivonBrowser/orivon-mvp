import { describe, expect, it } from 'vitest'
import { replaceActive, setPrivateWindows, setState } from '../../../integrations/registry-edit.js'
import type { RegistryEdit, RegistryReplacement } from '../../../integrations/registry-edit.js'
import type { EntryState, IntegrationEntry } from '../../../integrations/registry-model.js'
import { privateView } from '../registry-assembly.js'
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
