import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { canonicalJson } from '../canonical-json.js'
import { runConformance } from '../conformance.js'
import { effectiveRisk } from '../floors.js'
import { parseStandardCode } from '../../broker/policy/standard-code.js'
import { createOfficialRegistry, OFFICIAL_MODULE_SHA256, OFFICIAL_MODULES } from '../official/index.js'
import { validateModule } from '../validate-module.js'

const DIRECTORY = join(import.meta.dirname, '../official')
const files = readdirSync(DIRECTORY).filter((name) => name.endsWith('.json')).sort()
const registry = createOfficialRegistry()
const byCode = (code: string) => OFFICIAL_MODULES.find((module) => module.code === code)

describe('the official modules', () => {
  it('are one JSON file each, named after their code, and all of them are in the index', () => {
    const named = files.map((name) => name.replace(/\.json$/, '').toUpperCase().replaceAll('-', '_'))
    expect([...named].sort()).toEqual(OFFICIAL_MODULES.map((module) => module.code).sort())
    expect(OFFICIAL_MODULES.map((module) => parseStandardCode(module.code)?.definer)).toEqual(OFFICIAL_MODULES.map(() => undefined))
  })

  it('every one validates, with no problem named', () => {
    for (const module of OFFICIAL_MODULES) {
      const result = validateModule(module)
      expect(result.ok ? [] : result.errors, module.code).toEqual([])
    }
  })

  it('every file is pinned by the hash of its canonical JSON', () => {
    const actual = Object.fromEntries(files.map((name) => {
      const parsed = JSON.parse(readFileSync(join(DIRECTORY, name), 'utf8')) as { code: string }
      return [parsed.code, createHash('sha256').update(canonicalJson(parsed)).digest('hex')]
    }))
    // An edited module fails here with its new hash: re-pin the line in official/index.ts.
    expect(OFFICIAL_MODULE_SHA256).toEqual(actual)
  })

  it('no official module is defined in TypeScript: src/standards/official/ is the only home', () => {
    const source = join(import.meta.dirname, '../..')
    const strays = (readdirSync(source, { recursive: true }) as string[]).filter((entry) => /\.module\.ts$/.test(entry))
    expect(strays).toEqual([])
  })

  it('the Web3 Score module speaks of the providers the person has on, not a chosen one', () => {
    expect(canonicalJson(byCode('WEB3_SCORE_0_1'))).not.toMatch(/\bchose(n)?\b/)
  })

  it('canonical JSON does not depend on key order or spacing', () => {
    expect(canonicalJson({ b: [1, { d: 2, c: 'x' }], a: null })).toBe('{"a":null,"b":[1,{"c":"x","d":2}]}')
  })

  it('the profiles of the network codes resolve to the read group only', () => {
    const sends = { ETH_NET_0_1_READONLY: 'sendRawTransaction', GNOSIS_NET_0_1_READONLY: 'sendRawTransaction', BTC_NET_0_1_READONLY: 'broadcastTransaction' }
    for (const [code, send] of Object.entries(sends)) {
      expect(registry.groupsFor(code), code).toEqual(['read'])
      expect(registry.functionsFor(code), code).not.toContain(send)
    }
    expect([...registry.groupsFor('ETH_NET_0_1')].sort()).toEqual(['broadcast', 'read'])
    expect([...registry.groupsFor('GNOSIS_NET_0_1')].sort()).toEqual(['broadcast', 'read'])
  })

  it('no group is shown below its section floor, and the write groups are not below the read ones', () => {
    for (const module of OFFICIAL_MODULES) {
      for (const [id, group] of Object.entries(module.groups)) {
        expect(registry.riskOf(module.code, id), `${module.code} ${id}`).toBe(effectiveRisk(group.risk, group.section))
      }
    }
    expect(registry.riskOf('IPFS_0_1', 'store')).toBe(4)
    expect(registry.riskOf('ETH_NET_0_1', 'broadcast')).toBe(4)
    expect(registry.riskOf('GNOSIS_NET_0_1', 'read')).toBe(2)
    expect(registry.riskOf('GNOSIS_NET_0_1', 'broadcast')).toBe(4)
    expect(registry.riskOf('WEB3_SCORE_0_1', 'read')).toBe(2)
    expect(registry.riskOf('CRYPTO_ACCESS_0_1', 'read')).toBe(1)
  })

  it('payments are asked of the browser itself: one core group in the payments section, one function, and no provider to answer it', () => {
    const module = byCode('PAY_0_1')
    expect(module?.kind).toBe('core')
    expect(Object.keys(module?.groups ?? {})).toEqual(['request'])
    expect(module?.groups['request']?.section).toBe('payments')
    expect(registry.isCoreAnswered('PAY_0_1')).toBe(true)
    expect(registry.functionsFor('PAY_0_1')).toEqual(['request'])
    expect(registry.groupsFor('PAY_0_1')).toEqual(['request'])
    expect(registry.checkCall('PAY_0_1', 'request', []).ok).toBe(true)
    expect(registry.checkCall('PAY_0_1', 'request', [1]).ok).toBe(false)
  })

  it('crypto access is answered by the core, and names are routed by the name asked', () => {
    expect(registry.isCoreAnswered('CRYPTO_ACCESS_0_1')).toBe(true)
    expect(registry.isCoreAnswered('NAMES_0_1')).toBe(false)
    expect(registry.keyOf('NAMES_0_1', 'resolve', ['bisq.eth'])).toEqual({ kind: 'namespace', value: 'bisq.eth' })
    expect(registry.keyOf('IPFS_0_1', 'get', ['bafy'])).toBeNull()
  })

  it('names the wait of each code in the words the status line completes', () => {
    expect(OFFICIAL_MODULES.map((module) => module.waitWords)).toEqual(expect.arrayContaining(['your Ethereum node', 'your name resolver', 'your Web3 Score provider']))
    for (const module of OFFICIAL_MODULES) expect(module.waitWords.startsWith('your '), module.code).toBe(true)
  })

  it('only the codes that sign or store a payload name a decoder, and each is a built-in one', () => {
    expect(OFFICIAL_MODULES.filter((module) => module.decoder !== undefined).map((module) => [module.code, module.decoder])).toEqual([
      ['IPFS_0_1', { kind: 'builtin', id: 'ipfs-store' }],
      ['IPFS_0_2', { kind: 'builtin', id: 'ipfs-store' }],
      ['SWARM_0_2', { kind: 'builtin', id: 'swarm-publish' }],
      ['NOSTR_0_1', { kind: 'builtin', id: 'nostr-0-1' }],
      ['ETH_0_1', { kind: 'builtin', id: 'eth-0-1' }],
      ['BTC_0_1', { kind: 'builtin', id: 'btc-0-1' }]
    ])
  })

  it('every vector is consistent: a vector that expects invalid or limit never needs the network', () => {
    for (const module of OFFICIAL_MODULES) {
      for (const vector of module.behaviour.vectors) {
        if (vector.expect.kind === 'error') expect(vector.live, `${module.code} ${vector.fn}`).toBeUndefined()
      }
    }
  })

  it('an implementation that refuses everything as invalid passes the vectors that expect invalid', async () => {
    for (const module of OFFICIAL_MODULES) {
      const report = await runConformance(module, async () => { throw Object.assign(new Error('refused'), { code: 'invalid' }) })
      // A vector of a function the browser answers is not run against an implementation: the runner skips it.
      const answeredByCore = (vector: { fn: string }): boolean => module.groups[module.functions[vector.fn]?.group ?? '']?.coreAnswered === true
      const expectingInvalid = module.behaviour.vectors.filter((vector) => vector.expect.kind === 'error' && vector.expect.code === 'invalid' && vector.live !== true && !answeredByCore(vector))
      const others = module.behaviour.vectors.filter((vector) => !expectingInvalid.includes(vector) && vector.live !== true && !answeredByCore(vector))
      if (module.coreAnswered === true) continue
      expect(report.passed, module.code).toBe(expectingInvalid.length)
      expect(report.failed.length, module.code).toBe(others.length)
    }
  })
})

