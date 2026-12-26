import { describe, expect, it } from 'vitest'
import { asksChain, errorOfOrivon, hexOfBytes, isAddress, MAINNET, permissionsOf, planRequest, ProviderRpcError, sameAccounts, sameAddress, transactionRejected } from '../eip1193.js'
import { readResult } from '../eip1193-reads.js'
import type { EthereumPlan } from '../eip1193.js'

const ADDRESS = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'
const OTHER = '0x1111111111111111111111111111111111111111'
const SEPOLIA = 11_155_111

function refusal (method: string, params?: unknown, chain?: number): ProviderRpcError {
  try {
    planRequest({ method, ...(params === undefined ? {} : { params }) }, chain)
  } catch (error) {
    expect(error).toBeInstanceOf(ProviderRpcError)
    return error as ProviderRpcError
  }
  throw new Error(`${method} was planned`)
}

const plan = (method: string, params?: unknown, chain?: number): EthereumPlan => planRequest({ method, ...(params === undefined ? {} : { params }) }, chain)

describe('the chain the page is told', () => {
  it('answers eth_chainId in hex and net_version in decimal for mainnet when it is given no chain', () => {
    expect(MAINNET).toBe(1)
    expect(plan('eth_chainId')).toEqual({ kind: 'chain', chain: 1, value: '0x1' })
    expect(plan('net_version')).toEqual({ kind: 'chain', chain: 1, value: '1' })
  })

  it('answers eth_chainId and net_version for the chain it is given: the wallet on Sepolia is told Sepolia', () => {
    expect(plan('eth_chainId', undefined, SEPOLIA)).toEqual({ kind: 'chain', chain: SEPOLIA, value: '0xaa36a7' })
    expect(plan('net_version', undefined, SEPOLIA)).toEqual({ kind: 'chain', chain: SEPOLIA, value: '11155111' })
  })

  it('switches to the chain it is given with null, changing nothing, and answers 4902 for every other chain', () => {
    expect(plan('wallet_switchEthereumChain', [{ chainId: '0x1' }])).toEqual({ kind: 'value', value: null })
    for (const chainId of ['0x89', '0xaa36a7', '0x88bb0']) expect(refusal('wallet_switchEthereumChain', [{ chainId }]).code).toBe(4902)
    expect(plan('wallet_switchEthereumChain', [{ chainId: '0xaa36a7' }], SEPOLIA)).toEqual({ kind: 'value', value: null })
    for (const chainId of ['0x1', '0x89', '0x88bb0']) expect(refusal('wallet_switchEthereumChain', [{ chainId }], SEPOLIA).code, chainId).toBe(4902)
  })

  it('names the methods that are asked against the chain, so the caller reads it for those and no others', () => {
    for (const method of ['eth_chainId', 'net_version', 'wallet_switchEthereumChain', 'wallet_getCapabilities', 'wallet_sendCalls']) expect(asksChain(method), method).toBe(true)
    for (const method of ['eth_accounts', 'eth_requestAccounts', 'eth_getBalance', 'eth_call', 'eth_estimateGas', 'eth_sendTransaction', 'personal_sign', 'wallet_getCallsStatus', 'nothing_known']) expect(asksChain(method), method).toBe(false)
  })

  it('refuses a chain id that is not an EIP-3326 quantity with -32602', () => {
    for (const chainId of ['1', '0x', '0x01', '0xZZ', 1, undefined, '0x' + 'f'.repeat(17)]) expect(refusal('wallet_switchEthereumChain', [{ chainId }]).code).toBe(-32602)
    for (const params of [undefined, [], [{ chainId: '0x1' }, {}], 'x', [null]]) expect(refusal('wallet_switchEthereumChain', params).code).toBe(-32602)
  })
})

