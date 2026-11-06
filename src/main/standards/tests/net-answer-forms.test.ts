import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CLIENT_FACTORIES } from '../../../protocols/verifier-host/light-client/client-factories.js'
import { GnosisProvider } from '../../../protocols/verifier-host/light-client/gnosis-build.js'
import type { EthRpcReply } from '../../../protocols/verifier-host/protocol.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { ACCOUNT, ANSWER, CODE, PLAIN_CALL, ethRpcHandler } from '../../../../test/support/eth-rpc-fixture.ts'
import { loadAnswers } from '../../../../test/support/gnosis-replay-support.ts'
import type { BuiltinEnvironment, BuiltinVerifier } from '../builtin-providers/environment.js'
import { createEthNetProvider } from '../builtin-providers/eth-net.js'
import { createGnosisNetProvider } from '../builtin-providers/gnosis-net.js'
import type { CodeProvider, ProviderContext } from '../standard-router.js'

// What the module promises a page is the same on both chains: amounts of wei are hexadecimal strings, counts and block numbers are integers, addresses and hashes are
// 0x and hexadecimal. The shape language says only "a string" of an amount, so nothing but this file notices a provider that gives a decimal one. Each function of
// GNOSIS_NET_0_1 is asked of both chains' providers, over four sources: the answers recorded from Gnosis Chain, the Gnosis build as its WebAssembly answers, the
// fixture endpoint that stands in for an Ethereum node, and the Ethereum package as its WebAssembly answers. The forms of the host's reply and of the page's value
// are asserted by the same two functions for every source, so the chains cannot drift apart.
vi.mock('@a16z/helios', () => ({ createHeliosProvider: vi.fn() }))
const { createHeliosProvider } = await import('@a16z/helios')

type Ask = (method: string, params: readonly unknown[]) => Promise<unknown>
type Code = 'ETH_NET_0_1' | 'GNOSIS_NET_0_1'

const QUANTITY = /^0x(?:0|[1-9a-f][0-9a-f]*)$/
const HASH = /^0x[0-9a-f]{64}$/
const ADDRESS = /^0x[0-9a-f]{40}$/
const HEX = /^0x(?:[0-9a-f]{2})*$/
const HASH_ZERO = `0x${'00'.repeat(32)}`
const integer = (value: unknown): boolean => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

const recording = await loadAnswers()
const recorded = recording.reads.expected
const { address: TOKEN, transactionHash: TRANSACTION, logFilter: FILTER } = recording.reads

/** What the Ethereum package's WebAssembly answered for a read of WETH, a log of it and the receipt of that log's transaction (trimmed to the log), and a blob transaction's receipt. */
const ETHEREUM_LOG = {
  address: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2',
  topics: ['0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef', `0x${'0'.repeat(24)}e0554a476a092703abdb3ef35c80e0d76d32939f`, `0x${'0'.repeat(24)}39da71e4880640a15a07bdb440ea33eb90d915e2`],
  data: '0x0000000000000000000000000000000000000000000000001780e03a6936cd03',
  blockHash: '0xe03a419eb7c9e97884b7e245be9209036d4f6de03b3547cce26c10c6cce1f706',
  blockNumber: '0x1923252',
  blockTimestamp: '0x6aee3fab',
  transactionHash: '0x2861198f5855c3adfeb2dde750b3f84aa83af7c9a209634583b418c2ac82ed5a',
  transactionIndex: '0x5a',
  logIndex: '0x41',
  removed: false
}
const ETHEREUM_RECEIPT = {
  type: '0x2',
  status: '0x1',
  cumulativeGasUsed: '0x407391',
  logs: [ETHEREUM_LOG],
  transactionHash: ETHEREUM_LOG.transactionHash,
  transactionIndex: '0x5a',
  blockHash: ETHEREUM_LOG.blockHash,
  blockNumber: '0x1923252',
  gasUsed: '0x3a299',
  effectiveGasPrice: '0x34caabe',
  from: '0xc7420914ec8042d9744063dfe41fe697731f4790',
  to: '0x6ddab021daedcfba8c4e12911b906a69da0e6795'
}
const BLOB_HASH = '0x4c75ce7994ecf29c1e70ff8452de29e06a3d653beed65984165a6a9a01bf3aa2'
const ETHEREUM_BLOB_RECEIPT = {
  type: '0x3',
  status: '0x1',
  cumulativeGasUsed: '0xc54326',
  logs: [],
  transactionHash: BLOB_HASH,
  transactionIndex: '0x61',
  blockHash: '0x099ae337b99f33e8dfc50aa8e785ce725ada4efefd1ba697d084f49bbaef0d0d',
  blockNumber: '0x192325f',
  gasUsed: '0x5208',
  effectiveGasPrice: '0x3fa9b927',
  blobGasUsed: '0x80000',
  blobGasPrice: '0x40f987',
  from: '0x98245d0adf4595c66f0a9db8e13c44cbff6be459',
  to: '0x002bde9b0c0857aee2cffdea6b8723eaf5989449'
}
const GNOSIS_BLOB_RECEIPT = {
  ...ETHEREUM_BLOB_RECEIPT,
  cumulativeGasUsed: '0x6c67ff',
  transactionIndex: '0x3e',
  blockNumber: '0x2ede60a',
  blockHash: '0x2b8a73b9e5282318ac9e54e66022daeb41562a07049ecdc989d45889073a9da6',
  gasUsed: '0x362f7',
  effectiveGasPrice: '0x12',
  blobGasUsed: '0x20000',
  blobGasPrice: '0x3b9aca00'
}
/** The two answers of a package's WebAssembly that are not the RPC's own form: a balance in decimal, and a count as a number. */
const ETHEREUM_RAW_BALANCE = '2111194468315723844016384'
const GNOSIS_RAW_BALANCE = '40468937782008762008134346'

