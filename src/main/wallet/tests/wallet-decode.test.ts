import { hexToBytes } from '@noble/hashes/utils.js'
import { encodeFunctionData, parseAbi, serializeTransaction } from 'viem'
import type { Hex, TransactionSerializable } from 'viem'
import { namehash } from 'viem/ens'
import { describe, expect, it } from 'vitest'
import { ethPayload } from '../../../wallet/sign-payloads/eth.js'
import { createWalletDecoder } from '../wallet-decode.js'

const RESOLVER = '0xF29100983E058B709F3D539b0c765937B804AC15'
const HASH: Hex = '0xe501017200'
const abi = parseAbi(['function setContenthash(bytes32 node, bytes hash)'])
const data = encodeFunctionData({ abi, functionName: 'setContenthash', args: [namehash('site.eth'), HASH] })
const tx = { type: 'eip1559', chainId: 1, nonce: 1, gas: 80_000n, maxFeePerGas: 20_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n, to: RESOLVER, data, value: 0n } as TransactionSerializable
const payload = ethPayload('eth-transaction', hexToBytes(serializeTransaction(tx).slice(2)))

const decode = createWalletDecoder((code) => code === 'ETH_0_1' ? { decoder: { kind: 'builtin', id: 'eth-0-1' } } : null)
const nameChange = { name: 'site.eth', resolver: RESOLVER, previous: new Uint8Array(0), previousProven: true, published: [] as string[] }

describe('the decoder made for one Ethereum request', () => {
  it('names the name when the request comes with what the wallet read, and only for that request', async () => {
    const named = await decode('ETH_0_1', payload, undefined, { nameChange })
    expect(named.ok && named.facts).toContain('Name: site.eth')
    const alone = await decode('ETH_0_1', payload)
    expect(alone.ok && alone.facts).not.toContain('site.eth')
  })
})
