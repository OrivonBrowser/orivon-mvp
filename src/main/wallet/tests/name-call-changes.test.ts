// The names a declared call changes: the one its arguments spell comes first, so the few the browser keeps of a long chain (`MAX_NAMES` of `name-change-forget.ts`) always hold it.
import { hexToBytes } from '@noble/hashes/utils.js'
import { serializeTransaction } from 'viem'
import { describe, expect, it } from 'vitest'
import { ethPayload } from '../../../wallet/sign-payloads/eth.js'
import { describing, NAMESPACE, REGISTRY, resolverOf } from '../../integrations/tests/name-call-world.js'
import { installed, seeded } from '../../integrations/tests/support.js'
import { createNameCalls } from '../name-call-context.js'
import { nameChangeForgetter } from '../name-change-forget.js'
import { claimData, held, nodeWith, PRINCIPAL } from './name-call-sheet-support.js'

const SIGNER = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'
const payload = ethPayload('eth-transaction', hexToBytes(serializeTransaction({
  chainId: 1, type: 'eip1559', nonce: 7, gas: 100_000n, maxFeePerGas: 3_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n, to: REGISTRY as `0x${string}`, data: `0x${Buffer.from(claimData('alice')).toString('hex')}`
}).slice(2)))

const changesOf = (names: readonly string[]): readonly string[] | undefined => {
  const calls = createNameCalls({ entries: () => seeded(installed(resolverOf([describing(held)]), NAMESPACE)), revoked: () => false, answerer: () => PRINCIPAL, chain: nodeWith().chain })
  const start = calls.start({ payload, caller: PRINCIPAL, signer: SIGNER, names })
  return start?.kind === 'candidate' ? start.candidate.changes : undefined
}

describe('the names a declared call changes', () => {
  it('hold the name the arguments spell first, once, then the names the chain carried', () => {
    expect(changesOf([])).toEqual(['alice.demo'])
    expect(changesOf(['site.eth', 'alice.demo'])).toEqual(['alice.demo', 'site.eth'])
  })

  it('keep the spelled name when the chain carries as many names as the browser keeps', () => {
    const chain = Array.from({ length: 8 }, (_, at) => `chain${String(at)}.demo`)
    const changes = changesOf(chain) ?? []
    const forgotten: string[] = []
    nameChangeForgetter({ forget: (name) => { forgotten.push(name) } })(changes, undefined)
    expect(forgotten).toHaveLength(8)
    expect(forgotten).toContain('alice.demo')
    expect(forgotten[0]).toBe('alice.demo')
  })
})