describe('ETH_NET_0_1 call', () => {
  const check = (args: unknown[]) => registry.checkCall('ETH_NET_0_1', 'call', args)
  const transaction = { to: '0xeeeeeeee14d718c2b47d9923deab1335e144eeee', data: new Uint8Array([1, 2, 3]) }

  it('takes the block and the options as trailing arguments that may be left out', () => {
    expect(check([transaction]).ok).toBe(true)
    expect(check([transaction, 'latest']).ok).toBe(true)
    expect(check([transaction, undefined, { ccipRead: false }]).ok).toBe(true)
    expect(check([transaction, 'latest', {}]).ok).toBe(true)
  })

  it('refuses an option it does not define or of the wrong type', () => {
    expect(check([transaction, 'latest', { ccipRead: 'no' }]).ok).toBe(false)
    expect(check([transaction, 'latest', { ccipRead: false, follow: 4 }]).ok).toBe(false)
  })

  it('answers the final result, an ordinary revert or the offchain lookup as one result shape', () => {
    const answer = (value: unknown) => registry.checkResult('ETH_NET_0_1', 'call', value).ok
    expect(answer({ data: new Uint8Array([1]), revert: null, offchainLookup: null })).toBe(true)
    expect(answer({ data: null, revert: new Uint8Array(), offchainLookup: null })).toBe(true)
    expect(answer({ data: null, revert: null, offchainLookup: new Uint8Array(68) })).toBe(true)
    expect(answer({ data: null, revert: null })).toBe(false)
    // The type language cannot say "exactly one set": the shape check accepts none or two, and the router that answers a use call refuses them.
    expect(answer({ data: null, revert: null, offchainLookup: null })).toBe(true)
    expect(answer({ data: new Uint8Array([1]), revert: new Uint8Array(), offchainLookup: null })).toBe(true)
    expect(answer('offchain-lookup')).toBe(false)
  })

  it('has a live vector that follows an offchain lookup', () => {
    // The other vectors of call are about the form of an amount, which the shape check refuses before any provider is asked.
    const vectors = byCode('ETH_NET_0_1')?.behaviour.vectors.filter((vector) => vector.fn === 'call' && vector.expect.kind !== 'error') ?? []
    expect(vectors.map((vector) => vector.live)).toEqual([true])
  })
})

describe('ETH_NET_0_1 getLogs', () => {
  const filter = (extra: object) => registry.checkCall('ETH_NET_0_1', 'getLogs', [{ fromBlock: '0x1', toBlock: '0x2', ...extra }]).ok

  it('takes at most 32 addresses and 4 topics', () => {
    expect(filter({ address: Array.from({ length: 32 }, () => '0x' + '1'.repeat(40)), topics: [null, '0x' + '2'.repeat(64), null, null] })).toBe(true)
    expect(filter({ address: Array.from({ length: 33 }, () => '0x' + '1'.repeat(40)) })).toBe(false)
    expect(filter({ topics: [null, null, null, null, null] })).toBe(false)
  })

  it('refuses a range over 1024 blocks as a limit, in a vector no network is needed for', () => {
    const vector = byCode('ETH_NET_0_1')?.behaviour.vectors.find((entry) => entry.fn === 'getLogs')
    expect(vector).toMatchObject({ expect: { kind: 'error', code: 'limit' } })
    expect(vector?.live).toBeUndefined()
  })
})

describe('GNOSIS_NET_0_1', () => {
  const NINE = ['blockNumber', 'call', 'chainId', 'getBalance', 'getCode', 'getLogs', 'getTransactionCount', 'getTransactionReceipt', 'sendRawTransaction']
  const gnosis = byCode('GNOSIS_NET_0_1')
  const ethNet = byCode('ETH_NET_0_1')
  const check = (fn: string, args: unknown[]) => registry.checkCall('GNOSIS_NET_0_1', fn, args).ok
  const transaction = { to: '0xe91d153e0b41518a2ce8dd3d7944fa863463a97d', data: new Uint8Array([0x31, 0x3c, 0xe5, 0x67]) }

  it('is a network node in Gnosis words, with the read and broadcast groups of ETH_NET_0_1 at the same risks', () => {
    expect(gnosis).toMatchObject({ kind: 'network-node', title: 'Gnosis network', waitWords: 'your Gnosis node' })
    expect(gnosis?.profiles).toEqual({ READONLY: ['read'] })
    expect(Object.keys(gnosis?.groups ?? {}).sort()).toEqual(['broadcast', 'read'])
    for (const id of ['read', 'broadcast']) {
      expect(gnosis?.groups[id]).toMatchObject({ risk: ethNet?.groups[id]?.risk, section: ethNet?.groups[id]?.section })
      expect(gnosis?.groups[id]?.words, id).toMatch(/Gnosis/)
    }
    expect(JSON.stringify(gnosis)).not.toMatch(/Ethereum/)
  })

  it('defines the nine functions the Swarm node needs and no others, the broadcast one alone in its group', () => {
    expect(Object.keys(gnosis?.functions ?? {}).sort()).toEqual(NINE)
    expect([...registry.functionsFor('GNOSIS_NET_0_1', ['broadcast'])]).toEqual(['sendRawTransaction'])
    expect(registry.functionsFor('GNOSIS_NET_0_1_READONLY')).not.toContain('sendRawTransaction')
  })

  it('takes and answers every shared function as ETH_NET_0_1 does, with the same effects and deadlines', () => {
    for (const name of NINE.filter((each) => each !== 'call')) {
      expect(gnosis?.functions[name], name).toEqual(ethNet?.functions[name])
    }
    expect(gnosis?.functions['call']).toMatchObject({ group: 'read', effect: 'network', deadlineMs: ethNet?.functions['call']?.deadlineMs })
  })

  it('takes a call with the block left out, and no options: there is no offchain lookup to switch off', () => {
    expect(check('call', [transaction])).toBe(true)
    expect(check('call', [transaction, 'latest'])).toBe(true)
    expect(check('call', [transaction, 'latest', { ccipRead: false }])).toBe(false)
    expect(check('call', [])).toBe(false)
  })

  it('answers a call with the data or the revert, and has no offchainLookup', () => {
    const answer = (value: unknown) => registry.checkResult('GNOSIS_NET_0_1', 'call', value).ok
    expect(answer({ data: new Uint8Array([1]), revert: null })).toBe(true)
    expect(answer({ data: null, revert: new Uint8Array([8, 0xc3, 0x79, 0xa0]) })).toBe(true)
    expect(answer({ data: null, revert: null, offchainLookup: new Uint8Array(68) })).toBe(false)
    expect(answer({ data: null })).toBe(false)
  })

  it('refuses what ETH_NET_0_1 refuses of getLogs: at most 32 addresses, 4 topics and a range of 1024 blocks', () => {
    const filter = (extra: object) => check('getLogs', [{ fromBlock: '0x1', toBlock: '0x2', ...extra }])
    expect(filter({ address: Array.from({ length: 32 }, () => '0x' + '1'.repeat(40)), topics: [null, '0x' + '2'.repeat(64), null, null] })).toBe(true)
    expect(filter({ address: Array.from({ length: 33 }, () => '0x' + '1'.repeat(40)) })).toBe(false)
    expect(filter({ topics: [null, null, null, null, null] })).toBe(false)
    expect(gnosis?.behaviour.vectors.find((entry) => entry.fn === 'getLogs')).toMatchObject({ expect: { kind: 'error', code: 'limit' } })
    expect(gnosis?.behaviour.text).toMatch(/getLogs refuses a range over 1024 blocks with limit/)
  })

  it('keeps the chain id 100 in its text and in a live vector, and every vector that needs the chain live', () => {
    expect(gnosis?.behaviour.text).toMatch(/chainId answers 100/)
    expect(gnosis?.behaviour.vectors.find((entry) => entry.fn === 'chainId')).toEqual({ fn: 'chainId', args: [], expect: { kind: 'equals', value: 100 }, live: true })
    const live = gnosis?.behaviour.vectors.filter((entry) => entry.live === true).map((entry) => entry.fn).sort()
    expect(live).toEqual(['blockNumber', 'call', 'chainId', 'getTransactionReceipt'])
  })

  it('says what a verified node cannot prove: a list of logs is not complete, and a block older than 8191 blocks may answer unavailable', () => {
    expect(gnosis?.behaviour.text).toMatch(/not that the list is complete, so a balance that matters is read with call \(balanceOf\), not summed from logs/)
    expect(gnosis?.behaviour.text).toMatch(/a block older than 8191 blocks \(about 11\.4 hours at 5-second slots\) cannot be proven, so a read at such a block may answer unavailable/)
  })

  it('is answered by a provider, never by the core, and is not the browser\'s alone', () => {
    expect(registry.isBrowserOnly('GNOSIS_NET_0_1')).toBe(false)
    expect(registry.isCoreAnswered('GNOSIS_NET_0_1')).toBe(false)
  })
})