describe('connecting', () => {
  it('maps eth_accounts to a read that never connects, and the two request methods to a connect', () => {
    expect(plan('eth_accounts')).toEqual({ kind: 'accounts' })
    expect(plan('eth_requestAccounts')).toEqual({ kind: 'connect', answer: 'accounts' })
    expect(plan('wallet_requestPermissions', [{ eth_accounts: {} }])).toEqual({ kind: 'connect', answer: 'permissions' })
    expect(plan('wallet_getPermissions')).toEqual({ kind: 'permissions' })
    expect(plan('wallet_revokePermissions', [{ eth_accounts: {} }])).toEqual({ kind: 'revoke' })
  })

  it('answers 4200 for a permission other than eth_accounts and -32602 for a malformed request', () => {
    expect(plan('wallet_requestPermissions', [{ eth_accounts: {}, snap_dialog: {} }]), 'eth_accounts beside another is granted').toEqual({ kind: 'connect', answer: 'permissions' })
    expect(refusal('wallet_requestPermissions', [{ snap_dialog: {} }]).code).toBe(4200)
    expect(refusal('wallet_revokePermissions', [{ wallet_snap: {} }]).code).toBe(4200)
    for (const params of [undefined, [], [{}], ['eth_accounts'], [null], [[]], [{ eth_accounts: {} }, {}]]) {
      expect(refusal('wallet_requestPermissions', params).code).toBe(-32602)
    }
  })

  it('words the permission an origin holds as EIP-2255 does, and none when it holds no address', () => {
    expect(permissionsOf('https://dapp.example', [ADDRESS])).toEqual([{ invoker: 'https://dapp.example', parentCapability: 'eth_accounts', caveats: [{ type: 'restrictReturnedAccounts', value: [ADDRESS] }] }])
    expect(permissionsOf('https://dapp.example', [])).toEqual([])
  })
})

describe('the methods the door names and will not serve', () => {
  it('answers 4200 for eth_sign, eth_signTransaction, the encryption methods, wallet_watchAsset and eth_subscribe', () => {
    for (const method of ['eth_sign', 'eth_signTransaction', 'eth_getEncryptionPublicKey', 'eth_decrypt', 'wallet_watchAsset', 'eth_subscribe', 'eth_getBlockReceipts', 'eth_blobBaseFee']) {
      expect(refusal(method, []).code, method).toBe(4200)
    }
  })

  it('answers -32601 for a method it does not know, among them the reads the module has no function for', () => {
    for (const method of ['eth_protocolVersion', 'net_peerCount', 'eth_getWork', 'nonsense', '']) expect(refusal(method).code, method).toBe(-32601)
  })
})

describe('personal_sign', () => {
  it('reads a 0x-prefixed message as bytes and any other message as its text', () => {
    expect(plan('personal_sign', ['0x68656c6c6f', ADDRESS])).toEqual({ kind: 'sign-message', address: ADDRESS, message: new Uint8Array([0x68, 0x65, 0x6c, 0x6c, 0x6f]) })
    expect(plan('personal_sign', ['hello', ADDRESS])).toEqual({ kind: 'sign-message', address: ADDRESS, message: new TextEncoder().encode('hello') })
    expect(plan('personal_sign', ['0x', ADDRESS])).toEqual({ kind: 'sign-message', address: ADDRESS, message: new Uint8Array() })
    // Not valid hex, so it is text.
    expect(plan('personal_sign', ['0xzz', ADDRESS])).toMatchObject({ message: new TextEncoder().encode('0xzz') })
  })

  it('keeps the address as the page wrote it, for the caller to hold against the address the origin was given', () => {
    expect(plan('personal_sign', ['hi', ADDRESS.toLowerCase()])).toMatchObject({ address: ADDRESS.toLowerCase() })
  })

  it('refuses the wrong count, a non-string message, a message over the signer\'s bound and a bad address with -32602', () => {
    for (const params of [undefined, [], ['hi'], ['hi', ADDRESS, 'x', 'y'], [7, ADDRESS], [null, ADDRESS], ['hi', 'not an address'], ['hi', ADDRESS.slice(0, 41)], ['x'.repeat(65_537), ADDRESS], { 0: 'hi' }]) {
      expect(refusal('personal_sign', params).code).toBe(-32602)
    }
    expect(plan('personal_sign', ['x'.repeat(65_536), ADDRESS])).toMatchObject({ kind: 'sign-message' })
  })
})

