// What the browser answers a site that holds nothing is written beside each door (`quiet`), and is what the door's own program answers such a site: a page reads the same whichever of the
// two answered, before and after it connects, and in a window where the Crypto is kept out.
import { describe, expect, it } from 'vitest'
import { quietAnswer } from '../../../main/wallet/page-door-quiet.js'
import { strangerTools } from '../../../main/wallet/tests/page-door-support.js'
import type { PageDoor } from '../../../contracts/index.js'
import { createBtcPage } from '../btc/page/index.js'
import { createEthPage } from '../eth/page/ethereum.js'
import { BITCOIN_DOOR, ETHEREUM_DOOR, NOSTR_DOOR, WEBLN_DOOR } from '../integration/doors.js'
import { createNostrPage } from '../nostr/page/nostr.js'
import { ETH_ROWS, createDoorDriver } from './page-driver.js'
import type { Page } from './page-driver.js'

const CHAIN = 11_155_111
const ADDRESS = '0x00000000000000000000000000000000000000c1'
const HASH = `0x${'ab'.repeat(32)}`
const SEND = { to: ADDRESS, value: '0x1' }

/** A well formed call of each request that takes parameters: a malformed one of a site that holds nothing is refused by the same words, whatever is wrong with it. */
const PARAMS: Readonly<Record<string, unknown>> = {
  wallet_revokePermissions: [{ eth_accounts: {} }],
  personal_sign: ['0x68656c6c6f', ADDRESS],
  eth_signTypedData_v4: [ADDRESS, '{}'],
  eth_signTypedData: [ADDRESS, { types: { EIP712Domain: [], A: [{ name: 'b', type: 'uint256' }] }, primaryType: 'A', domain: {}, message: { b: 1 } }],
  eth_signTypedData_v3: [ADDRESS, { types: { EIP712Domain: [], A: [{ name: 'b', type: 'uint256' }] }, primaryType: 'A', domain: {}, message: { b: 1 } }],
  eth_sendTransaction: [SEND],
  wallet_getCapabilities: [ADDRESS],
  wallet_sendCalls: [{ version: '2.0.0', chainId: '0xaa36a7', atomicRequired: false, calls: [SEND] }],
  wallet_getCallsStatus: ['0x01'],
  wallet_showCallsStatus: ['0x01'],
  eth_getBalance: [ADDRESS],
  eth_getTransactionCount: [ADDRESS],
  eth_getCode: [ADDRESS],
  eth_call: [SEND],
  eth_estimateGas: [SEND],
  eth_getTransactionReceipt: [HASH],
  eth_getTransactionByHash: [HASH],
  eth_getLogs: [{}],
  eth_getBlockByNumber: ['latest'],
  eth_feeHistory: ['0x1', 'latest'],
  eth_getBlockByHash: [HASH],
  eth_getStorageAt: [ADDRESS, '0x0'],
  eth_getProof: [ADDRESS, []],
  eth_getBlockTransactionCountByNumber: ['latest'],
  eth_getBlockTransactionCountByHash: [HASH],
  eth_getUncleCountByBlockNumber: ['latest'],
  eth_getUncleCountByBlockHash: [HASH],
  eth_getTransactionByBlockNumberAndIndex: ['latest', '0x0'],
  eth_getTransactionByBlockHashAndIndex: [HASH, '0x0'],
  web3_sha3: ['0x68'],
  personal_ecRecover: ['0x68', `0x${'11'.repeat(65)}`],
  eth_sendRawTransaction: ['0x02'],
  eth_newFilter: [{}],
  eth_createAccessList: [SEND],
  eth_getFilterChanges: ['0x1'],
  eth_getFilterLogs: ['0x1'],
  eth_uninstallFilter: ['0x1'],
  signMessage: { address: 'bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh', message: 'hi' },
  signPsbt: { psbt: 'cHNidP8=' },
  sendTransfer: { recipients: [{ address: 'bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh', amount: 1 }] }
}

const DOORS: ReadonlyArray<readonly [PageDoor, Page, string]> = [
  [ETHEREUM_DOOR, createEthPage({ chain: async () => CHAIN }), 'ETH_0_1'],
  [BITCOIN_DOOR, createBtcPage(), 'BTC_0_1'],
  [WEBLN_DOOR, createBtcPage(), 'BTC_0_1'],
  [NOSTR_DOOR, createNostrPage(), 'NOSTR_0_1']
]