describe('THORNODE_NET_0_1', () => {
  const pair = { fromAsset: 'BTC.BTC', toAsset: 'ETH.ETH', amount: '1000000' }
  const check = (fn: string, args: unknown[]) => registry.checkCall('THORNODE_NET_0_1', fn, args).ok

  it('is the browser\'s own: a page\'s ask for it is an ask for a code nothing defines, and neither group is a page\'s', () => {
    expect(registry.isBrowserOnly('THORNODE_NET_0_1')).toBe(true)
    for (const group of registry.groupsFor('THORNODE_NET_0_1')) expect(registry.isBrowserOnly('THORNODE_NET_0_1', group), group).toBe(true)
    expect(registry.isBrowserOnly('BTC_NET_0_1')).toBe(false)
  })

  it('keeps the quote and the status of the network apart, both reads at the floor of their section', () => {
    expect([...registry.groupsFor('THORNODE_NET_0_1')].sort()).toEqual(['quote', 'status'])
    expect([...registry.functionsFor('THORNODE_NET_0_1', ['quote'])]).toEqual(['quote'])
    expect([...registry.functionsFor('THORNODE_NET_0_1', ['status'])].sort()).toEqual(['depositStatus', 'inboundAddresses'])
    expect(registry.riskOf('THORNODE_NET_0_1', 'quote')).toBe(2)
    expect(registry.riskOf('THORNODE_NET_0_1', 'status')).toBe(2)
    expect(registry.needsConfirmation('THORNODE_NET_0_1', 'quote')).toBe(false)
  })

  it('takes a request of the pair and the amount, with a destination, a refund address and a tolerance left out, and nothing else', () => {
    expect(check('quote', [pair])).toBe(true)
    expect(check('quote', [{ ...pair, destination: '0x' + '1'.repeat(40), refundAddress: 'bc1q' + 'a'.repeat(30), toleranceBps: 100 }])).toBe(true)
    expect(check('quote', [{ fromAsset: 'BTC.BTC', toAsset: 'ETH.ETH' }])).toBe(false)
    expect(check('quote', [{ ...pair, memo: '=:ETH.ETH:0x1' }])).toBe(false)
    expect(check('quote', [{ ...pair, amount: 1000000 }])).toBe(false)
    expect(check('quote', [{ ...pair, amount: '1'.repeat(25) }])).toBe(false)
    expect(check('quote', [{ ...pair, toleranceBps: 10_001 }])).toBe(false)
    expect(check('quote', [])).toBe(false)
    expect(check('depositStatus', ['AB'.repeat(32)])).toBe(true)
    expect(check('depositStatus', ['A'.repeat(67)])).toBe(false)
    expect(check('inboundAddresses', [])).toBe(true)
  })

  it('holds an amount as a string, and answers a status or nothing', () => {
    const fees = { asset: 'ETH.ETH', affiliate: '0', outbound: '31000', liquidity: '6354', total: '37354', slippageBps: 2, totalBps: 12 }
    const quote = { expectedAmountOut: '5214000', fees, expiresAt: 1_800_000_900_000, inboundAddress: null, router: null, memo: null, dustThreshold: '10000', recommendedMinAmountIn: null, recommendedGasRate: null, gasRateUnits: null, inboundConfirmationSeconds: 600, outboundDelaySeconds: 0, totalSwapSeconds: 630 }
    expect(registry.checkResult('THORNODE_NET_0_1', 'quote', quote).ok).toBe(true)
    expect(registry.checkResult('THORNODE_NET_0_1', 'quote', { ...quote, expectedAmountOut: 5214000 }).ok).toBe(false)
    expect(registry.checkResult('THORNODE_NET_0_1', 'quote', { ...quote, extra: 1 }).ok).toBe(false)
    expect(registry.checkResult('THORNODE_NET_0_1', 'depositStatus', null).ok).toBe(true)
    expect(registry.checkResult('THORNODE_NET_0_1', 'depositStatus', { inboundObserved: true }).ok).toBe(false)
    expect(registry.checkResult('THORNODE_NET_0_1', 'inboundAddresses', []).ok).toBe(true)
  })
})

describe('BOLTZ_NET_0_1', () => {
  const key = '02' + '11'.repeat(32)
  const swap = { invoice: 'lnbc1p', refundPublicKey: key, pairHash: 'ab'.repeat(32) }
  const check = (fn: string, args: unknown[]) => registry.checkCall('BOLTZ_NET_0_1', fn, args).ok
  const leaf = { version: 192, output: 'a914' + '00'.repeat(20) + '88ac' }

  it('is the browser\'s own: a page\'s ask for it is an ask for a code nothing defines, and no group is a page\'s', () => {
    expect(registry.isBrowserOnly('BOLTZ_NET_0_1')).toBe(true)
    for (const group of registry.groupsFor('BOLTZ_NET_0_1')) expect(registry.isBrowserOnly('BOLTZ_NET_0_1', group), group).toBe(true)
  })

  it('keeps the fees, the making of a swap and its status apart, the one that puts data on a network a write', () => {
    expect([...registry.groupsFor('BOLTZ_NET_0_1')].sort()).toEqual(['quote', 'status', 'swap'])
    expect([...registry.functionsFor('BOLTZ_NET_0_1', ['quote'])]).toEqual(['pairs'])
    expect([...registry.functionsFor('BOLTZ_NET_0_1', ['swap'])]).toEqual(['createSubmarine'])
    expect([...registry.functionsFor('BOLTZ_NET_0_1', ['status'])]).toEqual(['swapStatus'])
    expect(registry.riskOf('BOLTZ_NET_0_1', 'quote')).toBe(2)
    expect(registry.riskOf('BOLTZ_NET_0_1', 'swap')).toBe(4)
    expect(registry.riskOf('BOLTZ_NET_0_1', 'status')).toBe(2)
  })

  it('takes the fees of the pair with nothing, a swap of exactly an invoice, a key and a hash, and a status of an id', () => {
    expect(check('pairs', [])).toBe(true)
    expect(check('pairs', [{ amount: '1' }])).toBe(false)
    expect(check('createSubmarine', [swap])).toBe(true)
    expect(check('createSubmarine', [{ ...swap, referralId: 'x' }])).toBe(false)
    expect(check('createSubmarine', [{ invoice: 'lnbc1p', refundPublicKey: key }])).toBe(false)
    expect(check('createSubmarine', [{ ...swap, invoice: 'l'.repeat(4097) }])).toBe(false)
    expect(check('swapStatus', ['abcdefghijkl'])).toBe(true)
    expect(check('swapStatus', ['a'.repeat(33)])).toBe(false)
    expect(check('swapStatus', [])).toBe(false)
  })

  it('holds an amount as a whole number of satoshis, and a status as a swap or nothing', () => {
    const pairs = { hash: 'ab'.repeat(32), minimalSats: 25_000, maximalSats: 25_000_000, feeMilliPercent: 100, minerFeeSats: 462 }
    expect(registry.checkResult('BOLTZ_NET_0_1', 'pairs', pairs).ok).toBe(true)
    expect(registry.checkResult('BOLTZ_NET_0_1', 'pairs', { ...pairs, feeMilliPercent: 0.1 }).ok).toBe(false)
    expect(registry.checkResult('BOLTZ_NET_0_1', 'pairs', { ...pairs, minerFeeSats: '462' }).ok).toBe(false)
    const created = { id: 'abcdefghijkl', bip21: 'bitcoin:bc1p' + 'q'.repeat(50) + '?amount=0.001', address: 'bc1p' + 'q'.repeat(50), swapTree: { claimLeaf: leaf, refundLeaf: leaf }, claimPublicKey: key, timeoutBlockHeight: 900_144, expectedAmount: 100_462 }
    expect(registry.checkResult('BOLTZ_NET_0_1', 'createSubmarine', created).ok).toBe(true)
    expect(registry.checkResult('BOLTZ_NET_0_1', 'createSubmarine', { ...created, expectedAmount: 0.001 }).ok).toBe(false)
    expect(registry.checkResult('BOLTZ_NET_0_1', 'swapStatus', null).ok).toBe(true)
    expect(registry.checkResult('BOLTZ_NET_0_1', 'swapStatus', { status: 'invoice.paid' }).ok).toBe(true)
    expect(registry.checkResult('BOLTZ_NET_0_1', 'swapStatus', {}).ok).toBe(false)
  })
})

describe('IPFS_0_1', () => {
  it('takes a file of 1 MiB to add, with the name left out, and no more', () => {
    expect(registry.checkCall('IPFS_0_1', 'add', [new Uint8Array(1_048_576)]).ok).toBe(true)
    expect(registry.checkCall('IPFS_0_1', 'add', [new Uint8Array(1_048_577)]).ok).toBe(false)
    expect(registry.checkCall('IPFS_0_1', 'add', [new Uint8Array(10), 'photo.png']).ok).toBe(true)
  })

  it('answers a file of 4 MiB', () => {
    expect(registry.checkResult('IPFS_0_1', 'get', new Uint8Array(4_194_304)).ok).toBe(true)
    expect(registry.checkResult('IPFS_0_1', 'get', new Uint8Array(4_194_305)).ok).toBe(false)
  })

  it('keeps add and pin behind the store group, away from a read-only grant', () => {
    expect([...registry.functionsFor('IPFS_0_1', ['read'])].sort()).toEqual(['get', 'stat'])
    expect([...registry.functionsFor('IPFS_0_1', ['store'])].sort()).toEqual(['add', 'pin', 'pins', 'unpin'])
    expect(registry.needsConfirmation('IPFS_0_1', 'add')).toBe(false)
  })
})

