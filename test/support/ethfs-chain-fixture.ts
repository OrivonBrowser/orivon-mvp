// A JSON-RPC endpoint with a small chain that holds EthFS files, for the specs that read or store them without a container: the code of a
// data contract, the FileStore's filenames, and the transactions that make both (the factory's chunk and the FileStore's `createFileFromPointers`)
// run the way `src/packages/ethfs/integration/library/tests/chain.test-helpers.ts` says the contracts do. Every other method is `eth-rpc-fixture.ts`'s table.
// What it cannot show is the FileStore's own bytecode; `test/support/devnets/ethfs.ts` puts that on a real node.

import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { bytesToHex, hexToBytes, keccak256, parseTransaction, recoverTransactionAddress } from 'viem'
import type { Hex } from 'viem'
import { FakeChain } from '../../src/packages/ethfs/integration/library/tests/chain.test-helpers.js'
import type { PlannedTransaction } from '../../src/packages/ethfs/integration/library/write.js'
import { BLOCK_HASH, ethRpcHandler, HEAD, freshFeeds } from './eth-rpc-fixture.js'
import type { RpcCall } from './eth-rpc-fixture.js'

/** The nonce the fixture's first account has before a send, as `eth-rpc-fixture.ts` answers it. */
export const FIRST_NONCE = 5

export interface SentTransaction {
  readonly raw: string
  readonly hash: string
  /** The address the signature recovers to. */
  readonly from: string
  readonly nonce: number
  readonly to: string
  readonly data: string
  readonly chainId: number
  readonly gas: bigint
  readonly maxFeePerGas: bigint
}

export interface RunningEthfsChain {
  /** The endpoint `ORIVON_TEST_ETH_RPC` names. */
  readonly url: string
  /** The chain's state: a spec seeds files with `addText`, or `codes` and `files` for the exact bytes of a real one. */
  readonly chain: FakeChain
  readonly calls: RpcCall[]
  /** Every transaction a send carried, in order. */
  readonly sent: SentTransaction[]
  /** Hashes of the transactions that were mined and reverted. */
  readonly reverted: Set<string>
  /** While set, a sent transaction is taken but not mined: its receipt stays null. */
  hold: boolean
  close: () => Promise<void>
}

const hex = (bytes: Uint8Array): string => bytesToHex(bytes)

export async function startEthfsChain (): Promise<RunningEthfsChain> {
  const chain = new FakeChain()
  const reader = chain.reader()
  const calls: RpcCall[] = []
  const sent: SentTransaction[] = []
  const reverted = new Set<string>()
  const mined = new Set<string>()
  const held: string[] = []
  const state = { hold: false }
  const feeds = freshFeeds()
  let origin = ''

  const mine = (hash: string): void => {
    if (!mined.has(hash)) mined.add(hash)
  }

  async function take (raw: Hex): Promise<{ result: string } | { error: { code: number, message: string } }> {
    const parsed = parseTransaction(raw)
    const hash = keccak256(raw)
    const from = await recoverTransactionAddress({ serializedTransaction: raw as `0x02${string}` })
    const next: SentTransaction = {
      raw,
      hash,
      from,
      nonce: parsed.nonce ?? 0,
      to: parsed.to ?? '',
      data: parsed.data ?? '0x',
      chainId: parsed.chainId ?? 0,
      gas: parsed.gas ?? 0n,
      maxFeePerGas: (parsed as { maxFeePerGas?: bigint }).maxFeePerGas ?? 0n
    }
    if (next.nonce !== FIRST_NONCE + sent.length) return { error: { code: -32000, message: `nonce too low: next nonce ${String(FIRST_NONCE + sent.length)}, tx nonce ${String(next.nonce)}` } }
    sent.push(next)
    if (state.hold) {
      held.push(hash)
      return { result: hash }
    }
    try {
      chain.execute({ to: next.to.toLowerCase(), data: hexToBytes(next.data as Hex) } as PlannedTransaction)
    } catch {
      reverted.add(hash)
    }
    mine(hash)
    return { result: hash }
  }

  async function answer (call: RpcCall): Promise<unknown> {
    const { method, params } = call
    switch (method) {
      case 'eth_getCode': {
        const code = await reader.getCode(String(params[0]))
        return { result: code.length === 0 ? '0x' : hex(code) }
      }
      case 'eth_getStorageAt': return { result: hex(await reader.getStorageAt(String(params[0]), String(params[1]))) }
      case 'eth_call': {
        const tx = params[0] as { to?: string, data?: string }
        const reply = await reader.call({ to: tx.to ?? '', data: hexToBytes((tx.data ?? '0x') as Hex) })
        return reply.data === null ? { error: { code: 3, message: 'execution reverted' } } : { result: hex(reply.data) }
      }
      case 'eth_getTransactionCount': return { result: `0x${(FIRST_NONCE + sent.length).toString(16)}` }
      case 'eth_sendRawTransaction': return await take(String(params[0]) as Hex)
      case 'eth_getTransactionReceipt': {
        const hash = String(params[0])
        if (!mined.has(hash)) return { result: null }
        return { result: { transactionHash: hash, blockHash: BLOCK_HASH, blockNumber: HEAD, status: reverted.has(hash) ? '0x0' : '0x1', gasUsed: '0x5208', effectiveGasPrice: '0x3b9aca00', contractAddress: null, logs: [] } }
      }
      default: return ethRpcHandler(call, `${origin}/gateway`, feeds)
    }
  }

  const server = createServer((request, response) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => {
      response.setHeader('content-type', 'application/json')
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { id: unknown, method: string, params?: unknown[] }
      const call = { method: body.method, params: body.params ?? [] }
      calls.push(call)
      answer(call).then((reply) => { response.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, ...(reply as object) })) }, (error: unknown) => {
        response.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, error: { code: -32603, message: String(error) } }))
      })
    })
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  origin = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`

  return {
    url: origin,
    chain,
    calls,
    sent,
    reverted,
    get hold () { return state.hold },
    set hold (value: boolean) {
      state.hold = value
      if (value) return
      for (const hash of held.splice(0)) {
        const tx = sent.find((each) => each.hash === hash)
        if (tx === undefined) continue
        try {
          chain.execute({ to: tx.to.toLowerCase(), data: hexToBytes(tx.data as Hex) } as PlannedTransaction)
        } catch {
          reverted.add(hash)
        }
        mine(hash)
      }
    },
    close: async () => await new Promise<void>((resolve) => { server.close(() => { resolve() }); server.closeAllConnections() })
  }
}