describe('eth_signTypedData_v4', () => {
  const typed = { types: { EIP712Domain: [{ name: 'name', type: 'string' }], Mail: [{ name: 'to', type: 'string' }] }, primaryType: 'Mail', domain: { name: 'x' }, message: { to: 'bob' } }

  it('hands the signer the typed data as its JSON text, whether the page sent an object or the text', () => {
    expect(plan('eth_signTypedData_v4', [ADDRESS, typed])).toEqual({ kind: 'sign-typed', address: ADDRESS, typedData: JSON.stringify(typed) })
    expect(plan('eth_signTypedData_v4', [ADDRESS, JSON.stringify(typed)])).toEqual({ kind: 'sign-typed', address: ADDRESS, typedData: JSON.stringify(typed) })
  })

  it('refuses a missing address, an array, an empty or over-long text and a value JSON cannot hold with -32602', () => {
    const cyclic: Record<string, unknown> = {}
    cyclic['self'] = cyclic
    for (const params of [undefined, [ADDRESS], [typed, ADDRESS], [ADDRESS, []], [ADDRESS, ''], [ADDRESS, 'x'.repeat(65_537)], [ADDRESS, cyclic], [ADDRESS, 4], [ADDRESS, null]]) {
      expect(refusal('eth_signTypedData_v4', params).code).toBe(-32602)
    }
  })
})

describe('eth_sendTransaction', () => {
  it('turns hexadecimal gas, nonce and chain into integers, keeps the amounts as hexadecimal quantities and the data as bytes', () => {
    const planned = plan('eth_sendTransaction', [{ from: ADDRESS, to: OTHER, value: '0xde0b6b3a7640000', gas: '0x5208', nonce: '0x7', chainId: '0x1', maxFeePerGas: '0x77359400', maxPriorityFeePerGas: '0x3b9aca00', data: '0xa9059cbb' }])
    expect(planned).toEqual({
      kind: 'send',
      from: ADDRESS,
      transaction: { to: OTHER, value: '0xde0b6b3a7640000', gas: 21000, nonce: 7, chainId: 1, maxFeePerGas: '0x77359400', maxPriorityFeePerGas: '0x3b9aca00', data: new Uint8Array([0xa9, 0x05, 0x9c, 0xbb]) }
    })
  })

  it('leaves from undefined when the page named none, and drops it from the signable transaction', () => {
    const planned = plan('eth_sendTransaction', [{ to: OTHER, value: '0x1' }])
    expect(planned).toEqual({ kind: 'send', from: undefined, transaction: { to: OTHER, value: '0x1' } })
  })

  it('accepts input for data, gasLimit for gas and a type that says legacy or fee market', () => {
    expect(plan('eth_sendTransaction', [{ to: OTHER, input: '0x01', gasLimit: '0x10', type: '0x2' }])).toMatchObject({ transaction: { data: new Uint8Array([1]), gas: 16 } })
    expect(plan('eth_sendTransaction', [{ to: OTHER, type: '0x0', gasPrice: '0x1', accessList: [] }])).toMatchObject({ transaction: { gasPrice: '0x1' } })
  })

  it('treats null and an empty data as absent, so a contract creation names no `to`', () => {
    expect(plan('eth_sendTransaction', [{ to: null, from: null, data: '0x' }])).toEqual({ kind: 'send', from: undefined, transaction: {} })
  })

  it('refuses a transaction the Crypto could not read, with -32602', () => {
    const bad: unknown[] = [
      undefined, [], [null], [[]], ['0x'], [{ to: OTHER }, {}],
      [{ to: 'vitalik.eth' }], [{ from: 'x' }], [{ to: OTHER, value: '1' }], [{ to: OTHER, value: '0x' }], [{ to: OTHER, value: 1 }],
      [{ to: OTHER, gas: 21000 }], [{ to: OTHER, gas: '0x' + 'f'.repeat(20) }], [{ to: OTHER, gas: '0x1', gasLimit: '0x1' }],
      [{ to: OTHER, nonce: '-1' }], [{ to: OTHER, data: '0xabc' }], [{ to: OTHER, data: 'abcd' }], [{ to: OTHER, data: '0x01', input: '0x02' }],
      [{ to: OTHER, data: '0x' + '00'.repeat(65_537) }], [{ to: OTHER, type: '0x3' }], [{ to: OTHER, accessList: [{ address: OTHER }] }], [{ to: OTHER, authorizationList: [] }],
      [{ to: OTHER, surprise: true }], [{ to: OTHER, '__proto__x': 1 }]
    ]
    for (const params of bad) expect(refusal('eth_sendTransaction', params).code, JSON.stringify(params)?.slice(0, 80)).toBe(-32602)
  })
})