describe('IPFS_0_2', () => {
  it('holds every function of IPFS_0_1 in the same groups, and the three of an import in the store group', () => {
    expect([...registry.functionsFor('IPFS_0_2', ['read'])].sort()).toEqual(['get', 'stat'])
    expect([...registry.functionsFor('IPFS_0_2', ['store'])].sort()).toEqual(['add', 'importBegin', 'importChunk', 'importEnd', 'pin', 'pins', 'unpin'])
    expect(registry.riskOf('IPFS_0_2', 'store')).toBe(4)
    expect(registry.needsConfirmation('IPFS_0_2', 'importEnd')).toBe(false)
  })

  it('takes a chunk of 960 KiB and no more, and a CAR of 32 MiB declared and no more', () => {
    expect(registry.checkCall('IPFS_0_2', 'importChunk', ['folder', new Uint8Array(983_040)]).ok).toBe(true)
    expect(registry.checkCall('IPFS_0_2', 'importChunk', ['folder', new Uint8Array(983_041)]).ok).toBe(false)
    expect(registry.checkCall('IPFS_0_2', 'importBegin', ['folder', 33_554_432]).ok).toBe(true)
    expect(registry.checkCall('IPFS_0_2', 'importBegin', ['folder', 33_554_433]).ok).toBe(false)
    expect(registry.checkCall('IPFS_0_2', 'importBegin', ['folder', 0]).ok).toBe(false)
    expect(registry.checkCall('IPFS_0_2', 'importBegin', ['x'.repeat(65), 10]).ok).toBe(false)
  })

  it('answers the root and the bytes kept, and a chunk of one call is within what a call may carry with its id', () => {
    expect(registry.checkResult('IPFS_0_2', 'importEnd', { cid: 'bafy', bytes: 5 }).ok).toBe(true)
    expect(registry.checkResult('IPFS_0_2', 'importEnd', { cid: 'bafy' }).ok).toBe(false)
    expect(registry.checkResult('IPFS_0_2', 'importBegin', { chunkBytes: 983_040 }).ok).toBe(true)
    expect(registry.checkResult('IPFS_0_2', 'importChunk', { received: 33_554_432 }).ok).toBe(true)
  })

  it('keeps previewOpen in a group of its own that only the browser answers, at a low risk, so no installed provider can be given it', () => {
    expect([...registry.functionsFor('IPFS_0_2', ['preview'])]).toEqual(['previewOpen'])
    expect(registry.isCoreAnswered('IPFS_0_2', 'preview')).toBe(true)
    expect(registry.isCoreAnswered('IPFS_0_2', 'store')).toBe(false)
    expect(registry.isCoreAnswered('IPFS_0_2', 'read')).toBe(false)
    expect(registry.riskOf('IPFS_0_2', 'preview')).toBe(2)
    expect(registry.riskOf('IPFS_0_2', 'preview') as number).toBeLessThan(registry.riskOf('IPFS_0_2', 'store') as number)
  })

  it('opens a preview of a content id with no confirmation and answers a boolean', () => {
    expect(registry.needsConfirmation('IPFS_0_2', 'previewOpen')).toBe(false)
    expect(registry.checkCall('IPFS_0_2', 'previewOpen', ['bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi']).ok).toBe(true)
    expect(registry.checkCall('IPFS_0_2', 'previewOpen', []).ok).toBe(false)
    expect(registry.checkCall('IPFS_0_2', 'previewOpen', ['x'.repeat(201)]).ok).toBe(false)
    expect(registry.checkResult('IPFS_0_2', 'previewOpen', true).ok).toBe(true)
    expect(registry.checkResult('IPFS_0_2', 'previewOpen', { opened: true }).ok).toBe(false)
  })
})

describe('IPFS_0_2 publishing', () => {
  const cid = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'

  it('holds the announce and the name in two groups of their own that only the browser answers, at a high risk', () => {
    expect([...registry.functionsFor('IPFS_0_2', ['publish'])].sort()).toEqual(['provide', 'published', 'unprovide'])
    expect([...registry.functionsFor('IPFS_0_2', ['address'])].sort()).toEqual(['keyCreate', 'namePublish'])
    for (const group of ['publish', 'address']) {
      expect(registry.isCoreAnswered('IPFS_0_2', group)).toBe(true)
      expect(registry.riskOf('IPFS_0_2', group)).toBe(6)
      expect(registry.riskOf('IPFS_0_2', group) as number).toBeGreaterThan(registry.riskOf('IPFS_0_2', 'store') as number)
    }
  })

  it('takes a content id of 200 characters and a key label of 64, and no more', () => {
    expect(registry.checkCall('IPFS_0_2', 'provide', [cid]).ok).toBe(true)
    expect(registry.checkCall('IPFS_0_2', 'provide', ['x'.repeat(201)]).ok).toBe(false)
    expect(registry.checkCall('IPFS_0_2', 'provide', []).ok).toBe(false)
    expect(registry.checkCall('IPFS_0_2', 'unprovide', [cid]).ok).toBe(true)
    expect(registry.checkCall('IPFS_0_2', 'published', []).ok).toBe(true)
    expect(registry.checkCall('IPFS_0_2', 'published', [cid]).ok).toBe(false)
    expect(registry.checkCall('IPFS_0_2', 'keyCreate', ['x'.repeat(64)]).ok).toBe(true)
    expect(registry.checkCall('IPFS_0_2', 'keyCreate', ['x'.repeat(65)]).ok).toBe(false)
    expect(registry.checkCall('IPFS_0_2', 'namePublish', ['site', cid]).ok).toBe(true)
    expect(registry.checkCall('IPFS_0_2', 'namePublish', ['site']).ok).toBe(false)
  })

  it('answers every verdict as a value: ok with what was announced, and each refusal with its own words and nothing else', () => {
    expect(registry.checkResult('IPFS_0_2', 'provide', { verdict: 'ok', blocks: 3, bytes: 1200 }).ok).toBe(true)
    expect(registry.checkResult('IPFS_0_2', 'provide', { verdict: 'exclude', paths: ['private/key.txt'] }).ok).toBe(true)
    expect(registry.checkResult('IPFS_0_2', 'provide', { verdict: 'ask-agent', kinds: ['secret', 'location'] }).ok).toBe(true)
    expect(registry.checkResult('IPFS_0_2', 'provide', { verdict: 'dismissed' }).ok).toBe(true)
    expect(registry.checkResult('IPFS_0_2', 'provide', { verdict: 'declined' }).ok).toBe(true)
    expect(registry.checkResult('IPFS_0_2', 'provide', { verdict: 'unscanned', reason: 'unavailable' }).ok).toBe(true)
    expect(registry.checkResult('IPFS_0_2', 'provide', { verdict: 'allowed' }).ok).toBe(false)
    expect(registry.checkResult('IPFS_0_2', 'provide', { verdict: 'ask-agent', kinds: ['a made up kind'] }).ok).toBe(false)
    expect(registry.checkResult('IPFS_0_2', 'provide', { verdict: 'unscanned', reason: 'a made up reason' }).ok).toBe(false)
    expect(registry.checkResult('IPFS_0_2', 'provide', { verdict: 'exclude', paths: Array.from({ length: 101 }, () => 'a') }).ok).toBe(false)
    expect(registry.checkResult('IPFS_0_2', 'namePublish', { verdict: 'ok', name: 'k51qzi5uqu5dlvj2baxnqndepeb86cbk3ng7n3i46uzyxzyqj2xjonzllnv0v8', sequence: 1, peers: 2 }).ok).toBe(true)
    expect(registry.checkResult('IPFS_0_2', 'namePublish', { verdict: 'dismissed' }).ok).toBe(true)
  })

  it('lists what a site keeps with where each folder is held, whether it is announced and the names that point at it', () => {
    const site = { cid, held: 'this-computer', announced: 'yes', names: ['k51qzi5uqu5dlvj2baxnqndepeb86cbk3ng7n3i46uzyxzyqj2xjonzllnv0v8'], pin: { state: 'none' } }
    expect(registry.checkResult('IPFS_0_2', 'published', { relay: 'set', reachable: true, reach: 'relay', sites: [site] }).ok).toBe(true)
    expect(registry.checkResult('IPFS_0_2', 'published', { relay: 'none', reachable: false, reach: 'off', sites: [] }).ok).toBe(true)
    expect(registry.checkResult('IPFS_0_2', 'published', { relay: 'maybe', reachable: false, reach: 'off', sites: [] }).ok).toBe(false)
    expect(registry.checkResult('IPFS_0_2', 'published', { relay: 'set', reachable: true, reach: 'relay', sites: [{ ...site, held: 'a pinning service' }] }).ok).toBe(false)
    expect(registry.checkResult('IPFS_0_2', 'published', { relay: 'set', reachable: true, reach: 'relay', sites: [{ ...site, announced: 'maybe' }] }).ok).toBe(false)
  })

  it('says who can open the sites in one of six words and, only when they cannot, why in one of six', () => {
    const says = (fields: Record<string, unknown>): boolean => registry.checkResult('IPFS_0_2', 'published', { relay: 'none', reachable: false, sites: [], ...fields }).ok
    for (const reach of ['direct', 'punch', 'relay', 'checking', 'off']) expect(says({ reach }), reach).toBe(true)
    for (const reason of ['no-port-mapping', 'router-not-public', 'blocked', 'tunnel', 'no-public-relay', 'symmetric-nat']) expect(says({ reach: 'unreachable', reason }), reason).toBe(true)
    expect(says({ reach: 'unreachable' })).toBe(true)
    expect(says({ reach: 'public' })).toBe(false)
    expect(says({ reach: 'unreachable', reason: 'the router said no' })).toBe(false)
    expect(says({})).toBe(false)
  })

  it('says what the pinning service holds of each folder, in one of six states and a reason in words', () => {
    const site = { cid, held: 'this-computer', announced: 'yes', names: [], pin: { state: 'pinned' } }
    const reads = (pin: unknown): boolean => registry.checkResult('IPFS_0_2', 'published', { relay: 'set', reachable: true, reach: 'relay', sites: [{ ...site, pin }] }).ok
    for (const state of ['none', 'queued', 'pinning', 'pinned', 'failed', 'unknown']) expect(reads({ state }), state).toBe(true)
    expect(reads({ state: 'failed', reason: 'the service says the account has no funds left' })).toBe(true)
    expect(reads({ state: 'stored' })).toBe(false)
    expect(reads({ state: 'pinned', reason: 'x'.repeat(201) })).toBe(false)
    expect(reads({ reason: 'no state' })).toBe(false)
    expect(registry.checkResult('IPFS_0_2', 'published', { relay: 'set', reachable: true, reach: 'relay', sites: [{ cid, held: 'this-computer', announced: 'yes', names: [] }] }).ok).toBe(false)
  })

  it('confirms no call by itself: the browser asks the person at the announce, not at each call', () => {
    for (const fn of ['provide', 'unprovide', 'published', 'keyCreate', 'namePublish']) expect(registry.needsConfirmation('IPFS_0_2', fn), fn).toBe(false)
  })
})

