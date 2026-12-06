import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import type { NewInstalled } from '../../../integrations/registry-edit.js'
import type { PlanItem } from '../install-plan.js'
import { replaceable } from '../replace-offer.js'

const ORIGIN = 'https://site.example'

const protocol: Integration = { type: 'protocol', id: 'web3', name: 'web3://', hosting: 'page', entry: 'index.html', schemes: ['web3'] }

const entry = (key: string, row?: NewInstalled['row']): NewInstalled => ({ builtIn: false, origin: ORIGIN, declaration: protocol, declarationHash: 'h', key, installedAt: 1, ...(row === undefined ? {} : { row }) })

const itemOf = (declaration: Integration, entries: readonly NewInstalled[]): PlanItem => ({ id: `${ORIGIN}#${declaration.id}`, declaration, entries }) as unknown as PlanItem

describe('the rows an install asks about taking the place of the one in use', () => {
  it('asks once about a scheme, though the protocol also brings a row of the load order under the same key', () => {
    const rows = replaceable(itemOf(protocol, [entry('web3'), entry('web3', { record: 'web3' })]))
    expect(rows).toEqual([{ id: `${ORIGIN}#web3`, key: 'web3' }])
  })

  it('asks about each scheme of a protocol', () => {
    const two: Integration = { ...protocol, schemes: ['web3', 'eth'] }
    expect(replaceable(itemOf(two, [entry('web3'), entry('eth')]))).toEqual([{ id: `${ORIGIN}#web3`, key: 'web3' }, { id: `${ORIGIN}#web3`, key: 'eth' }])
  })

  it('asks about each coin of a Crypto', () => {
    const crypto: Integration = { type: 'crypto', id: 'coins', name: 'Coins', hosting: 'page', entry: 'index.html', codes: ['BTC_0_1', 'ETH_0_1'] } as unknown as Integration
    expect(replaceable(itemOf(crypto, []))).toEqual([{ id: `${ORIGIN}#coins`, key: 'BTC_0_1' }, { id: `${ORIGIN}#coins`, key: 'ETH_0_1' }])
  })

  it('asks about nothing for a type that has no row in use to replace', () => {
    const node: Integration = { type: 'network-node', id: 'node', name: 'Node', entry: 'index.html', codes: ['ETH_NET_0_1_READONLY'] } as unknown as Integration
    expect(replaceable(itemOf(node, [entry('ETH_NET_0_1_READONLY')]))).toEqual([])
  })
})