const mapsOf = (value: unknown): unknown => Array.isArray(value)
  ? value.map(mapsOf)
  : value !== null && typeof value === 'object' ? new Map(Object.entries(value).map(([key, field]) => [key, mapsOf(field)])) : value

/** The Gnosis build's client over `answers`, as its WebAssembly gives them: maps for objects, a decimal balance, a number for a count. */
function gnosisBuildAsk (answers: { balance: string, receipt: (hash: unknown) => unknown }): Ask {
  const methods: Record<string, (...args: unknown[]) => unknown> = {
    chain_id: () => 100,
    get_block_number: () => recorded['blockNumber'],
    get_balance: () => answers.balance,
    get_transaction_count: () => 1,
    get_code: () => recorded['getCode'],
    call: (transaction) => (transaction as { data?: string }).data === '0x313ce567' ? recorded['callDecimals'] : recorded['callBalanceOf'],
    get_logs: () => mapsOf(recorded['getLogs']),
    get_transaction_receipt: (hash) => mapsOf(answers.receipt(hash))
  }
  const provider = new GnosisProvider(methods)
  return async (method, params) => await provider.request({ method, params })
}

/** The Ethereum package's provider, started by the factory the light client uses, over answers in the forms the package gives them. */
async function ethereumPackageAsk (balance: string): Promise<Ask> {
  const answers: Record<string, (params: readonly unknown[]) => unknown> = {
    eth_chainId: () => '0x1',
    eth_blockNumber: () => '0x1923255',
    eth_getBalance: () => balance,
    eth_getTransactionCount: () => 1,
    eth_getCode: () => CODE,
    eth_call: () => ANSWER,
    eth_getLogs: () => [ETHEREUM_LOG],
    eth_getTransactionReceipt: (params) => params[0] === BLOB_HASH ? ETHEREUM_BLOB_RECEIPT : ETHEREUM_RECEIPT
  }
  vi.mocked(createHeliosProvider).mockResolvedValue({
    request: async ({ method, params }: { method: string, params?: readonly unknown[] }) => answers[method]?.(params ?? []),
    waitSynced: async () => {},
    destroy: async () => {}
  } as never)
  const helios = await CLIENT_FACTORIES.mainnet!({ executionRpc: 'https://direct-execution.orivon.invalid', consensusRpc: 'https://direct-consensus.orivon.invalid', checkpoint: HASH_ZERO })
  return async (method, params) => await helios.request({ method, params })
}
/** The answers recorded from Gnosis Chain, as the host gave them to the provider. */
const recordedAsk: Ask = async (method, params) => {
  const key: Record<string, string> = { eth_chainId: 'chainId', eth_blockNumber: 'blockNumber', eth_getBalance: 'getBalance', eth_getTransactionCount: 'getTransactionCount', eth_getCode: 'getCode', eth_getLogs: 'getLogs', eth_getTransactionReceipt: 'getTransactionReceipt' }
  const name = method === 'eth_call' ? ((params[0] as { data: string }).data === '0x313ce567' ? 'callDecimals' : 'callBalanceOf') : key[method]
  if (name === undefined) throw new Error(`the recording holds no ${method}`)
  return recorded[name]
}