describe('SWARM_0_2', () => {
  const cid = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
  const reference = 'ef'.repeat(32)

  it('holds the reads of SWARM_0_1 and a group of its own for publishing that only the browser answers, at a high risk', () => {
    expect([...registry.functionsFor('SWARM_0_2', ['read'])]).toEqual(['get'])
    expect([...registry.functionsFor('SWARM_0_2', ['publish'])].sort()).toEqual(['batches', 'feedCreate', 'feedUpdate', 'upload'])
    expect(registry.isCoreAnswered('SWARM_0_2', 'publish')).toBe(true)
    expect(registry.isCoreAnswered('SWARM_0_2', 'read')).toBe(false)
    expect(registry.riskOf('SWARM_0_2', 'publish')).toBe(7)
    expect(registry.riskOf('SWARM_0_2', 'publish') as number).toBeGreaterThan(registry.riskOf('IPFS_0_2', 'publish') as number)
  })

  it('takes a content id of 200 characters, a label of 64 and a reference of 128, and no more', () => {
    expect(registry.checkCall('SWARM_0_2', 'upload', [cid]).ok).toBe(true)
    expect(registry.checkCall('SWARM_0_2', 'upload', ['x'.repeat(201)]).ok).toBe(false)
    expect(registry.checkCall('SWARM_0_2', 'upload', []).ok).toBe(false)
    expect(registry.checkCall('SWARM_0_2', 'feedCreate', ['x'.repeat(64)]).ok).toBe(true)
    expect(registry.checkCall('SWARM_0_2', 'feedCreate', ['x'.repeat(65)]).ok).toBe(false)
    expect(registry.checkCall('SWARM_0_2', 'feedUpdate', ['site', reference]).ok).toBe(true)
    expect(registry.checkCall('SWARM_0_2', 'feedUpdate', ['site']).ok).toBe(false)
    expect(registry.checkCall('SWARM_0_2', 'batches', []).ok).toBe(true)
    expect(registry.checkCall('SWARM_0_2', 'batches', ['a batch']).ok).toBe(false)
  })

  it('answers every verdict of the upload as a value: ok with the reference, uploading with its state, each refusal with its own words and nothing else', () => {
    const answer = (value: unknown) => registry.checkResult('SWARM_0_2', 'upload', value).ok
    expect(answer({ verdict: 'ok', reference, bytes: 1200, files: 3 })).toBe(true)
    expect(answer({ verdict: 'uploading', state: 'sending' })).toBe(true)
    expect(answer({ verdict: 'uploading', state: 'paused' })).toBe(true)
    expect(answer({ verdict: 'exclude', paths: ['private/key.txt'] })).toBe(true)
    expect(answer({ verdict: 'ask-agent', kinds: ['secret', 'location'] })).toBe(true)
    expect(answer({ verdict: 'dismissed' })).toBe(true)
    expect(answer({ verdict: 'declined' })).toBe(true)
    expect(answer({ verdict: 'unscanned', reason: 'unavailable' })).toBe(true)
    expect(answer({ verdict: 'allowed' })).toBe(false)
    expect(answer({ verdict: 'uploading', state: 'failed' })).toBe(false)
    expect(answer({ verdict: 'unscanned', reason: 'a made up reason' })).toBe(false)
    expect(answer({ verdict: 'exclude', paths: Array.from({ length: 101 }, () => 'a') })).toBe(false)
    expect(answer({ verdict: 'ok', reference: 'x'.repeat(65) })).toBe(false)
  })

  it('answers a feed by its owner, topic and manifest, an update by its owner and index, and a batch with no number of its own', () => {
    expect(registry.checkResult('SWARM_0_2', 'feedCreate', { owner: 'a'.repeat(40), topic: 'b'.repeat(64), manifest: reference, sealed: true }).ok).toBe(true)
    expect(registry.checkResult('SWARM_0_2', 'feedCreate', { owner: 'a'.repeat(41), topic: 'b'.repeat(64), manifest: reference, sealed: true }).ok).toBe(false)
    expect(registry.checkResult('SWARM_0_2', 'feedUpdate', { owner: 'a'.repeat(40), index: 3 }).ok).toBe(true)
    expect(registry.checkResult('SWARM_0_2', 'feedUpdate', { owner: 'a'.repeat(40), index: -1 }).ok).toBe(false)
    const batch = { state: 'usable', holds: 1_000_000, used: 10, secondsLeft: 86_400 }
    expect(registry.checkResult('SWARM_0_2', 'batches', [batch]).ok).toBe(true)
    expect(registry.checkResult('SWARM_0_2', 'batches', [{ ...batch, state: 'none' }]).ok).toBe(false)
    expect(registry.checkResult('SWARM_0_2', 'batches', [{ ...batch, batchId: 'ab'.repeat(32) }]).ok).toBe(false)
    expect(registry.checkResult('SWARM_0_2', 'batches', Array.from({ length: 17 }, () => batch)).ok).toBe(false)
  })

  it('confirms no call by itself: the browser asks the person at the upload, not at each call', () => {
    for (const fn of ['upload', 'feedCreate', 'feedUpdate', 'batches']) expect(registry.needsConfirmation('SWARM_0_2', fn), fn).toBe(false)
  })
})

