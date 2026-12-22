import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { DIRECT_TRANSFER_ID } from '../../../payments/facilitators/direct-transfer.js'
import { describeBuiltins } from '../../integrations/builtins/index.js'

// test:changed reads src/main/payments/executors/

const ETH_READ = 'ETH_NET_0_1_READONLY'
const ETH_SEND = 'ETH_NET_0_1'
const ETH_WALLET = 'ETH_0_1'
const BTC_READ = 'BTC_NET_0_1_READONLY'
const BTC_SEND = 'BTC_NET_0_1'
const BTC_WALLET = 'BTC_0_1'

const payments = (): ReadonlyMap<string, readonly string[]> => new Map(describeBuiltins({ modules: [] })
  .filter((row) => row.type === 'payment')
  .map((row) => [row.id, (row.uses ?? []).map((use) => use.code)]))

describe('what the built-in payment rows say they use', () => {
  it('names, for each facilitator, the node and wallet codes its executors ask through the router', () => {
    expect(payments()).toEqual(new Map([
      [DIRECT_TRANSFER_ID, [ETH_READ, ETH_SEND, ETH_WALLET, BTC_READ, BTC_SEND, BTC_WALLET]]
    ]))
  })

  it('leaves none of the codes the router ports ask out of every row', () => {
    const declared = new Set([...payments().values()].flat())
    const asked = new Set(['router-ports.ts']
      .flatMap((file) => readFileSync(new URL(`../executors/${file}`, import.meta.url), 'utf8').match(/'[A-Z0-9]+(?:_[A-Z0-9]+)*_0_1(?:_READONLY)?'/g) ?? [])
      .map((literal) => literal.slice(1, -1)))
    expect([...asked].filter((code) => !declared.has(code))).toEqual([])
    expect(asked.size).toBeGreaterThanOrEqual(6)
  })

  it('makes the Ether and the Bitcoin uses of the direct transfer two families, one of which it needs whole', () => {
    const families = (id: string): Array<string | undefined> => (describeBuiltins({ modules: [] }).find((row) => row.id === id)?.uses ?? []).map((use) => use.family)
    expect(families(DIRECT_TRANSFER_ID)).toEqual(['ethereum', 'ethereum', 'ethereum', 'bitcoin', 'bitcoin', 'bitcoin'])
  })

  it('declares no use a row is able to do without, so the Health view and the line agree that the code is needed', () => {
    const optional = describeBuiltins({ modules: [] }).filter((row) => row.type === 'payment').flatMap((row) => row.uses ?? []).filter((use) => use.optional === true)
    expect(optional).toEqual([])
  })
})
