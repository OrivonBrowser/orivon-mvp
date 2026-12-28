// The EthFS contracts on an anvil: the FileStore and the Safe Singleton Factory with the bytecode they have on Ethereum mainnet, put at the
// addresses every EthFS chain has them (`ethfs-bytecode.json` says from which block it was read). A spec that stores a file calls
// `installEthfs` after `startAnvil({ chainId: 1 })`, so the transactions it signs run the real contracts, which the fixture chain of
// `test/support/ethfs-chain-fixture.ts` only models.

import { readFileSync } from 'node:fs'
import { decodeFunctionResult, encodeFunctionData, parseAbi } from 'viem'

interface Contract {
  readonly address: string
  readonly bytes: number
  readonly code: string
}

interface Bytecode {
  readonly rpc: string
  readonly block: number
  readonly fileStore: Contract
  readonly factory: Contract
}

const BYTECODE = JSON.parse(readFileSync(new URL('./ethfs-bytecode.json', import.meta.url), 'utf8')) as Bytecode

export const ETHFS_FILE_STORE = BYTECODE.fileStore.address
export const ETHFS_FACTORY = BYTECODE.factory.address

async function rpc (url: string, method: string, params: unknown[]): Promise<unknown> {
  const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(10_000) })
  const body = await response.json() as { result?: unknown, error?: { message: string } }
  if (body.error !== undefined) throw new Error(`${method}: ${body.error.message}`)
  return body.result
}

/** Puts the FileStore and the factory on the node at `url`, and checks the node reports the same bytes back and the store's `deployer()` is the factory. */
export async function installEthfs (url: string): Promise<void> {
  for (const contract of [BYTECODE.fileStore, BYTECODE.factory]) {
    await rpc(url, 'anvil_setCode', [contract.address, contract.code])
    const held = await rpc(url, 'eth_getCode', [contract.address, 'latest'])
    if (held !== contract.code) throw new Error(`the node does not hold the bytecode installed at ${contract.address}`)
  }
  const deployer = await rpc(url, 'eth_call', [{ to: BYTECODE.fileStore.address, data: '0xd5f39488' }, 'latest'])
  if (typeof deployer !== 'string' || !deployer.toLowerCase().endsWith(BYTECODE.factory.address.slice(2))) throw new Error(`the FileStore's deployer() is ${String(deployer)}, not the factory`)
}

/** Gives `address` exactly `wei`. */
export async function fund (url: string, address: string, wei: bigint): Promise<void> {
  await rpc(url, 'anvil_setBalance', [address, `0x${wei.toString(16)}`])
}

const READ_FILE = parseAbi(['function readFile(string filename) view returns (string contents)'])

/** What the FileStore's own `readFile(filename)` answers on the node at `url`: the contract's word for what it holds, with nothing of Orivon's reading in between. */
export async function storedText (url: string, filename: string): Promise<string> {
  const answer = await rpc(url, 'eth_call', [{ to: BYTECODE.fileStore.address, data: encodeFunctionData({ abi: READ_FILE, functionName: 'readFile', args: [filename] }) }, 'latest'])
  return decodeFunctionResult({ abi: READ_FILE, functionName: 'readFile', data: answer as `0x${string}` })
}
