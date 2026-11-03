import { describe, expect, it } from 'vitest'
import { errorOfOrivon, hexOfBytes, isAddress, MAINNET, permissionsOf, planRequest, ProviderRpcError, sameAddress } from '../eip1193.js'
import type { EthereumPlan } from '../eip1193.js'

const ADDRESS = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'
const OTHER = '0x1111111111111111111111111111111111111111'

function refusal (method: string, params?: unknown): ProviderRpcError {
  try {
    planRequest({ method, ...(params === undefined ? {} : { params }) })
  } catch (error) {
    expect(error).toBeInstanceOf(ProviderRpcError)
    return error as ProviderRpcError
  }
  throw new Error(`${method} was planned`)
}

const plan = (method: string, params?: unknown): EthereumPlan => planRequest({ method, ...(params === undefined ? {} : { params }) })

describe('the answers that need no grant and no call', () => {
  it('answers eth_chainId in hex and net_version in decimal for Ethereum mainnet', () => {
    expect(MAINNET).toBe(1)
    expect(plan('eth_chainId')).toEqual({ kind: 'value', value: '0x1' })
    expect(plan('net_version')).toEqual({ kind: 'value', value: '1' })
  })

  it('switches to mainnet with null and answers 4902 for every other chain', () => {
    expect(plan('wallet_switchEthereumChain', [{ chainId: '0x1' }])).toEqual({ kind: 'value', value: null })
    expect(plan('wallet_switchEthereumChain', [{ chainId: '0x1' }])).toEqual({ kind: 'value', value: null })
    for (const chainId of ['0x89', '0xaa36a7', '0x88bb0']) expect(refusal('wallet_switchEthereumChain', [{ chainId }]).code).toBe(4902)
  })

  it('serves another chain only when the caller names it among the chains it can serve', () => {
    expect(planRequest({ method: 'wallet_switchEthereumChain', params: [{ chainId: '0xaa36a7' }] }, [1, 11155111])).toEqual({ kind: 'value', value: null })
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
    expect(refusal('wallet_requestPermissions', [{ eth_accounts: {}, snap_dialog: {} }]).code).toBe(4200)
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

describe('the methods the shim names and will not serve', () => {
  it('answers 4200 for eth_sign, eth_signTransaction, wallet_addEthereumChain, wallet_watchAsset and eth_subscribe', () => {
    for (const method of ['eth_sign', 'eth_signTransaction', 'wallet_addEthereumChain', 'wallet_watchAsset', 'eth_subscribe']) {
      expect(refusal(method, []).code, method).toBe(4200)
    }
  })

  it('answers -32601 for a method it does not know, and for the reads that belong to a connected provider', () => {
    for (const method of ['eth_blockNumber', 'eth_getBalance', 'web3_clientVersion', 'eth_signTypedData_v3', 'nonsense', '']) expect(refusal(method).code, method).toBe(-32601)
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
    for (const params of [undefined, [], ['hi'], ['hi', ADDRESS, 'x'], [7, ADDRESS], [null, ADDRESS], ['hi', 'not an address'], ['hi', ADDRESS.slice(0, 41)], ['x'.repeat(65_537), ADDRESS], { 0: 'hi' }]) {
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
      [{ to: OTHER, data: '0x' + '00'.repeat(65_537) }], [{ to: OTHER, type: '0x1' }], [{ to: OTHER, accessList: [{ address: OTHER, storageKeys: [] }] }],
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
})