/** The fixture endpoint that stands in for an Ethereum node, and Ethereum's own log and receipt where it holds none. */
const fixtureAsk: Ask = async (method, params) => {
  if (method === 'eth_getLogs') return [ETHEREUM_LOG]
  if (method === 'eth_getTransactionReceipt') return params[0] === BLOB_HASH ? ETHEREUM_BLOB_RECEIPT : ETHEREUM_RECEIPT
  const reply = ethRpcHandler({ method, params: method === 'eth_call' ? [{ to: ACCOUNT, data: PLAIN_CALL }, 'latest'] : params })
  if (!('result' in reply)) throw new Error(`the fixture holds no ${method}`)
  return reply.result
}

interface Source {
  readonly name: string
  readonly code: Code
  readonly ask: () => Promise<Ask>
  /** Whether the source can answer for a transaction that carries blobs. */
  readonly blobs: boolean
}

const SOURCES: readonly Source[] = [
  { name: 'Gnosis Chain, as recorded', code: 'GNOSIS_NET_0_1', ask: async () => recordedAsk, blobs: false },
  { name: 'the Gnosis build, as its WebAssembly answers', code: 'GNOSIS_NET_0_1', ask: async () => gnosisBuildAsk({ balance: GNOSIS_RAW_BALANCE, receipt: (hash) => hash === BLOB_HASH ? GNOSIS_BLOB_RECEIPT : recorded['getTransactionReceipt'] }), blobs: true },
  { name: 'the fixture endpoint of Ethereum', code: 'ETH_NET_0_1', ask: async () => fixtureAsk, blobs: true },
  { name: 'the Ethereum package, as its WebAssembly answers', code: 'ETH_NET_0_1', ask: async () => await ethereumPackageAsk(ETHEREUM_RAW_BALANCE), blobs: true }
]

interface Read {
  readonly label: string
  readonly fn: string
  readonly args: unknown[]
  readonly method: string
  readonly blob?: true
}
const callData = { to: TOKEN, data: Uint8Array.from([0x31, 0x3c, 0xe5, 0x67]) }
const READS: readonly Read[] = [
  { label: 'chainId', fn: 'chainId', args: [], method: 'eth_chainId' },
  { label: 'blockNumber', fn: 'blockNumber', args: [], method: 'eth_blockNumber' },
  { label: 'getBalance', fn: 'getBalance', args: [TOKEN], method: 'eth_getBalance' },
  { label: 'getTransactionCount', fn: 'getTransactionCount', args: [TOKEN], method: 'eth_getTransactionCount' },
  { label: 'getCode', fn: 'getCode', args: [TOKEN], method: 'eth_getCode' },
  { label: 'call', fn: 'call', args: [callData], method: 'eth_call' },
  { label: 'getLogs', fn: 'getLogs', args: [FILTER], method: 'eth_getLogs' },
  { label: 'getTransactionReceipt', fn: 'getTransactionReceipt', args: [TRANSACTION], method: 'eth_getTransactionReceipt' },
  { label: 'getTransactionReceipt of a blob transaction', fn: 'getTransactionReceipt', args: [BLOB_HASH], method: 'eth_getTransactionReceipt', blob: true }
]

function expectQuantities (label: string, object: Record<string, unknown>, names: readonly string[]): void {
  for (const name of names) if (object[name] !== undefined) expect(object[name], `${label}.${name} is a hexadecimal quantity`).toMatch(QUANTITY)
}

function expectHostLog (label: string, entry: Record<string, unknown>): void {
  expectQuantities(label, entry, ['blockNumber', 'logIndex', 'transactionIndex', 'blockTimestamp'])
  expect(entry['address'], `${label}.address`).toMatch(ADDRESS)
  expect(entry['transactionHash'], `${label}.transactionHash`).toMatch(HASH)
  expect(entry['blockHash'], `${label}.blockHash`).toMatch(HASH)
  expect(entry['data'], `${label}.data`).toMatch(HEX)
  for (const topic of entry['topics'] as unknown[]) expect(topic, `${label}.topics`).toMatch(HASH)
  expect(typeof entry['removed'], `${label}.removed`).toBe('boolean')
}