describe('NAMES_0_1', () => {
  const name = 'bisq.eth'
  const result = (records: number, extra: object = {}) => registry.checkResult('NAMES_0_1', 'resolve', {
    ownerDefault: { type: 'ipfs', value: 'ipfs://bafy' },
    records: Array.from({ length: records }, () => ({ type: 'ddoc', value: 'sha256:' + 'a'.repeat(64) })),
    provenance: { by: 'Helios', proven: true, block: 1 },
    ...extra
  }).ok

  it('takes a hostname of 253 characters and answers up to 16 records and an owner default or none', () => {
    expect(registry.checkCall('NAMES_0_1', 'resolve', [name]).ok).toBe(true)
    expect(registry.checkCall('NAMES_0_1', 'resolve', ['a'.repeat(254)]).ok).toBe(false)
    expect(result(16)).toBe(true)
    expect(result(17)).toBe(false)
    expect(result(0, { ownerDefault: null })).toBe(true)
  })

  it('knows the record types a site can be loaded from, and the ddoc one, and no other', () => {
    expect(result(1, { records: [{ type: 'gopher', value: 'x' }] })).toBe(false)
    for (const type of ['contentHash', 'ipfs', 'bzz', 'arw', 'magnet', 'ethfs', 'https', 'http', 'ddoc']) {
      expect(result(0, { records: [{ type, value: 'x' }] }), type).toBe(true)
    }
  })

  it('leaves the block out of an answer that was not proven', () => {
    expect(result(0, { provenance: { by: 'dRPC', proven: false } })).toBe(true)
  })
})

describe('NAMES_0_2', () => {
  const ipfs = 'ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
  const seen = { status: 'seen', transaction: `0x${'ab'.repeat(32)}`, value: ipfs, previous: null, block: 19_000_000, proven: true }

  it('holds the functions of NAMES_0_1 and a manage group of its own that asks the person to confirm', () => {
    expect([...registry.functionsFor('NAMES_0_2', ['resolve'])]).toEqual(['resolve'])
    expect([...registry.functionsFor('NAMES_0_2', ['manage'])]).toEqual(['setRecord'])
    expect(registry.riskOf('NAMES_0_2', 'manage')).toBe(8)
    expect(registry.riskOf('NAMES_0_2', 'manage') as number).toBeGreaterThan(registry.riskOf('NAMES_0_2', 'resolve') as number)
    expect(registry.isCoreAnswered('NAMES_0_2', 'manage')).toBe(false)
    expect(byCode('NAMES_0_2')?.functions['setRecord']?.effect).toBe('account')
  })

  it('answers resolve in the shape of NAMES_0_1', () => {
    expect(registry.checkCall('NAMES_0_2', 'resolve', ['bisq.eth']).ok).toBe(true)
    expect(registry.checkResult('NAMES_0_2', 'resolve', { ownerDefault: null, records: [], provenance: { by: 'Helios', proven: true, block: 1 } }).ok).toBe(true)
    expect(JSON.stringify(byCode('NAMES_0_2')?.functions['resolve']?.result)).toBe(JSON.stringify(byCode('NAMES_0_1')?.functions['resolve']?.result))
  })

  it('takes a name, the contenthash type and an address of at most 300 characters, and no other type', () => {
    expect(registry.checkCall('NAMES_0_2', 'setRecord', ['bisq.eth', 'contenthash', ipfs]).ok).toBe(true)
    expect(registry.checkCall('NAMES_0_2', 'setRecord', ['bisq.eth', 'contenthash', 'x'.repeat(300)]).ok).toBe(true)
    expect(registry.checkCall('NAMES_0_2', 'setRecord', ['bisq.eth', 'contenthash', 'x'.repeat(301)]).ok).toBe(false)
    expect(registry.checkCall('NAMES_0_2', 'setRecord', ['a'.repeat(254), 'contenthash', ipfs]).ok).toBe(false)
    for (const type of ['text', 'addr', 'content', 'ipfs', 'Contenthash']) expect(registry.checkCall('NAMES_0_2', 'setRecord', ['bisq.eth', type, ipfs]).ok, type).toBe(false)
    expect(registry.checkCall('NAMES_0_2', 'setRecord', ['bisq.eth', 'contenthash']).ok).toBe(false)
  })

  it('answers every outcome as a value, with the transaction and the value only where there was one', () => {
    expect(registry.checkResult('NAMES_0_2', 'setRecord', seen).ok).toBe(true)
    expect(registry.checkResult('NAMES_0_2', 'setRecord', { status: 'sent', transaction: seen.transaction, value: ipfs, previous: ipfs }).ok).toBe(true)
    for (const status of ['declined', 'not-manager', 'no-resolver']) expect(registry.checkResult('NAMES_0_2', 'setRecord', { status }).ok, status).toBe(true)
    expect(registry.checkResult('NAMES_0_2', 'setRecord', { status: 'failed', transaction: seen.transaction }).ok).toBe(true)
    expect(registry.checkResult('NAMES_0_2', 'setRecord', { status: 'signed' }).ok).toBe(false)
    expect(registry.checkResult('NAMES_0_2', 'setRecord', { ...seen, block: -1 }).ok).toBe(false)
    expect(registry.checkResult('NAMES_0_2', 'setRecord', { ...seen, transaction: '0x'.padEnd(67, 'a') }).ok).toBe(false)
  })

  it('keeps its vectors to refusals, so a conformance run never sends a transaction', () => {
    const vectors = byCode('NAMES_0_2')?.behaviour?.vectors ?? []
    for (const vector of vectors.filter((entry) => entry.fn === 'setRecord')) expect(vector.expect).toEqual({ kind: 'error', code: 'invalid' })
    expect(vectors.filter((entry) => entry.fn === 'setRecord').length).toBeGreaterThanOrEqual(4)
  })
})

describe('the small codes', () => {
  it('answers a price as a decimal string with its time and its sources, for a listed currency only', () => {
    for (const code of ['BTC_PRICE_0_1', 'ETH_PRICE_0_1']) {
      expect(registry.checkCall(code, 'price', ['EUR']).ok, code).toBe(true)
      expect(registry.checkCall(code, 'price', ['XXX']).ok, code).toBe(false)
      expect(registry.checkResult(code, 'price', { price: '64000.12', at: 1_790_000_000_000, sources: 3 }).ok, code).toBe(true)
    }
  })

  it('answers a Web3 Score level from 1 to 4 or none, and the provider or none', () => {
    const answer = (value: unknown) => registry.checkResult('WEB3_SCORE_0_1', 'websiteScore', value).ok
    expect(answer({ provider: null, level: null })).toBe(true)
    expect(answer({ provider: 'Attila', level: 4 })).toBe(true)
    expect(answer({ provider: 'Attila', level: 5 })).toBe(false)
  })

  it('answers at most 64 supported codes', () => {
    const answer = (count: number) => registry.checkResult('CRYPTO_ACCESS_0_1', 'supported', Array.from({ length: count }, () => 'BTC_0_1')).ok
    expect(answer(64)).toBe(true)
    expect(answer(65)).toBe(false)
  })

  it('answers a Swarm file of up to 4 MiB', () => {
    expect(registry.checkCall('SWARM_0_1', 'get', ['a'.repeat(64)]).ok).toBe(true)
    expect(registry.checkResult('SWARM_0_1', 'get', new Uint8Array(4_194_304)).ok).toBe(true)
  })
})

describe('PASSWORD_0_1', () => {
  const code = 'PASSWORD_0_1'
  const login = { accountId: 'builtin:vault saved', account: 'Saved passwords (this computer)', id: 'l1', username: 'ada', used: 0 }

  it('is browser-only as a module, so no group of it is left for a page and none carries a flag of its own', () => {
    const module = byCode(code)
    expect(module?.browserOnly).toBe(true)
    expect(registry.groupsFor(code).length).toBeGreaterThan(0)
    for (const group of registry.groupsFor(code)) expect(registry.isBrowserOnly(code, group), group).toBe(true)
    for (const group of Object.values(module?.groups ?? {})) expect(group.browserOnly).toBeUndefined()
    expect(registry.isCoreAnswered(code)).toBe(false)
  })

  it('is the code of a Crypto, and every function of it reaches an Account', () => {
    const module = byCode(code)
    expect(module?.kind).toBe('crypto')
    expect(Object.values(module?.functions ?? {}).map((fn) => fn.effect)).toEqual(['account', 'account', 'account', 'account'])
    expect([...registry.functionsFor(code)].sort()).toEqual(['listForSite', 'remove', 'reveal', 'save'])
  })

  it('takes the arguments of each function and no more', () => {
    expect(registry.checkCall(code, 'listForSite', ['https://site.example']).ok).toBe(true)
    expect(registry.checkCall(code, 'listForSite', []).ok).toBe(false)
    expect(registry.checkCall(code, 'listForSite', ['https://site.example', 'x']).ok).toBe(false)
    expect(registry.checkCall(code, 'reveal', ['acct', 'https://site.example', 'l1']).ok).toBe(true)
    expect(registry.checkCall(code, 'reveal', ['acct', 'https://site.example', 5]).ok).toBe(false)
    expect(registry.checkCall(code, 'save', ['acct', 'https://site.example', 'ada', 'pw']).ok).toBe(true)
    expect(registry.checkCall(code, 'save', ['acct', 'https://site.example', 'ada', 'p'.repeat(1025)]).ok).toBe(false)
    expect(registry.checkCall(code, 'remove', ['acct', 'l1']).ok).toBe(true)
  })

  it('answers each login with its Account, at most 256 of them, and a password only as a user name and password', () => {
    expect(registry.checkResult(code, 'listForSite', [login]).ok).toBe(true)
    expect(registry.checkResult(code, 'listForSite', Array.from({ length: 257 }, () => login)).ok).toBe(false)
    expect(registry.checkResult(code, 'listForSite', [{ ...login, password: 'leak' }]).ok).toBe(false)
    expect(registry.checkResult(code, 'reveal', null).ok).toBe(true)
    expect(registry.checkResult(code, 'reveal', { username: 'ada', password: 'pw' }).ok).toBe(true)
    expect(registry.checkResult(code, 'reveal', 'pw').ok).toBe(false)
    expect(registry.checkResult(code, 'save', 'l1').ok).toBe(true)
    expect(registry.checkResult(code, 'save', null).ok).toBe(true)
    expect(registry.checkResult(code, 'remove', true).ok).toBe(true)
  })
})

