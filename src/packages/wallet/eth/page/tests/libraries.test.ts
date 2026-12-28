// The libraries a site reads a chain with, run over the whole mapping: what a node answered for one mainnet block (a legacy, a fee-market, a blob and a set-code
// transaction and their receipts) is read by the network module as it reads a node's, turned into `window.ethereum`'s answers by the door, and parsed by ethers 6, ethers 5 and viem.
import { ethers } from 'ethers'
import { ethers as ethers5 } from 'ethers5'
import { createPublicClient, custom } from 'viem'
import { mainnet } from 'viem/chains'
import { describe, expect, it } from 'vitest'

import { NET_FUNCTIONS } from '../../../../helios/integration/eth-answers.js'
import { CONNECTED, ORIGIN, handlerOf, worldOf } from './support.js'
import recorded from './recorded/mainnet-block.json'

const { block, receipts } = recorded
const [legacy, feeMarket, blob, setCode] = block.transactions
if (legacy === undefined || feeMarket === undefined || blob === undefined || setCode === undefined) throw new Error('the recording holds four transactions')

/** The recorded node: what it answers each method the module asks it. A block asked for without its transactions in full lists their hashes. */
function node (method: string, params: readonly unknown[]): unknown {
  switch (method) {
    case 'eth_blockNumber': return block.number
    case 'eth_getBlockByNumber':
    case 'eth_getBlockByHash': return params[1] === true ? block : { ...block, transactions: block.transactions.map((tx) => tx.hash) }
    case 'eth_getTransactionByHash': return block.transactions.find((tx) => tx.hash === params[0]) ?? null
    case 'eth_getTransactionReceipt': return receipts.find((receipt) => receipt.transactionHash === params[0]) ?? null
    default: throw new Error(`the recording answers no ${method}`)
  }
}

/** `window.ethereum` of a connected site, over that node. */
function provider (): { request: (args: { method: string, params?: unknown }) => Promise<unknown> } {
  const world = worldOf({
    held: CONNECTED,
    call: (_code, fn, args) => {
      const read = NET_FUNCTIONS[fn]
      if (read === undefined) throw new Error(`the module has no ${fn}`)
      const { method, params } = read.request(args)
      return read.answer(node(method, params))
    }
  })
  const { handle } = handlerOf()
  return {
    async request ({ method, params }) {
      const reply = await handle(ORIGIN, { method, ...(params === undefined ? {} : { params }) }, world.tools)
      if (reply.ok) return reply.result
      throw Object.assign(new Error(reply.message), { code: reply.code })
    }
  }
}

const number = Number(block.number)

describe('ethers 6', () => {
  it('reads the block, with its transactions by hash and in full', async () => {
    const chain = new ethers.BrowserProvider(provider(), 1)
    const read = await chain.getBlock(number)
    expect(read?.transactions).toEqual(block.transactions.map((tx) => tx.hash))
    expect(read?.difficulty).toBe(BigInt(block.difficulty))
    const whole = await chain.getBlock(number, true)
    expect(whole?.prefetchedTransactions.map((tx) => tx.type)).toEqual([0, 2, 3, 4])
    expect((await chain.getBlock(block.hash))?.number).toBe(number)
  })

  it('reads each kind of transaction and its receipt', async () => {
    const chain = new ethers.BrowserProvider(provider(), 1)
    for (const [index, tx] of block.transactions.entries()) {
      const read = await chain.getTransaction(tx.hash)
      expect(read?.hash, String(index)).toBe(tx.hash)
      expect(read?.signature.r).toBe(ethers.toBeHex(BigInt(tx.r), 32))
      const receipt = await chain.getTransactionReceipt(tx.hash)
      expect(receipt?.gasUsed).toBe(BigInt(receipts[index]?.gasUsed ?? 0))
    }
    expect((await chain.getTransaction(blob.hash))?.blobVersionedHashes).toEqual((blob as { blobVersionedHashes?: string[] }).blobVersionedHashes)
    expect((await chain.getTransaction(setCode.hash))?.authorizationList?.length).toBeGreaterThan(0)
  })
})

describe('ethers 5', () => {
  it('reads the block, the transactions and their receipts', async () => {
    const chain = new ethers5.providers.Web3Provider(provider(), 1)
    expect((await chain.getBlock(number)).transactions).toEqual(block.transactions.map((tx) => tx.hash))
    expect((await chain.getBlockWithTransactions(number)).transactions.map((tx) => tx.hash)).toEqual(block.transactions.map((tx) => tx.hash))
    for (const tx of [legacy, feeMarket, blob, setCode]) {
      expect((await chain.getTransaction(tx.hash)).hash).toBe(tx.hash)
      expect((await chain.getTransactionReceipt(tx.hash)).transactionHash).toBe(tx.hash)
    }
  })
})

describe('viem', () => {
  it('reads the block in full, the transactions and their receipts', async () => {
    const client = createPublicClient({ chain: mainnet, transport: custom(provider()) })
    const whole = await client.getBlock({ blockNumber: BigInt(number), includeTransactions: true })
    expect(whole.transactions.map((tx) => tx.type)).toEqual(['legacy', 'eip1559', 'eip4844', 'eip7702'])
    expect((await client.getBlock({ blockHash: block.hash as `0x${string}` })).hash).toBe(block.hash)
    for (const [index, tx] of block.transactions.entries()) {
      expect((await client.getTransaction({ hash: tx.hash as `0x${string}` })).hash).toBe(tx.hash)
      expect((await client.getTransactionReceipt({ hash: tx.hash as `0x${string}` })).status).toBe(receipts[index]?.status === '0x1' ? 'success' : 'reverted')
    }
  })
})