/** The forms of what the host gave the provider, the JSON-RPC's own: every amount and count a quantity. */
function expectHostForm (method: string, result: unknown): void {
  switch (method) {
    case 'eth_chainId': case 'eth_blockNumber': case 'eth_getBalance': case 'eth_getTransactionCount':
      expect(result, method).toMatch(QUANTITY)
      return
    case 'eth_getCode': case 'eth_call':
      expect(result, method).toMatch(HEX)
      return
    case 'eth_getLogs':
      expect((result as unknown[]).length).toBeGreaterThan(0)
      for (const [index, entry] of (result as Array<Record<string, unknown>>).entries()) expectHostLog(`log ${String(index)}`, entry)
      return
    case 'eth_getTransactionReceipt': {
      const receipt = result as Record<string, unknown>
      expectQuantities('receipt', receipt, ['status', 'type', 'cumulativeGasUsed', 'gasUsed', 'effectiveGasPrice', 'blobGasUsed', 'blobGasPrice', 'blockNumber', 'transactionIndex'])
      expect(receipt['transactionHash'], 'receipt.transactionHash').toMatch(HASH)
      expect(receipt['blockHash'], 'receipt.blockHash').toMatch(HASH)
      for (const [index, entry] of (receipt['logs'] as Array<Record<string, unknown>>).entries()) expectHostLog(`receipt log ${String(index)}`, entry)
      return
    }
    default:
      throw new Error(`no form is asserted for ${method}`)
  }
}

/** The forms of what a page is told: amounts of wei hexadecimal strings, counts and block numbers integers, addresses and hashes 0x and hexadecimal. */
function expectPageForm (fn: string, value: unknown): void {
  const expectLog = (label: string, entry: Record<string, unknown>): void => {
    expect(entry['address'], `${label}.address`).toMatch(ADDRESS)
    expect(entry['transactionHash'], `${label}.transactionHash`).toMatch(HASH)
    expect(integer(entry['blockNumber']), `${label}.blockNumber is an integer`).toBe(true)
    expect(integer(entry['logIndex']), `${label}.logIndex is an integer`).toBe(true)
    expect(entry['data'], `${label}.data`).toBeInstanceOf(Uint8Array)
    for (const topic of entry['topics'] as unknown[]) expect(topic, `${label}.topics`).toMatch(HASH)
  }
  switch (fn) {
    case 'chainId': case 'blockNumber': case 'getTransactionCount':
      expect(integer(value), `${fn} is an integer`).toBe(true)
      return
    case 'getBalance':
      expect(value, 'getBalance is a hexadecimal quantity').toMatch(QUANTITY)
      return
    case 'getCode':
      expect(value).toBeInstanceOf(Uint8Array)
      return
    case 'call': {
      const answer = value as { data: unknown, revert: unknown }
      expect(answer.data).toBeInstanceOf(Uint8Array)
      expect(answer.revert).toBeNull()
      return
    }
    case 'getLogs':
      expect((value as unknown[]).length).toBeGreaterThan(0)
      for (const [index, entry] of (value as Array<Record<string, unknown>>).entries()) expectLog(`log ${String(index)}`, entry)
      return
    case 'getTransactionReceipt': {
      const receipt = value as Record<string, unknown>
      expect(receipt['transactionHash']).toMatch(HASH)
      expect(receipt['blockHash']).toMatch(HASH)
      expect(integer(receipt['blockNumber']), 'receipt.blockNumber is an integer').toBe(true)
      expect([0, 1, null]).toContain(receipt['status'])
      expect(integer(receipt['gasUsed']), 'receipt.gasUsed is an integer').toBe(true)
      expect(receipt['effectiveGasPrice'], 'receipt.effectiveGasPrice is a hexadecimal quantity').toMatch(QUANTITY)
      for (const [index, entry] of (receipt['logs'] as Array<Record<string, unknown>>).entries()) expectLog(`receipt log ${String(index)}`, entry)
      return
    }
    default:
      throw new Error(`no form is asserted for ${fn}`)
  }
}

