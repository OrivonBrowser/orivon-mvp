// Every request of every door the wallet declares, answered by the real programs of its Cryptos through the browser's own door host, over the real declarations. What a program asks for, calls and takes
// back is held to what the declaration names, so a program that names a code its door's data left out is found here and not by a page: the browser refuses it to the page, and the person's Disconnect
// would leave a row standing. No request counts against the Crypto, since any page can make one.
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CompatReply } from '../../../broker/transport/compat-validation.js'
import type { CompatTools } from '../../../broker/transport/control-ctx.js'
import type { CryptoIntegration, IntegrationCallContext, PageDoor } from '../../../contracts/index.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { setProblemNoter } from '../../../main/diagnostics/problem-hook.js'
import { isRead } from '../../../main/integrations/door-reads.js'
import { createDoorEvents } from '../../../main/wallet/page-door-events.js'
import { createDoorTick, createPageDoorHost } from '../../../main/wallet/page-door.js'
import type { HeldDoor } from '../../../main/wallet/page-doors.js'
import { validInvoice } from '../../../payments/tests/invoice-builder.js'
import { createOfficialRegistry } from '../../../standards/official/index.js'
import { createBtcPage } from '../btc/page/index.js'
import { SERVED_METHODS } from '../btc/page/sats-connect.js'
import * as btc from '../btc/page/tests/support.js'
import { createEthPage } from '../eth/page/ethereum.js'
import * as eth from '../eth/page/tests/support.js'
import { BTC_CRYPTO_DECLARATION, ETH_CRYPTO_DECLARATION, NOSTR_CRYPTO_DECLARATION } from '../integration/declaration.js'
import { BITCOIN_DOOR, ETHEREUM_DOOR, NOSTR_DOOR, WEBLN_DOOR } from '../integration/doors.js'
import { createNostrPage } from '../nostr/page/nostr.js'

const ORIGIN = 'https://dapp.example'
const registry = createOfficialRegistry()
const context = { depth: 1, deadlineAt: Infinity, signal: new AbortController().signal, use: async () => null } as unknown as IntegrationCallContext

/** The world a page's requests are made in: what it holds, was asked, called and had taken back. */
type World = Pick<eth.World, 'held' | 'asks' | 'calls' | 'revoked' | 'tools'>

const PROGRAMS = { [ETH_CRYPTO_DECLARATION.id]: createEthPage({ chain: async () => 1 }), [BTC_CRYPTO_DECLARATION.id]: createBtcPage(), [NOSTR_CRYPTO_DECLARATION.id]: createNostrPage() }

