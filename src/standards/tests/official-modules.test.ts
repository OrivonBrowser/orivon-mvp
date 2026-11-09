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
    for (const code of ['ETH_NET_0_1_READONLY', 'BTC_NET_0_1_READONLY']) {
      expect(registry.groupsFor(code), code).toEqual(['read'])
      expect(registry.functionsFor(code), code).not.toContain(code.startsWith('ETH') ? 'sendRawTransaction' : 'broadcastTransaction')
    }
    expect([...registry.groupsFor('ETH_NET_0_1')].sort()).toEqual(['broadcast', 'read'])
  })

  it('no group is shown below its section floor, and the write groups are not below the read ones', () => {
    for (const module of OFFICIAL_MODULES) {
      for (const [id, group] of Object.entries(module.groups)) {
        expect(registry.riskOf(module.code, id), `${module.code} ${id}`).toBe(effectiveRisk(group.risk, group.section))
      }
    }
    expect(registry.riskOf('IPFS_0_1', 'store')).toBe(4)
    expect(registry.riskOf('ETH_NET_0_1', 'broadcast')).toBe(4)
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
      const expectingInvalid = module.behaviour.vectors.filter((vector) => vector.expect.kind === 'error' && vector.expect.code === 'invalid' && vector.live !== true)
      const others = module.behaviour.vectors.filter((vector) => !expectingInvalid.includes(vector) && vector.live !== true)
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
    const vectors = byCode('ETH_NET_0_1')?.behaviour.vectors.filter((vector) => vector.fn === 'call') ?? []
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
    expect([...registry.groupsFor('ETH_0_1')].sort()).toEqual(['addresses', 'plan', 'sign'])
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
