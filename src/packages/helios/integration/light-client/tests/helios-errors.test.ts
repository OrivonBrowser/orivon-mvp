import { describe, expect, it } from 'vitest'
import { ResolutionError } from '../../../../../protocols/resolution/records.js'
import { bootstrapFetchFailed, bootstrapMissing, clockBehind, heliosError, notYetInABlock, outOfSync, syncWords } from '../helios-errors.js'

describe('heliosError', () => {
  it("turns a revert into the shape viem reads revert data from, so OffchainLookup is seen", () => {
    const mapped = heliosError(new Error('execution reverted: 556f1830000000000000000000000000EEEE')) as { code?: number, data?: string }
    expect(mapped.code).toBe(3)
    expect(mapped.data).toBe('0x556f1830000000000000000000000000eeee')
  })

  it('reads the revert as Helios words it, with its own "Error: " prefix', () => {
    expect((heliosError(new Error('Error: execution reverted: 0xabcd')) as { data?: string }).data).toBe('0xabcd')
  })

  it('never reads revert data out of RPC error text quoted inside another message', () => {
    const quoted = new Error('rpc error on method: eth_call, message: execution reverted: abcd')
    expect(heliosError(quoted)).toBe(quoted)
  })

  it('turns a revert with no data into empty revert data', () => {
    expect((heliosError(new Error('execution reverted: ')) as { data?: string }).data).toBe('0x')
  })

  it('reads a failed proof as a lie, never as an outage', () => {
    const mapped = heliosError(new Error('evm error: "invalid storage proof for address: 0xeEeE, slot: 0x3608"'))
    expect(mapped).toBeInstanceOf(ResolutionError)
    expect((mapped as ResolutionError).failure).toBe('unverifiable')
  })

  it('reads falling behind the chain as not synced', () => {
    expect((heliosError(new Error('out of sync: 67 seconds behind')) as ResolutionError).failure).toBe('not-synced')
  })

  it('passes anything else through unchanged', () => {
    const original = new Error('error sending request')
    expect(heliosError(original)).toBe(original)
  })
})

describe('clockBehind', () => {
  it("recognises Helios's refusal of an update from a slot this computer's clock has not reached", () => {
    for (const text of ['sync failed: invalid timestamp', 'Error: sync failed: invalid timestamp', 'invalid timestamp']) expect(clockBehind(new Error(text))).toBe(true)
    expect(clockBehind('sync failed: invalid timestamp')).toBe(true)
  })

  it('never reads a clock problem out of text quoted inside another message', () => {
    expect(clockBehind(new Error('rpc error: invalid timestamp in params'))).toBe(false)
    expect(clockBehind(new Error('sync failed: insufficient participation'))).toBe(false)
  })
})

describe('outOfSync', () => {
  it("reads the seconds out of Helios's refusal of a head older than a head may be, in the spellings it comes in", () => {
    for (const text of ['out of sync: 109 seconds behind', 'Error: out of sync: 109 seconds behind', 'Error: sync failed: out of sync: 109 seconds behind']) expect(outOfSync(new Error(text))).toBe(109)
    expect(outOfSync('out of sync: 61 seconds behind')).toBe(61)
  })

  it('never reads it out of text quoted inside another message, or from another failure', () => {
    expect(outOfSync(new Error('rpc error: out of sync: 109 seconds behind, retry'))).toBeUndefined()
    expect(outOfSync(new Error('invalid timestamp'))).toBeUndefined()
    expect(outOfSync(new Error('out of sync'))).toBeUndefined()
    expect(outOfSync(new Error(''))).toBeUndefined()
  })
})

describe('bootstrapMissing', () => {
  it('recognises Helios failing on a 404 of the consensus server\'s bootstrap, in either of its spellings', () => {
    expect(bootstrapMissing(new Error('could not fetch bootstrap: rpc error on method: bootstrap, message: status: 404, message: NOT_FOUND: Sync committee branch for block root 0xab not found'))).toBe(true)
    expect(bootstrapMissing('could not fetch bootstrap: rpc error on method: bootstrap, message: status: 404, message: not found')).toBe(true)
  })

  it.each([
    ['a request that failed', 'could not fetch bootstrap: rpc error on method: bootstrap, message: error sending request'],
    ['a server error', 'could not fetch bootstrap: rpc error on method: bootstrap, message: status: 503, message: unavailable'],
    ['a 404 of another request', 'could not fetch finality update: rpc error on method: finality_update, message: status: 404, message: not found'],
    ['the clock', 'invalid timestamp'],
    ['nothing', '']
  ])('does not take %s for it', (_name, text) => {
    expect(bootstrapMissing(new Error(text))).toBe(false)
  })
})

describe('bootstrapFetchFailed', () => {
  it.each([
    ['a 404', 'could not fetch bootstrap: rpc error on method: bootstrap, message: status: 404, message: not found'],
    ['a request that failed', 'could not fetch bootstrap: rpc error on method: bootstrap, message: error sending request'],
    ['a server error', 'sync failed: could not fetch bootstrap: status: 503']
  ])('recognises Helios failing to get the bootstrap from the consensus server: %s', (_name, text) => {
    expect(bootstrapFetchFailed(new Error(text))).toBe(true)
    expect(bootstrapFetchFailed(text)).toBe(true)
  })

  it.each([
    ['another request of the consensus server', 'could not fetch finality update: rpc error on method: finality_update, message: status: 404'],
    ['the clock', 'invalid timestamp'],
    ['the execution server', 'error sending request for url (https://rpc.example/): status 429'],
    ['nothing', '']
  ])('does not take %s for it', (_name, text) => {
    expect(bootstrapFetchFailed(new Error(text))).toBe(false)
  })
})

describe('syncWords', () => {
  it('says the client is starting before it has begun to sync', () => {
    expect(syncWords('starting')).toBe('Starting Helios, the Ethereum light client')
  })

  it('says it is syncing, claims no progress, and counts no seconds that the screen would show frozen', () => {
    expect(syncWords('syncing')).toBe('Helios is syncing with the Ethereum network')
  })
})

describe('notYetInABlock', () => {
  it.each([
    ['a receipt no server has for the hash', 'receipt not found'],
    ['a transaction no block holds yet', 'Error: block not found'],
    ['a block one past the newest Helios has proved', 'Error: block 26538266 is outside EIP-2935 ring buffer range (latest: 26538265, buffer size: 8191)'],
    ['a block several past it', 'block 26538270 is outside EIP-2935 ring buffer range (latest: 26538265, buffer size: 8191)'],
    ['the newest block itself', 'block 26538265 is outside EIP-2935 ring buffer range (latest: 26538265, buffer size: 8191)']
  ])('takes %s for one that a later read gives', (_name, text) => {
    expect(notYetInABlock(text)).toBe(true)
  })

  it.each([
    ['a block older than the history Helios keeps', 'Error: block 26529985 is outside EIP-2935 ring buffer range (latest: 26538284, buffer size: 8191)'],
    ['a block the history of the newest still holds, were Helios to refuse it', 'block 26538264 is outside EIP-2935 ring buffer range (latest: 26538265, buffer size: 8191)'],
    ['a proof that failed', 'evm error: "invalid storage proof for address: 0xeEeE, slot: 0x3608"'],
    ['a server\'s own words quoting one', 'rpc error on method: eth_getTransactionReceipt, message: receipt not found'],
    ['a client that is not synced', 'Helios is still syncing; reload in a moment'],
    ['nothing', '']
  ])('does not take %s for it', (_name, text) => {
    expect(notYetInABlock(text)).toBe(false)
  })
})
