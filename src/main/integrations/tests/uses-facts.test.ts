import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { optionsFor, optionsOfUse, usesFactsOf } from '../uses-facts.js'
import type { UseFact, UsesBrowser } from '../uses-facts.js'
import { ORIGIN, builtIn, grantFor, installed, seeded } from './support.js'

const READ = 'ETH_NET_0_1_READONLY'
const BTC_READ = 'BTC_NET_0_1_READONLY'
const WALLET: Integration = { type: 'crypto', id: 'wallet', name: 'Wallet', codes: ['XMR_0_1'], uses: [{ code: READ, why: 'reads balances' }, { code: BTC_READ, optional: true, why: 'reads bitcoin balances' }] }
const NODE: Integration = { type: 'network-node', id: 'mine', name: 'My node', codes: [READ] }
const helios = builtIn('helios', 'network-node', READ, { provides: [READ], name: 'Helios' })
const spare = builtIn('spare', 'network-node', READ, { provides: [READ], name: 'Spare' })
const walletId = `${ORIGIN}#wallet`
const nodeId = `${ORIGIN}#mine`

const factsOf = (all: readonly IntegrationEntry[], id: string, grant?: Parameters<typeof usesFactsOf>[2], browser?: UsesBrowser): UseFact[] => {
  const entry = all.find((row) => row.id === id)
  if (entry === undefined) throw new Error('no such row')
  return usesFactsOf(entry, all, grant, browser)
}