const noted: string[] = []
beforeEach(() => {
  noted.length = 0
  setProblemNoter((problem) => { noted.push(`${problem.code ?? ''} ${problem.detail ?? ''}`); return undefined })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => { setProblemNoter(() => undefined); vi.restoreAllMocks() })

/** The browser's host over one declaration, as the process puts it together. */
function hostOf (declaration: CryptoIntegration, door: PageDoor) {
  const code = declaration.codes[0]!
  const row = { id: declaration.id, type: 'crypto', key: code, principal: declaration.id, builtIn: false, state: 'on', name: declaration.name, declaration } as unknown as IntegrationEntry
  const doors = (): readonly HeldDoor[] => [{ door, icon: '', codes: declaration.codes }]
  const shared = { doors, entries: () => [row], page: async (_principal: string, [coin, name, event, state]: readonly unknown[]) => await PROGRAMS[declaration.id]!(context, coin, name, event, state) }
  const strike = vi.fn()
  const host = createPageDoorHost({
    ...shared,
    strike,
    provided: () => true,
    groupsOf: (each) => [...registry.groupsFor(each)],
    whyUnavailable: () => 'no-account',
    notice: async () => {},
    keys: async (_origin, _code, asks) => await btc.keysOf({ given: async () => btc.GIVEN, network: async () => 'mainnet' }, asks as never) as never,
    pay: async () => ({ preimage: 'ab'.repeat(32) }),
    reads: (each, fn) => isRead(each, fn, registry),
    quietRead: async () => 1,
    events: createDoorEvents({ tick: createDoorTick(shared), waitMs: 1_000, tickMs: 10 })
  })
  return { strike, ask: async (method: string, args: readonly unknown[], tools: CompatTools): Promise<CompatReply> => await host.request(ORIGIN, { door: door.name, method, args: [...args] }, tools) }
}

/** Every row a question of the door can give, granted as it is asked. */
const grants = (codes: readonly string[], groups: readonly string[], world: World): void => { for (const code of codes) for (const group of groups) if (registry.groupsFor(code).includes(group)) world.held.add(`${code}/${group}`) }
const everyRow = (declaration: CryptoIntegration, door: PageDoor): string[] => [...declaration.codes, ...door.codes ?? []].flatMap((code) => [...registry.groupsFor(code)].map((group) => `${code}/${group}`))

const HASH = `0x${'cd'.repeat(32)}`
const CALL = { to: eth.OTHER, data: '0x095ea7b3' }
const PERMISSION = [{ eth_accounts: {} }]
/** Each method of `window.ethereum` the program reads, with parameters it takes. */
const ETHEREUM: Readonly<Record<string, readonly unknown[]>> = {
  eth_chainId: [], net_version: [], eth_blockNumber: [], eth_gasPrice: [], eth_maxPriorityFeePerGas: [], eth_getBalance: [eth.MINE], eth_getTransactionCount: [eth.MINE], eth_getCode: [eth.OTHER], eth_call: [CALL], eth_estimateGas: [CALL],
  eth_getTransactionReceipt: [HASH], eth_getTransactionByHash: [HASH], eth_getLogs: [{ address: eth.OTHER }], eth_getBlockByNumber: ['latest'], eth_feeHistory: [4, 'latest'], eth_accounts: [],
  eth_getBlockByHash: [HASH], eth_getStorageAt: [eth.OTHER, '0x0'], eth_getProof: [eth.OTHER, []], eth_getBlockTransactionCountByNumber: ['latest'], eth_getBlockTransactionCountByHash: [HASH], eth_getUncleCountByBlockNumber: ['latest'],
  eth_getUncleCountByBlockHash: [HASH], eth_getTransactionByBlockNumberAndIndex: ['latest', '0x0'], eth_getTransactionByBlockHashAndIndex: [HASH, '0x0'], eth_createAccessList: [CALL], eth_syncing: [], eth_mining: [], eth_hashrate: [], net_listening: [],
  web3_clientVersion: [], eth_coinbase: [], web3_sha3: ['0x68'], personal_ecRecover: ['0x68', `0x${'11'.repeat(65)}`], eth_sendRawTransaction: ['0x02'], eth_newFilter: [{}], eth_newBlockFilter: [], eth_newPendingTransactionFilter: [], eth_getFilterChanges: ['0x1'],
  eth_getFilterLogs: ['0x1'], eth_uninstallFilter: ['0x1'], eth_requestAccounts: [],
  wallet_getPermissions: [], wallet_requestPermissions: PERMISSION, wallet_revokePermissions: PERMISSION, wallet_switchEthereumChain: [{ chainId: '0x1' }], wallet_addEthereumChain: [{ chainId: '0x1' }], personal_sign: ['0x6869', eth.MINE],
  eth_signTypedData_v4: [eth.MINE, { types: { EIP712Domain: [], A: [{ name: 'b', type: 'uint256' }] }, primaryType: 'A', domain: {}, message: { b: 1 } }], eth_sendTransaction: [{ from: eth.MINE, to: eth.OTHER, value: '0x1' }],
  eth_signTypedData: [eth.MINE, { types: { EIP712Domain: [], A: [{ name: 'b', type: 'uint256' }] }, primaryType: 'A', domain: {}, message: { b: 1 } }], eth_signTypedData_v3: [eth.MINE, { types: { EIP712Domain: [], A: [{ name: 'b', type: 'uint256' }] }, primaryType: 'A', domain: {}, message: { b: 1 } }],
  wallet_getCapabilities: [eth.MINE], wallet_sendCalls: [{ version: '2.0.0', from: eth.MINE, chainId: '0x1', atomicRequired: false, calls: [CALL] }], wallet_getCallsStatus: ['0x12'], wallet_showCallsStatus: ['0x12']
}
const BITCOIN: Readonly<Record<string, unknown>> = {
  getInfo: undefined, getAddresses: { purposes: ['payment'] }, getAccounts: { purposes: ['payment'] }, wallet_connect: undefined, wallet_disconnect: undefined, getBalance: undefined, signMessage: { address: btc.PAYMENT, message: 'hi' },
  signPsbt: { psbt: btc.psbtOf([btc.spend()]), broadcast: true }, sendTransfer: { recipients: [{ address: btc.STRANGER, amount: 40_000 }] }
}
const PEER = '79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798'
const NOSTR: Readonly<Record<string, readonly unknown[]>> = {
  getPublicKey: [], getRelays: [], signEvent: [{ kind: 1, created_at: 1, tags: [], content: 'hi' }], 'nip44.encrypt': [PEER, 'hi'], 'nip44.decrypt': [PEER, 'hi'], 'nip04.encrypt': [PEER, 'hi'], 'nip04.decrypt': [PEER, 'hi']
}
const invoice = validInvoice({ hash: new Uint8Array(32).fill(1), amountSats: 2100, timestamp: Math.floor(Date.now() / 1000), expirySeconds: 3600 })

interface Case { readonly declaration: CryptoIntegration, readonly door: PageDoor, readonly requests: ReadonlyArray<readonly [name: string, method: string, args: readonly unknown[]]> }
const CASES: readonly Case[] = [
  { declaration: ETH_CRYPTO_DECLARATION, door: ETHEREUM_DOOR, requests: Object.entries(ETHEREUM).map(([method, params]) => [method, 'request', [{ method, params }]]) },
  { declaration: BTC_CRYPTO_DECLARATION, door: BITCOIN_DOOR, requests: Object.entries(BITCOIN).map(([method, params]) => [method, 'request', params === undefined ? [method] : [method, params]]) },
  { declaration: BTC_CRYPTO_DECLARATION, door: WEBLN_DOOR, requests: WEBLN_DOOR.methods.map((method) => [method, method, method === 'sendPayment' ? [invoice] : []]) },
  { declaration: NOSTR_CRYPTO_DECLARATION, door: NOSTR_DOOR, requests: Object.entries(NOSTR).map(([method, args]) => [method, method, args]) }
]

const worldFor = (declaration: CryptoIntegration, held: readonly string[]): World => declaration === BTC_CRYPTO_DECLARATION
  ? btc.worldOf({ held, ask: (codes, groups, world) => { grants(codes, groups, world) } })
  : eth.worldOf({ held, ask: (codes, groups, world) => { grants(codes, groups, world) }, ...(declaration === NOSTR_CRYPTO_DECLARATION ? { call: (_code: string, fn: string) => fn === 'getPublicKey' ? PEER : null } : {}) })

describe('the requests below', () => {
  it('are every one the doors\' programs read', () => {
    const plan = ['eip1193.ts', 'eip1193-node.ts'].map((file) => readFileSync(new URL(`../eth/page/${file}`, import.meta.url), 'utf8')).join('\n')
    const read = [...plan.matchAll(/^ {4}case '([a-z0-9]+_[A-Za-z0-9_]+)'/gm)].map((match) => match[1])
    expect(read.length).toBeGreaterThan(20)
    expect(Object.keys(ETHEREUM).sort()).toEqual([...read].sort())
    expect(Object.keys(BITCOIN).sort()).toEqual([...SERVED_METHODS].sort())
    expect(Object.keys(NOSTR).sort()).toEqual([...NOSTR_DOOR.methods].sort())
  })
})

describe.each(CASES)('$door.name', ({ declaration, door, requests }) => {
  it.each(requests)('%s names no code its door does not, and is no fault of the Crypto, from a page that holds nothing, one that holds one row of the coin and one that holds everything', async (_name, method, args) => {
    // The program is asked by the last two alone: a page that holds nothing is answered from the door's data, but for a request that asks.
    for (const held of [[], everyRow(declaration, door).slice(0, 1), everyRow(declaration, door)]) {
      const { strike, ask } = hostOf(declaration, door)
      await ask(method, args, worldFor(declaration, held).tools)
      expect(strike).not.toHaveBeenCalled()
      expect(noted).toEqual([])
    }
  })
})

describe('through the names pages know', () => {
  it.each([[ETH_CRYPTO_DECLARATION, ETHEREUM_DOOR, 'wallet_revokePermissions'], [BTC_CRYPTO_DECLARATION, BITCOIN_DOOR, 'wallet_disconnect']] as const)('$name: a disconnect takes back every row the door can be given', async (declaration, door, name) => {
    const world = worldFor(declaration, [])
    const host = hostOf(declaration, door)
    const requests = CASES.find((each) => each.door === door)!.requests
    for (const [each, method, args] of requests) if (each !== name) await host.ask(method, args, world.tools)
    expect(world.held.size).toBeGreaterThan(2)
    const [, method, args] = requests.find(([each]) => each === name)!
    expect(await host.ask(method, args, world.tools)).toEqual({ ok: true, result: null })
    expect([...world.held]).toEqual([])
  })

  it.each([[ETH_CRYPTO_DECLARATION, ETHEREUM_DOOR, [{ method: 'wallet_revokePermissions', params: PERMISSION }], 'ETH_NET_0_1_READONLY/read'], [BTC_CRYPTO_DECLARATION, BITCOIN_DOOR, ['wallet_disconnect'], 'BTC_NET_0_1_READONLY/read']] as const)('$name: a disconnect of a site the person took the coin from takes back the nodes it was left with', async (declaration, door, args, left) => {
    const world = worldFor(declaration, [left])
    expect(await hostOf(declaration, door).ask('request', args, world.tools)).toEqual({ ok: true, result: null })
    expect([...world.held]).toEqual([])
  })

  it('a transaction is sent as the page, through the node code its door names, once the person allowed that', async () => {
    const world = worldFor(ETH_CRYPTO_DECLARATION, eth.CONNECTED)
    const reply = await hostOf(ETH_CRYPTO_DECLARATION, ETHEREUM_DOOR).ask('request', [{ method: 'eth_sendTransaction', params: ETHEREUM['eth_sendTransaction'] }], world.tools)
    expect(reply).toEqual({ ok: true, result: eth.HASH })
    expect(world.asks).toEqual([{ codes: ['ETH_0_1', 'ETH_NET_0_1'], groups: ['sign', 'broadcast'] }])
    expect(world.calls.filter((call) => call.fn === 'sendRawTransaction')).toEqual([{ code: 'ETH_NET_0_1', fn: 'sendRawTransaction', args: [eth.RAW] }])
  })

  it('a Bitcoin payment and a PSBT to broadcast are too', async () => {
    for (const method of ['sendTransfer', 'signPsbt']) {
      const world = worldFor(BTC_CRYPTO_DECLARATION, btc.CONNECTED)
      expect(await hostOf(BTC_CRYPTO_DECLARATION, BITCOIN_DOOR).ask('request', [method, BITCOIN[method]], world.tools), method).toMatchObject({ ok: true, result: { txid: btc.TXID } })
      expect(world.calls.filter((call) => call.fn === 'broadcastTransaction').map((call) => call.code), method).toEqual(['BTC_NET_0_1'])
    }
  })
})