describe('helpers', () => {
  it('compares addresses without case and recognises only 20 bytes of hex', () => {
    expect(sameAddress(ADDRESS, ADDRESS.toLowerCase())).toBe(true)
    expect(sameAddress(ADDRESS, OTHER)).toBe(false)
    expect(isAddress(ADDRESS)).toBe(true)
    for (const value of ['0x', ADDRESS + '0', ADDRESS.replace('0x', ''), 5, null]) expect(isAddress(value)).toBe(false)
  })

  it('writes bytes as lower-case hex with a 0x prefix', () => {
    expect(hexOfBytes(new Uint8Array([0, 15, 255]))).toBe('0x000fff')
    expect(hexOfBytes(new Uint8Array())).toBe('0x')
  })

  it('maps the browser\'s refusals to the errors a dApp branches on', () => {
    expect(errorOfOrivon('denied').code).toBe(4001)
    expect(errorOfOrivon('closed').code).toBe(4001)
    expect(errorOfOrivon('invalid').code).toBe(-32602)
    expect(errorOfOrivon('unavailable').code).toBe(4900)
    expect(errorOfOrivon('limit').code).toBe(-32005)
    expect(errorOfOrivon('timeout').code).toBe(-32603)
    expect(errorOfOrivon('anything else').code).toBe(-32603)
  })

  it('names a transaction the network refused with EIP-1474\'s -32003, which is no invalid parameter', () => {
    expect(transactionRejected()).toMatchObject({ code: -32003, message: 'Transaction rejected.' })
    expect(transactionRejected('its fee is too low')).toMatchObject({ code: -32003, message: 'Transaction rejected: its fee is too low.' })
  })
})

const HASH = `0x${'ab'.repeat(32)}`