describe('ETH_0_1 series', () => {
  it('signs a planned series in a group of its own that only the browser can ask, so a page never reaches it', () => {
    expect([...registry.groupsFor('ETH_0_1')].sort()).toEqual(['addresses', 'plan', 'series', 'sign'])
    expect(registry.isBrowserOnly('ETH_0_1', 'plan')).toBe(true)
    expect(registry.isBrowserOnly('ETH_0_1', 'sign')).toBe(false)
    expect([...registry.functionsFor('ETH_0_1', ['plan'])]).toEqual(['signTransactions'])
    expect(registry.riskOf('ETH_0_1', 'plan')).toBe(registry.riskOf('ETH_0_1', 'sign'))
  })

  it('takes up to 256 transactions of a destination, a gas limit and a chain, and answers one signed transaction for each', () => {
    const member = { to: '0x914d7fec6aac8cd542e72bca78b30650d45643d7', data: new Uint8Array(10), value: '0x0', gas: 90_000, chainId: 1 }
    const check = (transactions: unknown): boolean => registry.checkCall('ETH_0_1', 'signTransactions', [transactions]).ok
    expect(check([member])).toBe(true)
    expect(check([{ to: member.to, gas: 21_000, chainId: 1 }])).toBe(true)
    expect(check(Array.from({ length: 256 }, () => member))).toBe(true)
    expect(check(Array.from({ length: 257 }, () => member))).toBe(false)
    expect(check([{ ...member, gas: 20_999 }])).toBe(false)
    expect(check([{ ...member, nonce: 5 }])).toBe(false)
    expect(check([{ ...member, data: new Uint8Array(65_537) }])).toBe(false)
    expect(registry.checkResult('ETH_0_1', 'signTransactions', [new Uint8Array(100)]).ok).toBe(true)
    expect(registry.checkResult('ETH_0_1', 'signTransactions', ['0x00']).ok).toBe(false)
  })
})

describe('ETH_0_1 series group', () => {
  const address = '0x914d7fec6aac8cd542e72bca78b30650d45643d7'
  const step = { to: address, data: new Uint8Array(4), value: '0x0', gas: 90_000, label: 'Approve', checks: [{ to: address, data: new Uint8Array(4), result: new Uint8Array(32) }] }
  const series = { chainId: 1, title: 'Register a name', steps: [step] }
  const send = (value: unknown): boolean => registry.checkCall('ETH_0_1', 'sendSeries', [value]).ok
  const progressStep = { state: 'mined', hash: `0x${'ab'.repeat(32)}`, block: 19_000_000, cost: '0x2386f26fc10000', reason: null, check: null, error: null }
  const progress = { id: 'a1', state: 'sending', chainId: 1, steps: [progressStep] }
  const group = byCode('ETH_0_1')?.groups['series']
  const functions = ['sendSeries', 'seriesCancel', 'seriesStatus']

  it('is a write group of risk 8 that the browser answers by itself and a site may be given', () => {
    expect(group).toMatchObject({ section: 'write', risk: 8, coreAnswered: true })
    expect(group?.browserOnly).toBeUndefined()
    expect(registry.isCoreAnswered('ETH_0_1', 'series')).toBe(true)
    for (const other of ['addresses', 'sign', 'plan']) expect(registry.isCoreAnswered('ETH_0_1', other), other).toBe(false)
    expect(registry.isBrowserOnly('ETH_0_1', 'series')).toBe(false)
    expect(registry.riskOf('ETH_0_1', 'series')).toBe(8)
    expect([...registry.functionsFor('ETH_0_1', ['series'])].sort()).toEqual(functions)
    for (const fn of functions) expect(byCode('ETH_0_1')?.functions[fn]?.group, fn).toBe('series')
  })

  it('asks the person on every call of sendSeries, and answers the other two from what the browser keeps', () => {
    const module = byCode('ETH_0_1')
    expect(module?.functions['sendSeries']).toMatchObject({ deadlineMs: 60_000, effect: 'account' })
    expect(module?.functions['seriesStatus']).toMatchObject({ deadlineMs: 10_000, effect: 'local' })
    expect(module?.functions['seriesCancel']).toMatchObject({ deadlineMs: 10_000, effect: 'local' })
    expect(registry.needsConfirmation('ETH_0_1', 'sendSeries')).toBe(true)
  })

  it('takes at most eight steps, each a destination, and never a nonce, a fee or a sender', () => {
    expect(send(series)).toBe(true)
    expect(send({ chainId: 1, steps: [{ to: address }] })).toBe(true)
    expect(send({ chainId: 1, steps: Array.from({ length: 8 }, () => step) })).toBe(true)
    expect(send({ chainId: 1, steps: Array.from({ length: 9 }, () => step) })).toBe(false)
    expect(send({ chainId: 1, steps: [{ data: new Uint8Array(4) }] })).toBe(false)
    expect(send({ steps: [step] })).toBe(false)
    expect(send({ chainId: 0, steps: [step] })).toBe(false)
    for (const extra of [{ nonce: 5 }, { maxFeePerGas: '0x1' }, { gasPrice: '0x1' }, { from: address }, { chainId: 1 }]) {
      expect(send({ chainId: 1, steps: [{ ...step, ...extra }] }), JSON.stringify(extra)).toBe(false)
    }
    expect(send({ ...series, nonce: 5 })).toBe(false)
  })

  it('bounds a gas limit, the data of a step, and the words of the site', () => {
    expect(send({ chainId: 1, steps: [{ ...step, gas: 21_000 }] })).toBe(true)
    expect(send({ chainId: 1, steps: [{ ...step, gas: 30_000_000 }] })).toBe(true)
    expect(send({ chainId: 1, steps: [{ ...step, gas: 20_999 }] })).toBe(false)
    expect(send({ chainId: 1, steps: [{ ...step, gas: 30_000_001 }] })).toBe(false)
    expect(send({ chainId: 1, steps: [{ ...step, data: new Uint8Array(65_536) }] })).toBe(true)
    expect(send({ chainId: 1, steps: [{ ...step, data: new Uint8Array(65_537) }] })).toBe(false)
    expect(send({ chainId: 1, steps: [{ ...step, to: `0x${'a'.repeat(41)}` }] })).toBe(false)
    expect(send({ chainId: 1, steps: [{ ...step, value: `0x${'1'.repeat(65)}` }] })).toBe(false)
    expect(send({ ...series, title: 'x'.repeat(80) })).toBe(true)
    expect(send({ ...series, title: 'x'.repeat(81) })).toBe(false)
    expect(send({ chainId: 1, steps: [{ ...step, label: 'x'.repeat(80) }] })).toBe(true)
    expect(send({ chainId: 1, steps: [{ ...step, label: 'x'.repeat(81) }] })).toBe(false)
  })

  it('takes at most four conditions of a step, each a destination, a call of at most 4096 bytes and the exact bytes it must answer', () => {
    const check = step.checks[0]
    expect(send({ chainId: 1, steps: [{ ...step, checks: Array.from({ length: 4 }, () => check) }] })).toBe(true)
    expect(send({ chainId: 1, steps: [{ ...step, checks: Array.from({ length: 5 }, () => check) }] })).toBe(false)
    expect(send({ chainId: 1, steps: [{ ...step, checks: [{ ...check, data: new Uint8Array(4_097) }] }] })).toBe(false)
    expect(send({ chainId: 1, steps: [{ ...step, checks: [{ ...check, result: new Uint8Array(4_097) }] }] })).toBe(false)
    expect(send({ chainId: 1, steps: [{ ...step, checks: [{ to: address, data: new Uint8Array(4) }] }] })).toBe(false)
    expect(send({ chainId: 1, steps: [{ ...step, checks: [{ ...check, from: address }] }] })).toBe(false)
  })

  it('answers an id and the state of each step with its hash, block and cost, and no field that could carry a signed transaction', () => {
    const result = (value: unknown): boolean => registry.checkResult('ETH_0_1', 'sendSeries', value).ok
    expect(result(progress)).toBe(true)
    expect(result({ ...progress, steps: [{ ...progressStep, state: 'failed', hash: null, block: null, cost: null, reason: 'check-failed', check: 3, error: 'a condition no longer held' }] })).toBe(true)
    expect(result({ ...progress, steps: Array.from({ length: 8 }, () => progressStep) })).toBe(true)
    expect(result({ ...progress, steps: Array.from({ length: 9 }, () => progressStep) })).toBe(false)
    for (const state of ['sending', 'done', 'failed', 'cancelled', 'stopping']) expect(result({ ...progress, state }), state).toBe(true)
    for (const state of ['awaiting-confirmation', 'nothing-to-send']) expect(result({ ...progress, state }), state).toBe(false)
    for (const state of ['waiting', 'sent', 'mined', 'failed', 'skipped']) expect(result({ ...progress, steps: [{ ...progressStep, state }] }), state).toBe(true)
    for (const reason of ['reverted', 'check-failed', 'check-unreadable', 'not-mined', 'replaced', 'refused', 'unanswered', 'network-changed', 'revoked']) {
      expect(result({ ...progress, steps: [{ ...progressStep, reason }] }), reason).toBe(true)
    }
    expect(result({ ...progress, steps: [{ ...progressStep, reason: 'unknown' }] })).toBe(false)
    expect(result({ ...progress, steps: [{ ...progressStep, check: 4 }] })).toBe(false)
    expect(result({ ...progress, steps: [{ ...progressStep, signed: new Uint8Array(100) }] })).toBe(false)
    expect(result({ ...progress, signed: [new Uint8Array(100)] })).toBe(false)
    expect(result(new Uint8Array(100))).toBe(false)
    expect(result(null)).toBe(false)
  })

  it('answers seriesStatus with the record or null, and seriesCancel with whether anything was stopped', () => {
    expect(registry.checkCall('ETH_0_1', 'seriesStatus', ['a1']).ok).toBe(true)
    expect(registry.checkCall('ETH_0_1', 'seriesStatus', ['x'.repeat(65)]).ok).toBe(false)
    expect(registry.checkCall('ETH_0_1', 'seriesCancel', ['a1']).ok).toBe(true)
    expect(registry.checkCall('ETH_0_1', 'seriesCancel', [1]).ok).toBe(false)
    expect(registry.checkResult('ETH_0_1', 'seriesStatus', progress).ok).toBe(true)
    expect(registry.checkResult('ETH_0_1', 'seriesStatus', null).ok).toBe(true)
    expect(registry.checkResult('ETH_0_1', 'seriesStatus', 'a1').ok).toBe(false)
    expect(registry.checkResult('ETH_0_1', 'seriesCancel', true).ok).toBe(true)
    expect(registry.checkResult('ETH_0_1', 'seriesCancel', null).ok).toBe(false)
  })

  it('states its behaviour in vectors that need no node: no step and another chain are invalid, an unknown id has no record and nothing to stop', () => {
    const vectors = byCode('ETH_0_1')?.behaviour.vectors.filter((vector) => functions.includes(vector.fn)) ?? []
    expect(vectors).toEqual([
      { fn: 'sendSeries', args: [{ chainId: 1, steps: [] }], expect: { kind: 'error', code: 'invalid' } },
      { fn: 'sendSeries', args: [{ chainId: 5, steps: [{ to: '0x3535353535353535353535353535353535353535' }] }], expect: { kind: 'error', code: 'invalid' } },
      { fn: 'seriesStatus', args: ['0'], expect: { kind: 'equals', value: null } },
      { fn: 'seriesCancel', args: ['0'], expect: { kind: 'equals', value: false } }
    ])
  })

  it('tells what a person is shown and what ends a series, in the behaviour text', () => {
    const text = byCode('ETH_0_1')?.behaviour.text ?? ''
    for (const phrase of ['sendSeries', 'seriesStatus', 'seriesCancel', 'all or none', 'status 1', 'never a signed transaction', 'an hour', 'give gas']) {
      expect(text, phrase).toContain(phrase)
    }
  })

  it('is skipped by a run that holds an implementation to the vectors: the browser answers it', async () => {
    const module = byCode('ETH_0_1')
    if (module === undefined) throw new Error('ETH_0_1 is not an official module')
    const asked: string[] = []
    const report = await runConformance(module, async (fn) => { asked.push(fn); throw Object.assign(new Error('refused'), { code: 'invalid' }) })
    expect(asked.filter((fn) => functions.includes(fn))).toEqual([])
    expect(report.skipped).toBeGreaterThanOrEqual(4)
  })
})

