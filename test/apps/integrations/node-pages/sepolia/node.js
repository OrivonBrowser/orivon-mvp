// A Sepolia node that is a page: it answers `SEPOLIA_NET_0_1`, a code only the browser's own calls reach. The block number and a broadcast go to the
// service at `NODE_CONFIG.rpc` over the node's own connection, so a spec sees what reached it and under which name; every other reading is a fixed value.
// It refuses what the standard's tests ask it to refuse, a transaction of one byte or none among them, and sends nothing for it.
const ZERO_HASH = `0x${'00'.repeat(32)}`
const refuse = (code, message) => Object.assign(new Error(message), { code })

const service = async (method, params, signal) => {
  let response
  try {
    response = await fetch(window.NODE_CONFIG.rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal })
  } catch {
    throw refuse('unavailable', 'the service did not answer')
  }
  if (!response.ok) throw refuse('unavailable', `the service answered ${String(response.status)}`)
  return (await response.json()).result
}

window.orivonIntegration.provide('SEPOLIA_NET_0_1', {
  chainId: () => 11155111,
  blockNumber: async (context) => Number(await service('eth_blockNumber', [], context.signal)),
  getBalance: (_context, address) => {
    if (!/^0x[0-9a-fA-F]{40}$/.test(address)) throw refuse('invalid', 'not an address')
    return '0x2a'
  },
  getTransactionCount: () => 0,
  getCode: () => new Uint8Array(),
  getStorageAt: () => new Uint8Array(32),
  call: (_context, transaction) => {
    if (transaction.value !== undefined && !/^0x(?:0|[1-9a-f][0-9a-f]*)$/i.test(transaction.value)) throw refuse('invalid', 'not a quantity')
    return { data: new Uint8Array(), revert: null, offchainLookup: null }
  },
  estimateGas: () => 21000,
  gasPrice: () => '0x1',
  maxPriorityFeePerGas: () => '0x1',
  feeHistory: () => ({ oldestBlock: 1, baseFeePerGas: ['0x1', '0x1'], gasUsedRatio: [0.5] }),
  getBlock: () => null,
  getTransaction: () => null,
  getTransactionReceipt: () => null,
  getLogs: (_context, filter) => {
    if (Number(filter.toBlock) - Number(filter.fromBlock) > 1000) throw refuse('limit', 'too wide a range')
    return []
  },
  getProof: (_context, address) => ({ address, balance: '0x0', nonce: 0, codeHash: ZERO_HASH, storageHash: ZERO_HASH, accountProof: [], storageProof: [] }),
  sendRawTransaction: async (context, raw) => {
    if (!(raw instanceof Uint8Array) || raw.length < 2) throw refuse('invalid', 'no transaction')
    return await service('eth_sendRawTransaction', [`0x${Array.from(raw, (byte) => byte.toString(16).padStart(2, '0')).join('')}`], context.signal)
  }
})