describe('the reads a connected page makes', () => {
  it('maps each JSON-RPC read to the function of the module that serves it, with the arguments in the module\'s form', () => {
    expect(plan('eth_blockNumber')).toEqual({ kind: 'read', fn: 'blockNumber', args: [], shape: 'quantity' })
    expect(plan('eth_blockNumber', [])).toEqual({ kind: 'read', fn: 'blockNumber', args: [], shape: 'quantity' })
    expect(plan('eth_gasPrice')).toEqual({ kind: 'read', fn: 'gasPrice', args: [], shape: 'text' })
    expect(plan('eth_maxPriorityFeePerGas')).toEqual({ kind: 'read', fn: 'maxPriorityFeePerGas', args: [], shape: 'text' })
    expect(plan('eth_getBalance', [ADDRESS, 'latest'])).toEqual({ kind: 'read', fn: 'getBalance', args: [ADDRESS, 'latest'], shape: 'text' })
    expect(plan('eth_getBalance', [ADDRESS])).toEqual({ kind: 'read', fn: 'getBalance', args: [ADDRESS], shape: 'text' })
    expect(plan('eth_getTransactionCount', [ADDRESS, '0x10'])).toEqual({ kind: 'read', fn: 'getTransactionCount', args: [ADDRESS, '0x10'], shape: 'quantity' })
    expect(plan('eth_getCode', [ADDRESS, 'finalized'])).toEqual({ kind: 'read', fn: 'getCode', args: [ADDRESS, 'finalized'], shape: 'bytes' })
    expect(plan('eth_getTransactionReceipt', [HASH])).toEqual({ kind: 'read', fn: 'getTransactionReceipt', args: [HASH], shape: 'receipt' })
    expect(plan('eth_getTransactionByHash', [HASH])).toEqual({ kind: 'read', fn: 'getTransaction', args: [HASH], shape: 'transaction' })
    expect(plan('eth_getBlockByNumber', ['latest', false])).toEqual({ kind: 'read', fn: 'getBlock', args: ['latest'], shape: 'block' })
    expect(plan('eth_getBlockByNumber', ['0x1'])).toEqual({ kind: 'read', fn: 'getBlock', args: ['0x1'], shape: 'block' })
    expect(plan('eth_estimateGas', [{ from: ADDRESS, to: OTHER, value: '0x1' }])).toEqual({ kind: 'read', fn: 'estimateGas', args: [{ to: OTHER, value: '0x1', from: ADDRESS }], shape: 'quantity' })
  })

  it('reads a block as a tag, a number or a hash, `pending` as latest (a light client sees no mempool), `earliest` as 0, and an EIP-1898 object by what it names', () => {
    const block = (value: unknown): unknown => (plan('eth_getBalance', [ADDRESS, value]) as unknown as { args: unknown[] }).args[1]
    expect(block('safe')).toBe('safe')
    expect(block('pending')).toBe('latest')
    expect(block('earliest')).toBe('0x0')
    expect(block('0x0010')).toBe('0x10')
    expect(block(HASH)).toBe(HASH)
    expect(block({ blockNumber: '0x5' })).toBe('0x5')
    expect(block({ blockHash: HASH })).toBe(HASH)
    for (const bad of ['yesterday', '0x', 5, {}, { blockNumber: '0x1', blockHash: HASH }, ['latest'], null]) expect(refusal('eth_getBalance', [ADDRESS, bad]).code, JSON.stringify(bad)).toBe(-32602)
  })

  it('turns the transaction of eth_call into the module\'s object: data as bytes, gas as a number, the chainId it names carried apart for the caller to hold against the wallet\'s', () => {
    const planned = plan('eth_call', [{ to: OTHER, data: '0x11111111', gas: '0x5208', chainId: '0x1', type: '0x2' }, 'latest']) as unknown as { args: [Record<string, unknown>, string], chainId?: number }
    expect(planned.args[1]).toBe('latest')
    expect(planned.args[0]).toEqual({ to: OTHER, data: new Uint8Array([0x11, 0x11, 0x11, 0x11]), gas: 0x5208 })
    expect(planned.chainId).toBe(1)
    expect(plan('eth_call', [{ to: OTHER, chainId: '0xaa36a7' }])).toMatchObject({ kind: 'read', fn: 'call', chainId: SEPOLIA })
    expect(plan('eth_estimateGas', [{ to: OTHER, chainId: '0x89' }])).toMatchObject({ kind: 'read', fn: 'estimateGas', chainId: 137 })
    expect('chainId' in (plan('eth_call', [{ to: OTHER }]) as object), 'a transaction that names no chain carries none').toBe(false)
    expect(refusal('eth_call', [{ to: OTHER, chainId: 'one' }]).code).toBe(-32602)
    expect(refusal('eth_call', [{ to: OTHER, data: '0xzz' }]).code).toBe(-32602)
    expect(refusal('eth_call', [{ to: OTHER, extra: 1 }]).code).toBe(-32602)
    expect(refusal('eth_call', [{ to: OTHER }, 'latest', { [OTHER]: { balance: '0x1' } }]).code, 'a state override is not served').toBe(-32602)
  })

  it('maps a log filter to the module\'s: an address or a list, topics that are one hash or null, latest for a missing end', () => {
    expect(plan('eth_getLogs', [{ address: OTHER, topics: [HASH, null] }])).toEqual({ kind: 'read', fn: 'getLogs', args: [{ fromBlock: 'latest', toBlock: 'latest', address: [OTHER], topics: [HASH, null] }], shape: 'logs' })
    expect(plan('eth_getLogs', [{ fromBlock: '0x1', toBlock: '0x2', address: [OTHER, ADDRESS] }])).toMatchObject({ args: [{ fromBlock: '0x1', toBlock: '0x2', address: [OTHER, ADDRESS] }] })
    expect(plan('eth_getLogs', [{ topics: [[HASH, HASH], [HASH], []] }])).toMatchObject({ args: [{ topics: [null, HASH, null], topicChoices: [[HASH, HASH], [], []] }] })
    expect(plan('eth_getLogs', [{ blockHash: HASH }])).toEqual({ kind: 'read', fn: 'getLogs', args: [{ blockHash: HASH }], shape: 'logs' })
    expect(refusal('eth_getLogs', [{ blockHash: HASH, fromBlock: '0x1' }]).code).toBe(-32602)
    expect(refusal('eth_getLogs', [{ address: Array(33).fill(OTHER) }]).code).toBe(-32602)
    expect(refusal('eth_getLogs', [{ topics: [null, null, null, null, null] }]).code).toBe(-32602)
    expect(refusal('eth_getLogs', []).code).toBe(-32602)
  })

  it('maps eth_feeHistory within the module\'s bounds, and asks eth_getBlockByNumber for whole transactions only when the page does', () => {
    expect(plan('eth_feeHistory', ['0x4', 'latest', [25, 75]])).toEqual({ kind: 'read', fn: 'feeHistory', args: [4, 'latest', [25, 75]], shape: 'fee-history' })
    expect(plan('eth_feeHistory', [4, 'latest'])).toMatchObject({ args: [4, 'latest'] })
    for (const bad of [['0x0', 'latest'], ['0x401', 'latest'], ['0x4', 'latest', [101]], ['0x4', 'latest', Array(17).fill(1)], ['0x4']]) expect(refusal('eth_feeHistory', bad).code, JSON.stringify(bad)).toBe(-32602)
    expect(plan('eth_getBlockByNumber', ['latest', true])).toEqual({ kind: 'read', fn: 'getBlock', args: ['latest', { full: true }], shape: 'block' })
    expect(plan('eth_getBlockByNumber', ['latest', false])).toEqual({ kind: 'read', fn: 'getBlock', args: ['latest'], shape: 'block' })
    expect(refusal('eth_getBlockByNumber', ['latest', 'yes']).code).toBe(-32602)
    expect(refusal('eth_getBlockByNumber', ['latest', 1]).code).toBe(-32602)
  })

  it('refuses the wrong number of parameters, a malformed address and a malformed hash before anything is read', () => {
    expect(refusal('eth_blockNumber', [1]).code).toBe(-32602)
    expect(refusal('eth_getBalance', []).code).toBe(-32602)
    expect(refusal('eth_getBalance', ['0x12']).code).toBe(-32602)
    expect(refusal('eth_getBalance', [ADDRESS, 'latest', 'extra']).code).toBe(-32602)
    expect(refusal('eth_getTransactionReceipt', ['0x12']).code).toBe(-32602)
    expect(refusal('eth_getTransactionByHash', {}).code).toBe(-32602)
  })
})