describe('ETHFS_0_1', () => {
  const code = 'ETHFS_0_1'
  const progress = {
    id: 'a1',
    state: 'sending',
    chainId: 1,
    files: [{ filename: 'a/b.txt', pointer: '0x582e9098be7d5e2808e94e1217a41bcdb2e41925', url: 'eth://0x582e9098be7d5e2808e94e1217a41bcdb2e41925', published: 'new' }],
    steps: [{ kind: 'chunk', pointer: '0x582e9098be7d5e2808e94e1217a41bcdb2e41925', hash: null, state: 'waiting', error: null }]
  }

  it('is a network node with a read group and a write group, and every function in the group that fits what it does', () => {
    expect(byCode(code)?.kind).toBe('network-node')
    expect([...registry.groupsFor(code)].sort()).toEqual(['read', 'write'])
    expect([...registry.functionsFor(code, ['read'])].sort()).toEqual(['fileExists', 'pointerOf', 'readFile'])
    expect([...registry.functionsFor(code, ['write'])].sort()).toEqual(['uploadCancel', 'uploadFile', 'uploadFolder', 'uploadStatus'])
    const [reading, writing] = [registry.riskOf(code, 'read'), registry.riskOf(code, 'write')]
    expect(reading).not.toBeNull()
    expect(writing).not.toBeNull()
    expect(reading as number).toBeLessThan(writing as number)
    for (const group of registry.groupsFor(code)) expect(registry.isBrowserOnly(code, group), group).toBe(false)
  })

  it('takes a filename, a pointer or an address to read, and bounds a name, a file and a folder', () => {
    const check = (fn: string, ...args: unknown[]): boolean => registry.checkCall(code, fn, args).ok
    expect(check('fileExists', 'snake.svg')).toBe(true)
    expect(check('fileExists', 'a'.repeat(1025))).toBe(false)
    expect(check('readFile', 'eth://0x582e9098be7d5e2808e94e1217a41bcdb2e41925', 'stored')).toBe(true)
    expect(check('readFile', 'x', 'gzip')).toBe(false)
    expect(check('uploadFile', 'a.txt', new Uint8Array(1_000_000), { type: 'text/plain', license: 'MIT', gzip: true })).toBe(true)
    expect(check('uploadFile', 'a.txt', new Uint8Array(1_000_001))).toBe(false)
    expect(check('uploadFolder', 'site', [{ path: 'a.txt', bytes: new Uint8Array(3) }])).toBe(true)
    expect(check('uploadFolder', 'site', Array.from({ length: 257 }, (_, i) => ({ path: `f${String(i)}`, bytes: new Uint8Array(1) })))).toBe(false)
    expect(check('uploadStatus', 'a'.repeat(65))).toBe(false)
  })

  it('answers a file of up to 4 MiB, an address or null, and the progress of an upload with its files and steps', () => {
    expect(registry.checkResult(code, 'readFile', new Uint8Array(4_194_304)).ok).toBe(true)
    expect(registry.checkResult(code, 'readFile', new Uint8Array(4_194_305)).ok).toBe(false)
    expect(registry.checkResult(code, 'pointerOf', null).ok).toBe(true)
    expect(registry.checkResult(code, 'uploadFile', progress).ok).toBe(true)
    expect(registry.checkResult(code, 'uploadStatus', { ...progress, state: 'done' }).ok).toBe(true)
    expect(registry.checkResult(code, 'uploadStatus', { ...progress, state: 'stopping' }).ok).toBe(true)
    expect(registry.checkResult(code, 'uploadFile', { ...progress, state: 'paused' }).ok).toBe(false)
    expect(registry.checkResult(code, 'uploadFile', { ...progress, steps: [{ ...progress.steps[0], kind: 'nonce' }] }).ok).toBe(false)
    expect(registry.checkResult(code, 'uploadFile', { ...progress, steps: Array.from({ length: 257 }, () => progress.steps[0]) }).ok).toBe(false)
    expect(registry.checkResult(code, 'uploadCancel', true).ok).toBe(true)
  })
})
