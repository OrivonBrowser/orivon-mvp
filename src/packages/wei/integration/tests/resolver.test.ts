// The `.wei` resolver on replies recorded from the Wei Name Service on Ethereum (`mainnet-replies.json`): an IPFS name, an IPNS name and one nobody holds.
import { describe, expect, it } from 'vitest'
import { encodeFunctionResult, parseAbi, toHex } from 'viem'
import type { Hex } from 'viem'
import { CID } from 'multiformats/cid'
import { sha256 } from 'multiformats/hashes/sha2'
import { MULTICALL3, READ_TYPES, WEI_CONTRACT, recordsCall } from '../records.js'
import { createWeiNames } from '../resolver.js'
import { BLOCK, fakeNode } from './fake-use.js'
import recorded from './mainnet-replies.json' with { type: 'json' }

const names = createWeiNames({ refusal: (reason) => Object.assign(new Error(reason), { kind: 'refusal' }), unavailable: (words) => Object.assign(new Error(words), { kind: 'unavailable' }) })
const replies = Object.fromEntries(recorded.map((each) => [each.data, each.reply as Hex]))
const real = (name: string): (typeof recorded)[number] => recorded.find((each) => each.name === name)!
const IPNS_NAME = recorded[1]!.name

describe('the calldata of a lookup', () => {
  it('is the call that was recorded: one Multicall3 call of the contract', () => {
    for (const each of recorded) expect(recordsCall(each.name)).toEqual({ to: MULTICALL3, data: each.data })
    expect(recordsCall('z0r0z.wei').data.toLowerCase()).toContain(WEI_CONTRACT.slice(2))
  })
})

describe('a .wei name, as the contract answered it', () => {
  it('answers an IPFS contenthash as the default, proven at the block read', async () => {
    const node = fakeNode(replies)
    await expect(names.resolve(node.context, 'z0r0z.wei')).resolves.toEqual({
      ownerDefault: { type: 'ipfs', value: 'ipfs://bafkreifpyuqff3lyuomw5jbbep2fugomzzq4smvrlrms6k4t2v5geupu54' },
      records: [],
      provenance: { by: 'Wei Name Service', proven: true, block: BLOCK }
    })
    expect(node.proofs).toEqual([BLOCK])
    expect(node.asked.map((each) => [each.fn, each.proof])).toEqual([['getBlock', 'with'], ['call', 'with']])
  })

  it('answers an IPNS contenthash', async () => {
    const answer = await names.resolve(fakeNode(replies).context, IPNS_NAME)
    expect(answer.ownerDefault?.type).toBe('ipns')
    expect(answer.ownerDefault?.value).toMatch(/^ipns:\/\//)
  })

  it('answers no record for a name nobody holds', async () => {
    const nobody = real('nobody-holds-this-7f3a91.wei')
    await expect(names.resolve(fakeNode(replies).context, nobody.name)).resolves.toMatchObject({ ownerDefault: null, records: [] })
  })

  it('says it is not proven when the node does not prove', async () => {
    const node = fakeNode(replies, { proven: false })
    await expect(names.resolve(node.context, 'z0r0z.wei')).resolves.toMatchObject({ provenance: { proven: false } })
    expect(node.proofs).toEqual([])
  })
})

describe('the text records', () => {
  const abi = parseAbi(['function contenthash(bytes32 node) view returns (bytes)', 'function text(bytes32 node, string key) view returns (string)', 'function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[] returnData)'])

  it('are listed beside the default, each as an address', async () => {
    const cid = CID.createV1(0x70, await sha256.digest(new TextEncoder().encode('site')))
    const answers = [
      encodeFunctionResult({ abi, functionName: 'contenthash', result: toHex(new Uint8Array([0xe3, 0x01, ...cid.bytes])) }),
      ...READ_TYPES.map((type) => encodeFunctionResult({ abi, functionName: 'text', result: type === 'ipfs' ? `ipfs://${cid.toString()}` : '' }))
    ].map((returnData) => ({ success: true, returnData }))
    const reply = encodeFunctionResult({ abi, functionName: 'aggregate3', result: answers })
    const answer = await names.resolve(fakeNode({ [recordsCall('records.wei').data]: reply }).context, 'records.wei')
    expect(answer.records).toEqual([{ type: 'ipfs', value: `ipfs://${cid.toString()}` }])
    expect(answer.ownerDefault?.type).toBe('ipfs')
  })
})

describe('a read that cannot be made', () => {
  const kind = async (promise: Promise<unknown>): Promise<unknown> => await promise.then(() => 'answered', (error: { kind?: string }) => error.kind)

  it('is unavailable, never a name with no record', async () => {
    for (const options of [{ none: true }, { fail: 'getBlock' as const }, { fail: 'call' as const }, { revert: true }]) {
      expect(await kind(names.resolve(fakeNode(replies, options).context, 'z0r0z.wei')), JSON.stringify(options)).toBe('unavailable')
    }
    expect(await kind(names.resolve(fakeNode({ [recordsCall('z0r0z.wei').data]: '0x1234' }).context, 'z0r0z.wei'))).toBe('unavailable')
  })

  it('is refused before any read for what is no .wei name', async () => {
    for (const host of ['alice.eth', 'Alice.wei', 'xn--ls8h.wei', 'a..wei', '.wei', 42]) {
      const node = fakeNode(replies)
      expect(await kind(names.resolve(node.context, host)), String(host)).toBe('refusal')
      expect(node.asked).toEqual([])
    }
  })
})