const registry = createStandardRegistry(OFFICIAL_MODULES)
const SITE = 'https://bisq.eth'
const NOW = 1_000_000
const ctx: ProviderContext = { depth: 1, deadlineAt: NOW + 20_000, signal: new AbortController().signal }
const env: BuiltinEnvironment = { now: () => NOW, partiesOf: (context) => context === ctx ? { caller: SITE } : undefined, routedApp: () => false }

function providerOf (code: Code, ask: Ask, seen: Map<string, unknown>): CodeProvider {
  const unused = (): never => { throw new Error('unexpected request') }
  const verifier = {
    verifierEthRpc: async (_origin: string, method: string, params: readonly unknown[]): Promise<EthRpcReply> => {
      const result = await ask(method, params)
      seen.set(`${method} ${JSON.stringify(params)}`, result)
      return { ok: true, result, answeredBy: { provider: 'helios', proven: true } }
    },
    verifierIpfsGet: unused, verifierIpfsAdd: unused, verifierIpfsPin: unused, verifierIpfsPins: unused, verifierSwarmGet: unused, verifierNameRecords: unused
  } as unknown as BuiltinVerifier
  return code === 'ETH_NET_0_1' ? createEthNetProvider(verifier, env) : createGnosisNetProvider(verifier, env)
}

beforeEach(() => { vi.mocked(createHeliosProvider).mockReset() })

describe.each(SOURCES)('$name', (source) => {
  it.each(READS.filter((read) => read.blob !== true || source.blobs))('$label: the host\'s answer is in the JSON-RPC\'s form and the page\'s value in the module\'s', async ({ fn, args, method }) => {
    const seen = new Map<string, unknown>()
    const value = await providerOf(source.code, await source.ask(), seen).call(source.code, fn, args, ctx)
    const replies = [...seen.entries()].filter(([key]) => key.startsWith(`${method} `))
    expect(replies, `${method} was asked of the host`).toHaveLength(1)
    expectHostForm(method, replies[0]![1])
    expect(registry.checkResult(source.code, fn, value).ok, `${fn} is the module's shape`).toBe(true)
    expectPageForm(fn, value)
  })

  it('tells a page the same balance and count that the chain answered, in the module\'s form', async () => {
    const seen = new Map<string, unknown>()
    const provider = providerOf(source.code, await source.ask(), seen)
    const balance = await provider.call(source.code, 'getBalance', [TOKEN], ctx)
    const count = await provider.call(source.code, 'getTransactionCount', [TOKEN], ctx)
    const [, hostBalance] = [...seen.entries()].find(([key]) => key.startsWith('eth_getBalance '))!
    expect(balance).toBe(hostBalance)
    expect(count).toBe(Number(BigInt([...seen.entries()].find(([key]) => key.startsWith('eth_getTransactionCount '))![1] as string)))
  })
})

describe('the two chains\' packages', () => {
  it('give the same balance as the same quantity whatever form their WebAssembly writes it in', async () => {
    const gnosis = providerOf('GNOSIS_NET_0_1', await SOURCES[1]!.ask(), new Map())
    const ethereum = providerOf('ETH_NET_0_1', await SOURCES[3]!.ask(), new Map())
    expect(await gnosis.call('GNOSIS_NET_0_1', 'getBalance', [TOKEN], ctx)).toBe(`0x${BigInt(GNOSIS_RAW_BALANCE).toString(16)}`)
    expect(await ethereum.call('ETH_NET_0_1', 'getBalance', [TOKEN], ctx)).toBe(`0x${BigInt(ETHEREUM_RAW_BALANCE).toString(16)}`)
    expect(await gnosis.call('GNOSIS_NET_0_1', 'getTransactionCount', [TOKEN], ctx)).toBe(await ethereum.call('ETH_NET_0_1', 'getTransactionCount', [TOKEN], ctx))
  })

  it('the forms this file asserts hold for the recording\'s own answers before any client is involved', () => {
    expect(recorded['getBalance']).toMatch(QUANTITY)
    expect(recorded['getTransactionCount']).toMatch(QUANTITY)
    expect(recorded['chainId']).toMatch(QUANTITY)
    expect(recorded['blockNumber']).toMatch(QUANTITY)
  })
})