/** The request as the page's library makes it: `request` itself stands for a call that names none. */
function callOf (door: PageDoor, name: string, params: unknown): { method: string, args: unknown[] } {
  if (!door.methods.includes('request')) return { method: name, args: params === undefined ? [] : [params] }
  if (door === ETHEREUM_DOOR) return { method: 'request', args: [name === 'request' ? 7 : params === undefined ? { method: name } : { method: name, params }] }
  return { method: 'request', args: name === 'request' ? [] : params === undefined ? [name] : [name, params] }
}

/** What the program of the door answers a site that holds nothing, with what the page then counts as told. */
async function programs (page: Page, coin: string, door: PageDoor, name: string, params: unknown): Promise<unknown> {
  const { method, args } = callOf(door, name, params)
  const event = JSON.stringify({ kind: 'request', method, args, origin: 'https://dapp.example', holds: [] })
  const step = await page({ depth: 1, deadlineAt: Infinity, signal: new AbortController().signal, use: async () => null } as never, coin, door.name, event, null)
  if (step.do === 'fail') return { reply: { ok: false, ...JSON.parse(step.error as string) as object } }
  // Nothing is held, so nothing is taken back.
  if (step.do === 'revoke') return { reply: { ok: true, result: null } }
  expect(step.do, name).toBe('answer')
  return { reply: { ok: true, result: step.value === undefined ? undefined : JSON.parse(step.value) as unknown }, ...(step.state === undefined ? {} : { told: JSON.parse(step.state) as unknown }) }
}

describe.each(DOORS)('$name', (door, page, coin) => {
  /** Whether the site is disconnected as well is held over the browser's own host (`./doors-in-the-browser.test.ts`). */
  const quietly = async (name: string, params: unknown): Promise<unknown> => {
    const { disconnects: _disconnects, ...answer } = await quietAnswer(door, name, callOf(door, name, params), async () => CHAIN)
    return answer
  }

  it.each(Object.keys(door.quiet?.answers ?? {}).filter((name) => name !== 'wallet_switchEthereumChain' && name !== 'wallet_addEthereumChain'))('answers %s to a site that holds nothing as its Crypto does', async (name) => {
    expect(await quietly(name, PARAMS[name])).toEqual(await programs(page, coin, door, name, PARAMS[name]))
  })

  it('has an answer, or its one refusal, for every function of the door that does not ask', async () => {
    for (const name of door.methods.includes('request') ? ['somethingElse', 'web3_clientVersion'] : door.methods) {
      if (!door.asks.includes(name)) expect(await quietly(name, undefined), name).toEqual(await programs(page, coin, door, name, undefined))
    }
  })
})

describe('a site that holds nothing and names a chain', () => {
  it.each([['0xaa36a7', { ok: true, result: null }], ['0xAA36A7', { ok: true, result: null }], ['0x1', { ok: false, code: 4902 }], ['one', { ok: false, code: -32602 }], ['0x0aa36a7', { ok: false, code: -32602 }]] as const)('is answered for %s as its Crypto does', async (chainId, reply) => {
    const params = [{ chainId }]
    const name = 'wallet_switchEthereumChain'
    expect(await quietAnswer(ETHEREUM_DOOR, name, callOf(ETHEREUM_DOOR, name, params), async () => CHAIN)).toMatchObject({ reply })
    expect(await programs(DOORS[0]?.[1] as Page, 'ETH_0_1', ETHEREUM_DOOR, name, params)).toMatchObject({ reply })
  })
})

describe('a site that holds nothing and offers a chain', () => {
  it.each([['0xaa36a7', { ok: true, result: null }], ['0x1', { ok: false, code: 4200 }], ['one', { ok: false, code: -32602 }]] as const)('is answered for %s as its Crypto does', async (chainId, reply) => {
    const params = [{ chainId }]
    const name = 'wallet_addEthereumChain'
    expect(await quietAnswer(ETHEREUM_DOOR, name, callOf(ETHEREUM_DOOR, name, params), async () => CHAIN)).toMatchObject({ reply })
    expect(await programs(DOORS[0]?.[1] as Page, 'ETH_0_1', ETHEREUM_DOOR, name, params)).toMatchObject({ reply })
  })
})

describe('a site that lost its connection', () => {
  it('counts as told what the Ethereum Crypto tells a page of a site that holds nothing', async () => {
    const told: unknown[] = []
    const { drive } = createDoorDriver({ page: createEthPage({ chain: async () => CHAIN }), coin: 'ETH_0_1', door: ETHEREUM_DOOR, rows: ETH_ROWS, told: (_tab, _origin, value) => { told.push(value) } })
    await drive('https://dapp.example', { method: 'eth_accounts' }, strangerTools())
    expect(told).toEqual([ETHEREUM_DOOR.quiet?.left?.told])
  })
})