describe('who answers what an integration uses', () => {
  const all = (): readonly IntegrationEntry[] => seeded(helios, spare, installed(WALLET, 'XMR_0_1'))

  it('reads the browser-wide order for an integration with no row named, and keeps the code as declared', () => {
    const [read, bitcoin] = factsOf(all(), walletId, grantFor(WALLET, ORIGIN, { uses: [{ code: READ, groups: ['read'] }] }))
    expect(read).toMatchObject({ code: READ, optional: false, via: { kind: 'browser' }, answered: true, byBrowser: false, answering: { id: 'builtin:helios', name: 'Helios' } })
    expect(read?.options.map((option) => option.id)).toEqual(['builtin:helios', 'builtin:spare'])
    expect(read?.chosen).toBeUndefined()
    expect(read?.notAnswering).toBeUndefined()
    expect(bitcoin).toMatchObject({ code: BTC_READ, optional: true, via: { kind: 'browser' }, answered: false, options: [] })
  })

  it('reads a built-in, which has no record of grants, through the browser-wide order', () => {
    const rows = seeded(builtIn('shop', 'crypto', 'XMR_0_1', { uses: [{ code: READ }] }), helios, spare)
    expect(factsOf(rows, 'builtin:shop')).toEqual([expect.objectContaining({ code: READ, via: { kind: 'browser' }, answered: true, answering: { id: 'builtin:helios', name: 'Helios' } })])
  })

  it('names the integration the person chose for this one alone while it is on and an option', () => {
    const named = grantFor(WALLET, ORIGIN, { providerOverrides: { [READ]: 'builtin:spare' } })
    const [read] = factsOf(all(), walletId, named)
    expect(read).toMatchObject({ via: { kind: 'integration', id: 'builtin:spare', name: 'Spare' }, answered: true, chosen: { id: 'builtin:spare', name: 'Spare' }, answering: { id: 'builtin:spare', name: 'Spare' } })
    expect(read?.notAnswering).toBeUndefined()
  })

  it('finds the row named under the module of the code, as the router does', () => {
    const named = grantFor(WALLET, ORIGIN, { providerOverrides: { ETH_NET_0_1: 'builtin:spare' } })
    expect(factsOf(all(), walletId, named)[0]).toMatchObject({ via: { kind: 'integration', id: 'builtin:spare' } })
  })

  it('reads the browser-wide order when the named row is off, and says which row is not answering', () => {
    const named = grantFor(WALLET, ORIGIN, { providerOverrides: { [READ]: 'builtin:spare' } })
    const off = all().map((row) => row.id === 'builtin:spare' ? { ...row, state: 'off' as const } : row)
    const [read] = factsOf(off, walletId, named)
    expect(read).toMatchObject({ via: { kind: 'browser' }, answered: true, answering: { id: 'builtin:helios' }, notAnswering: { id: 'builtin:spare', name: 'Spare' } })
    expect(read?.chosen).toBeUndefined()
  })

  it('reads the browser-wide order when the named host keeps failing or Orivon turned it off', () => {
    const rows = seeded(helios, installed(NODE, READ), installed(WALLET, 'XMR_0_1'))
    const principal = rows.find((row) => row.id === nodeId)?.principal
    const named = grantFor(WALLET, ORIGIN, { providerOverrides: { [READ]: nodeId } })
    expect(factsOf(rows, walletId, named)[0]).toMatchObject({ via: { kind: 'integration', id: nodeId, name: 'My node' } })
    expect(factsOf(rows, walletId, named, { skipped: (who) => who === principal })[0]).toMatchObject({ via: { kind: 'browser' }, answering: { id: 'builtin:helios' }, notAnswering: { id: nodeId } })
    expect(factsOf(rows, walletId, named, { revocationOf: (row) => row.id === nodeId ? 'It sent addresses away.' : undefined })[0]).toMatchObject({ via: { kind: 'browser' }, notAnswering: { id: nodeId } })
  })

  it('names no row that is gone, and reads the browser-wide order', () => {
    const named = grantFor(WALLET, ORIGIN, { providerOverrides: { [READ]: 'builtin:removed' } })
    const [read] = factsOf(all(), walletId, named)
    expect(read).toMatchObject({ via: { kind: 'browser' }, answered: true })
    expect(read?.notAnswering).toBeUndefined()
  })

  it('says a use nobody answers is unanswered, whether it is optional or not', () => {
    const only = seeded(installed(WALLET, 'XMR_0_1'))
    const [read, bitcoin] = factsOf(only, walletId, grantFor(WALLET))
    expect(read).toMatchObject({ code: READ, optional: false, answered: false, options: [], via: { kind: 'browser' } })
    expect(read?.answering).toBeUndefined()
    expect(bitcoin).toMatchObject({ optional: true, answered: false })
  })

  it('counts the browser as the answer when it answers every group the integration was granted', () => {
    const grant = grantFor(WALLET, ORIGIN, { uses: [{ code: READ, groups: ['read'] }], providerOverrides: { [READ]: 'builtin:spare' } })
    const core = factsOf(all(), walletId, grant, { isCoreAnswered: (_code, group) => group === 'read' })[0]
    expect(core).toMatchObject({ byBrowser: true, answered: true, options: [], via: { kind: 'browser' } })
    expect(core?.notAnswering).toBeUndefined()
    const partly = factsOf(all(), walletId, grantFor(WALLET, ORIGIN, { uses: [{ code: READ, groups: ['read', 'send'] }] }), { isCoreAnswered: (_code, group) => group === 'read' })[0]
    expect(partly).toMatchObject({ byBrowser: false, answered: true })
  })

  it('agrees with the options the page of the integration offers', () => {
    const grant = grantFor(WALLET)
    expect(optionsOfUse(all(), walletId, READ, grant, undefined)).toEqual(optionsFor(all(), READ, walletId))
    expect(factsOf(all(), walletId, grant)[0]?.options).toEqual(optionsOfUse(all(), walletId, READ, grant, undefined))
  })

  it('counts a row that is on as an answer only while it can answer, so a node its setting switched off answers nothing', () => {
    const rows = seeded(helios, builtIn('shop', 'crypto', 'XMR_0_1', { uses: [{ code: READ }] }))
    const settingOff: UsesBrowser = { serves: (row) => row.id !== 'builtin:helios' }
    const [read] = factsOf(rows, 'builtin:shop', undefined, settingOff)
    expect(read).toMatchObject({ code: READ, answered: false, options: [], via: { kind: 'browser' } })
    expect(read?.answering).toBeUndefined()
    expect(factsOf(rows, 'builtin:shop', undefined, { serves: () => true })[0]).toMatchObject({ answered: true, answering: { id: 'builtin:helios' } })
    expect(factsOf(rows, 'builtin:shop')[0]).toMatchObject({ answered: true, answering: { id: 'builtin:helios' } })
  })

  it('names the row that can answer when the first in the order cannot, and says a chosen row that cannot answer is not answering', () => {
    const rows = seeded(helios, spare, installed(WALLET, 'XMR_0_1'))
    const settingOff: UsesBrowser = { serves: (row) => row.id !== 'builtin:helios' }
    expect(factsOf(rows, walletId, grantFor(WALLET), settingOff)[0]).toMatchObject({ answered: true, answering: { id: 'builtin:spare' }, options: [{ id: 'builtin:spare', name: 'Spare' }] })
    const named = grantFor(WALLET, ORIGIN, { providerOverrides: { [READ]: 'builtin:helios' } })
    const [read] = factsOf(rows, walletId, named, settingOff)
    expect(read).toMatchObject({ via: { kind: 'browser' }, answered: true, answering: { id: 'builtin:spare' }, notAnswering: { id: 'builtin:helios', name: 'Helios' } })
    expect(read?.chosen).toBeUndefined()
  })

  it('refuses to choose a row that cannot answer, as it refuses one the router passes over', () => {
    const rows = seeded(helios, spare, installed(WALLET, 'XMR_0_1'))
    const settingOff: UsesBrowser = { serves: (row) => row.id !== 'builtin:helios' }
    expect(optionsOfUse(rows, walletId, READ, grantFor(WALLET), settingOff).map((option) => option.id)).toEqual(['builtin:spare'])
  })

  it('spares an unanswered use of a family while another family of the row is answered whole, and no other', () => {
    const ethereum = [{ code: READ, family: 'ethereum' }, { code: 'ETH_0_1', family: 'ethereum' }]
    const bitcoin = [{ code: BTC_READ, family: 'bitcoin' }, { code: 'BTC_0_1', family: 'bitcoin' }]
    const pay = builtIn('pay', 'payment', 'payment', { uses: [...ethereum, ...bitcoin] })
    const ether = builtIn('ether', 'network-node', READ, { provides: [READ, 'ETH_0_1'], name: 'Ether' })
    const coin = builtIn('coin', 'network-node', BTC_READ, { provides: [BTC_READ, 'BTC_0_1'], name: 'Coin' })
    const spared = (rows: readonly IntegrationEntry[]): Array<[string, boolean, boolean]> => factsOf(rows, 'builtin:pay').map((fact) => [fact.code, fact.answered, fact.spared])
    expect(spared(seeded(pay, ether, coin))).toEqual([[READ, true, false], ['ETH_0_1', true, false], [BTC_READ, true, false], ['BTC_0_1', true, false]])
    expect(spared(seeded(pay, ether))).toEqual([[READ, true, false], ['ETH_0_1', true, false], [BTC_READ, false, true], ['BTC_0_1', false, true]])
    expect(spared(seeded(pay, coin))).toEqual([[READ, false, true], ['ETH_0_1', false, true], [BTC_READ, true, false], ['BTC_0_1', true, false]])
    expect(spared(seeded(pay))).toEqual([[READ, false, false], ['ETH_0_1', false, false], [BTC_READ, false, false], ['BTC_0_1', false, false]])
  })

  it('has nothing to say about an integration that uses nothing', () => {
    expect(factsOf(all(), 'builtin:helios')).toEqual([])
  })
})