describe('what a read answers', () => {
  it('writes counts and numbers as hexadecimal quantities and bytes as hexadecimal data', () => {
    expect(readResult('quantity', 256)).toBe('0x100')
    expect(readResult('quantity', 0)).toBe('0x0')
    expect(readResult('text', '0xde0b6b3a7640000')).toBe('0xde0b6b3a7640000')
    expect(readResult('bytes', new Uint8Array([0x60, 0x01]))).toBe('0x6001')
    for (const bad of [-1, 1.5, '0x1', null, Number.MAX_SAFE_INTEGER + 1]) expect(() => readResult('quantity', bad)).toThrow(ProviderRpcError)
    expect(() => readResult('bytes', '0x6001')).toThrow(ProviderRpcError)
  })

  it('answers the return data of a call, and a revert as the error a node gives with the data a library decodes it from', () => {
    expect(readResult('call', { data: new Uint8Array([7]), revert: null, offchainLookup: null })).toBe('0x07')
    let thrown: unknown
    try { readResult('call', { data: null, revert: new Uint8Array([0x08, 0xc3, 0x79, 0xa0]), offchainLookup: null }) } catch (error) { thrown = error }
    expect(thrown).toMatchObject({ code: 3, message: 'execution reverted', data: '0x08c379a0' })
    expect(() => readResult('call', { data: null, revert: null, offchainLookup: new Uint8Array([1]) })).toThrow(ProviderRpcError)
  })

  it('writes a block with what the node gave and nothing else, a transaction with its null block while pending, and a missing one as null', () => {
    const block = readResult('block', { number: 256, hash: HASH, parentHash: HASH, timestamp: 1700000000, gasLimit: 30000000, gasUsed: 21000, baseFeePerGas: null, miner: OTHER, transactions: [HASH] })
    expect(block).toEqual({ number: '0x100', hash: HASH, parentHash: HASH, timestamp: '0x6553f100', gasLimit: '0x1c9c380', gasUsed: '0x5208', miner: OTHER, transactions: [HASH] })
    expect(readResult('block', { number: 1, hash: HASH, parentHash: HASH, timestamp: 1, gasLimit: 1, gasUsed: 1, baseFeePerGas: '0x7', miner: OTHER, transactions: [] })).toMatchObject({ baseFeePerGas: '0x7' })
    expect(readResult('block', null)).toBeNull()
    expect(readResult('transaction', null)).toBeNull()
    expect(readResult('receipt', null)).toBeNull()
    const pending = readResult('transaction', { hash: HASH, blockHash: null, blockNumber: null, from: ADDRESS, to: null, nonce: 3, value: '0x1', gas: 21000, gasPrice: null, maxFeePerGas: '0x9', maxPriorityFeePerGas: '0x1', input: new Uint8Array(), type: 2 })
    expect(pending).toEqual({ hash: HASH, blockHash: null, blockNumber: null, transactionIndex: null, from: ADDRESS, to: null, nonce: '0x3', value: '0x1', gas: '0x5208', maxFeePerGas: '0x9', maxPriorityFeePerGas: '0x1', input: '0x', type: '0x2' })
  })

  it('writes a receipt and its logs, a fee history, and refuses an answer that is not the shape the module defines', () => {
    const log = { address: OTHER, topics: [HASH], data: new Uint8Array([1]), blockNumber: 16, transactionHash: HASH, logIndex: 0, removed: false }
    expect(readResult('receipt', { transactionHash: HASH, blockHash: HASH, blockNumber: 16, status: 1, gasUsed: 21000, effectiveGasPrice: '0x3b9aca00', contractAddress: null, logs: [log] }))
      .toEqual({ transactionHash: HASH, blockHash: HASH, blockNumber: '0x10', status: '0x1', gasUsed: '0x5208', effectiveGasPrice: '0x3b9aca00', contractAddress: null, logs: [{ address: OTHER, topics: [HASH], data: '0x01', blockNumber: '0x10', transactionHash: HASH, logIndex: '0x0', removed: false }] })
    expect(readResult('logs', [log])).toHaveLength(1)
    expect(readResult('fee-history', { oldestBlock: 255, baseFeePerGas: ['0x1', '0x2'], gasUsedRatio: [0.5], reward: [['0x1']] })).toEqual({ oldestBlock: '0xff', baseFeePerGas: ['0x1', '0x2'], gasUsedRatio: [0.5], reward: [['0x1']] })
    expect(readResult('fee-history', { oldestBlock: 1, baseFeePerGas: [], gasUsedRatio: [], reward: null })).not.toHaveProperty('reward')
    expect(() => readResult('logs', 'not a list')).toThrow(ProviderRpcError)
    expect(() => readResult('receipt', { transactionHash: 5 })).toThrow(ProviderRpcError)
  })

  it('compares account lists by their order as well as their members', () => {
    expect(sameAccounts([ADDRESS], [ADDRESS])).toBe(true)
    expect(sameAccounts([], [])).toBe(true)
    expect(sameAccounts([ADDRESS], [])).toBe(false)
    expect(sameAccounts([ADDRESS, OTHER], [OTHER, ADDRESS])).toBe(false)
  })
})
