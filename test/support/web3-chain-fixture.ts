// A JSON-RPC endpoint that holds the two web3:// sites of `devnets/web3-sites.ts` as functions from calldata to an answer, for the specs
// that open web3:// addresses without a container: what `eth-rpc-fixture.ts` answers for every other call, and the code and calls of the
// contracts here. The contracts answer what the Solidity beside them does; `devnets/web3-sites.ts` puts that Solidity on a real node.

import { fromHex, toHex } from '../../src/packages/web3/client/bytes.js'
import type { Contract } from '../../src/packages/web3/client/tests/chain.test-helpers.js'
import { bytesAnswer, reasonRevert, resourceContract, withMode } from '../../src/packages/web3/client/tests/synthetic.test-helpers.js'
import { MANUAL_SITE, RESOURCE_SITE } from './devnets/web3-sites.js'
import { startEthRpcFixture } from './eth-rpc-fixture.js'
import type { Reply, RunningEthRpcFixture } from './eth-rpc-fixture.js'

const MANUAL_PAGES: Readonly<Record<string, string>> = {
  '/': '<!doctype html><title>manual</title><h1>manual mode</h1><p>Read from a contract that answers raw calldata.</p>',
  '/note.txt': 'a note from the contract',
  '/echo?a=1&b=two': 'you asked for /echo?a=1&b=two'
}

const PLAIN = { 'content-type': 'text/plain; charset=utf-8' }
const letters = (letter: string): string => letter.repeat(100)

const manual: Contract = withMode('manual', (data) => {
  const path = new TextDecoder().decode(data)
  const page = MANUAL_PAGES[path]
  return page === undefined ? reasonRevert('no such path') : bytesAnswer(page)
})

const resource: Contract = resourceContract((path, params) => {
  const [first, second] = path
  if (first === undefined) return { body: '<!doctype html><title>resource</title><h1>resource requests</h1><p>Read from a contract that answers request().</p>', headers: { 'content-type': 'text/html; charset=utf-8' } }
  if (first === 'echo') return { body: `params:${params.map(([key, value]) => ` ${key}=${value}`).join('')}`, headers: PLAIN }
  if (first === 'teapot') return { status: 418, body: 'short and stout', headers: PLAIN }
  if (first === 'chunked') {
    if ((second ?? '0') === '0') return { body: letters('a'), headers: { ...PLAIN, 'web3-next-chunk': '/chunked/1' } }
    if (second === '1') return { body: letters('b'), headers: { ...PLAIN, 'web3-next-chunk': '/chunked/2' } }
    return { body: letters('c'), headers: PLAIN }
  }
  return { status: 404, body: 'There is nothing at this path.', headers: PLAIN }
})

const CONTRACTS = new Map<string, Contract>([[MANUAL_SITE, manual], [RESOURCE_SITE, resource]])

function answer (contracts: ReadonlyMap<string, Contract>, tx: { to?: string, data?: string }): Reply {
  const contract = contracts.get((tx.to ?? '').toLowerCase())
  if (contract === undefined) return { result: '0x' }
  const reply = contract(fromHex(tx.data ?? '0x'), { block: 0, signal: undefined })
  if (reply instanceof Promise) throw new Error('a contract of this fixture answers at once')
  if (reply instanceof Uint8Array) return { result: `0x${toHex(reply)}` }
  if ('data' in reply) return { result: `0x${toHex(reply.data)}` }
  return { error: { code: 3, message: 'execution reverted', data: `0x${toHex(reply.revert)}` } }
}

/** The endpoint `ORIVON_TEST_ETH_RPC` names, holding the contracts given (lower-case address to contract) and nothing at any other address. */
export async function startChainOf (contracts: ReadonlyMap<string, Contract>): Promise<RunningEthRpcFixture> {
  return await startEthRpcFixture({
    handle: (call) => {
      if (call.method === 'eth_getCode') return { result: contracts.has(String(call.params[0]).toLowerCase()) ? '0x6080' : '0x' }
      if (call.method === 'eth_call') return answer(contracts, call.params[0] as { to?: string, data?: string })
      return undefined
    }
  })
}

/** The endpoint `ORIVON_TEST_ETH_RPC` names, holding the two sites at the addresses `devnets/web3-sites.ts` gives them, `more` (lower-case address to contract), and nothing at any other. */
export async function startWeb3Chain (more: ReadonlyMap<string, Contract> = new Map()): Promise<RunningEthRpcFixture> {
  return await startChainOf(new Map([...CONTRACTS, ...more]))
}
