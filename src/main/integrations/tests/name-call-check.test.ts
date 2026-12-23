import { describe, expect, it } from 'vitest'
import type { NameCallArg, NameCallContract, NameCallFunction, NameCallRead, NameCallShape } from '../../../contracts/index.js'
import { MULTICALL3, PERMIT2, TOKEN_CONTRACTS } from '../../../trust/payment-pins.js'
import { NAME_CALL_LIMITS, checkNameCallContract, checkNameCallContracts } from '../name-call-check.js'
import type { ClaimedContract } from '../name-call-check.js'

/** A spread of what no declaration may claim; `src/packages/coin-lib/eth/tests/core-tables.test.ts` holds the whole list. */
const CLAIMED = [
  'transfer(address,uint256)', 'approve(address,uint256)', 'transferFrom(address,address,uint256)', 'setApprovalForAll(address,bool)',
  'multicall(bytes[])', 'transferOwnership(address)', 'balanceOf(address)', 'approveHash(bytes32)', 'deposit()'
]
const SERVED = ['.demo', '.other']
const CHAINS = [1, 11155111]
const ADDRESS = `0x${'11'.repeat(20)}`
const LETTERS = `0x${'ab'.repeat(20)}`
const SECOND = `0x${'22'.repeat(20)}`
const IMPLEMENTATION = `0x${'33'.repeat(20)}`
const HASH = `0x${'aa'.repeat(32)}`

const LABEL: NameCallArg = { role: 'name', as: 'label-bytes32' }
const DNS: NameCallArg = { role: 'name', as: 'dns-name' }
const NAMEHASH: NameCallArg = { role: 'name', as: 'namehash' }
const STRING_NAME: NameCallArg = { role: 'name', as: 'name-string' }
const KEY: NameCallArg = { role: 'key' }
const ACCOUNT: NameCallArg = { role: 'account' }
const TOKEN: NameCallArg = { role: 'token' }
const TEXT: NameCallArg = { role: 'value', as: 'text' }

const read = (signature: string, args: NameCallRead['args'], returns: NameCallRead['returns']): NameCallRead => ({ signature, args, returns })
const HOLDER = read('holderOf(bytes32)', ['name'], 'address')
const RECORD = read('record(bytes32,string)', ['name', 'key'], 'text')

const fn = (signature: string, shape: NameCallShape, args: readonly NameCallArg[], now?: NameCallRead, nameOf?: NameCallRead): NameCallFunction => ({
  signature, shape, args, ...(now === undefined ? {} : { now }), ...(nameOf === undefined ? {} : { nameOf })
})

/** One function of each shape, and the three spellings of a name. */
const EVERY_SHAPE: readonly NameCallFunction[] = [
  fn('claim(bytes32)', 'claim-name', [LABEL], HOLDER),
  fn('claimByName(string)', 'claim-name', [STRING_NAME], read('holderOfName(string)', ['name'], 'address')),
  fn('give(bytes32,address)', 'give-name', [LABEL, ACCOUNT], HOLDER),
  fn('setText(bytes32,string,string)', 'set-record', [LABEL, KEY, TEXT], RECORD),
  fn('setAddr(bytes32,address)', 'set-record', [LABEL, { role: 'value', as: 'address' }], read('addrOf(bytes32)', ['name'], 'address')),
  fn('setHash(bytes,bytes)', 'set-record', [DNS, { role: 'value', as: 'contenthash' }], read('hashOf(bytes)', ['name'], 'contenthash')),
  fn('setWord(bytes32,bytes32)', 'set-record', [LABEL, { role: 'value', as: 'bytes32' }], read('wordOf(bytes32)', ['name'], 'bytes32')),
  fn('unsetText(bytes32,string)', 'clear-record', [LABEL, KEY], RECORD),
  fn('unsetAddr(bytes32)', 'clear-record', [LABEL], read('addrOf(bytes32)', ['name'], 'address')),
  fn('setManager(bytes32,address)', 'set-manager', [LABEL, ACCOUNT], read('managerOf(bytes32)', ['name'], 'address')),
  fn('clearManager(bytes32)', 'clear-manager', [LABEL], read('managerOf(bytes32)', ['name'], 'address')),
  fn('setPrimary(bytes32)', 'set-primary', [LABEL], read('primaryOf(address)', ['signer'], 'label-bytes32')),
  fn('clearPrimary()', 'clear-primary', [], read('primaryOf(address)', ['signer'], 'name-string')),
  fn('prepare(bytes32)', 'prepare-wrap', [LABEL]),
  fn('wrap(bytes32)', 'wrap', [LABEL]),
  fn('unwrap(uint256)', 'unwrap', [TOKEN], undefined, read('nameOfToken(uint256)', ['token'], 'dns-name'))
]

function entry (functions: readonly NameCallFunction[] = EVERY_SHAPE, over: Partial<NameCallContract> = {}): NameCallContract {
  return { chainId: 1, address: ADDRESS, codeHash: HASH, namespace: '.demo', functions, ...over }
}

const check = (contract: unknown, claims: readonly ClaimedContract[] = []): string => {
  const result = checkNameCallContract(contract as NameCallContract, SERVED, claims, CHAINS)
  return result.ok ? 'ok' : result.reason
}
const checkOne = (declared: unknown): string => check(entry([declared as NameCallFunction]))
const bad = (value: unknown): NameCallFunction => value as NameCallFunction

describe('a declaration the browser accepts', () => {
  it('takes one function of each shape, a name as bytes32, bytes or a string, and every read it names', () => {
    expect(new Set(EVERY_SHAPE.map((one) => one.shape)).size).toBe(11)
    expect(check(entry())).toBe('ok')
  })

  it('takes a function named like a token function when its arguments differ, because it matches by selector, not by name', () => {
    for (const signature of ['transfer(bytes32,address)', 'approve(bytes32,address)', 'transferFrom(bytes32,address)', 'setApprovalForAll(bytes32,address)']) {
      expect(checkOne(fn(signature, 'give-name', [LABEL, ACCOUNT], HOLDER)), signature).toBe('ok')
    }
  })

  it('takes an ERC-1967 proxy with the implementation it points to', () => {
    expect(check(entry(EVERY_SHAPE, { implementation: { address: IMPLEMENTATION, codeHash: HASH } }))).toBe('ok')
  })

  it('takes the Sepolia test network when the browser runs a node for it', () => {
    expect(check(entry(EVERY_SHAPE, { chainId: 11155111 }))).toBe('ok')
  })
})

describe('a declaration of a token transfer or approval is refused by selector', () => {
  it.each([
    ['transfer(address,uint256) as give-name', fn('transfer(address,uint256)', 'give-name', [ACCOUNT, TOKEN], HOLDER)],
    ['transfer(address,uint256) with roles that would fit a shape', fn('transfer(address,uint256)', 'unwrap', [ACCOUNT, TOKEN], undefined, read('nameOfToken(uint256)', ['token'], 'dns-name'))],
    ['approve(address,uint256)', fn('approve(address,uint256)', 'set-manager', [ACCOUNT, TOKEN], HOLDER)],
    ['setApprovalForAll(address,bool)', fn('setApprovalForAll(address,bool)', 'set-manager', [ACCOUNT, ACCOUNT], HOLDER)],
    ['ERC-1155 safeTransferFrom(address,address,uint256,uint256,bytes)', fn('safeTransferFrom(address,address,uint256,uint256,bytes)', 'give-name', [ACCOUNT, ACCOUNT, TOKEN, TOKEN, DNS], HOLDER)],
    ['ERC-721 safeTransferFrom(address,address,uint256)', fn('safeTransferFrom(address,address,uint256)', 'give-name', [ACCOUNT, ACCOUNT, TOKEN], HOLDER)],
    ['transferFrom(address,address,uint256)', fn('transferFrom(address,address,uint256)', 'give-name', [ACCOUNT, ACCOUNT, TOKEN], HOLDER)],
    ['permit(address,address,uint256,uint256,uint8,bytes32,bytes32)', fn('permit(address,address,uint256,uint256,uint8,bytes32,bytes32)', 'give-name', [], HOLDER)],
    ["Permit2's approve(address,address,uint160,uint48)", fn('approve(address,address,uint160,uint48)', 'give-name', [], HOLDER)],
    ['increaseAllowance(address,uint256)', fn('increaseAllowance(address,uint256)', 'give-name', [ACCOUNT, TOKEN], HOLDER)]
  ])('refuses %s as claimed-selector', (_what, declared) => {
    expect(checkOne(declared)).toBe('claimed-selector')
  })

  it('refuses a signature whose selector collides with transfer or approve, by the selector it computes', () => {
    expect(checkOne(fn('many_msg_babbage(bytes1)', 'claim-name', [], HOLDER))).toBe('claimed-selector')
    expect(checkOne(fn('sign_szabo_bytecode(bytes16,uint128)', 'claim-name', [], HOLDER))).toBe('claimed-selector')
  })

  it('refuses every signature the browser holds, whatever else the declaration says', () => {
    for (const signature of CLAIMED) expect(checkOne(fn(signature, 'claim-name', [LABEL], HOLDER)), signature).toBe('claimed-selector')
  })
})

describe('a forwarder or a call that grants authority is refused by selector', () => {
  it.each([
    ['multicall(bytes[])', [{ role: 'value', as: 'contenthash' }]],
    ['multicall(uint256,bytes[])', []],
    ['aggregate3((address,bool,bytes)[])', []],
    ['execute(address,uint256,bytes)', [ACCOUNT, TOKEN, DNS]],
    ['executeBatch((address,uint256,bytes)[])', []],
    ['execTransaction(address,uint256,bytes,uint8,uint256,uint256,uint256,address,address,bytes)', []],
    ['execTransactionFromModule(address,uint256,bytes,uint8)', []],
    ['upgradeTo(address)', [ACCOUNT]],
    ['upgradeToAndCall(address,bytes)', [ACCOUNT, DNS]],
    ['transferOwnership(address)', [ACCOUNT]],
    ['renounceOwnership()', []],
    ['grantRole(bytes32,address)', [LABEL, ACCOUNT]],
    ['revokeRole(bytes32,address)', [LABEL, ACCOUNT]],
    ['enableModule(address)', [ACCOUNT]]
  ] as Array<[string, NameCallArg[]]>)('refuses %s as claimed-selector', (signature, args) => {
    expect(checkOne(fn(signature, args.length === 2 ? 'give-name' : 'claim-name', args, HOLDER))).toBe('claimed-selector')
  })

  it('refuses upgradeToAndCall by its selector alone: the same arguments under another name fit a shape and are taken', () => {
    expect(checkOne(fn('gift(bytes,address)', 'give-name', [DNS, ACCOUNT], read('holderOf(bytes)', ['name'], 'address')))).toBe('ok')
    expect(checkOne(fn('upgradeToAndCall(address,bytes)', 'give-name', [ACCOUNT, DNS], read('holderOf(bytes)', ['name'], 'address')))).toBe('claimed-selector')
  })

  it('refuses a forwarder that is not in the table by the types of its arguments', () => {
    for (const [signature, args] of [
      ['batch(bytes[])', [{ role: 'value', as: 'contenthash' }]],
      ['batch(address[],bytes[])', [ACCOUNT, DNS]],
      ['forward((address,uint256,bytes))', [ACCOUNT]],
      ['relay(bytes32[])', [LABEL]]
    ] as Array<[string, NameCallArg[]]>) expect(checkOne(fn(signature, 'claim-name', args, HOLDER)), signature).toBe('role-type')
  })
})

describe('a pinned contract is refused on any chain', () => {
  const declared = [fn('claim(bytes32)', 'claim-name', [LABEL], HOLDER)]

  it('refuses a token, Permit2 and Multicall3, in whatever case they are written', () => {
    for (const contract of TOKEN_CONTRACTS) expect(check(entry(declared, { address: contract })), contract).toBe('pinned-contract')
    expect(check(entry(declared, { address: PERMIT2.toLowerCase() }))).toBe('pinned-contract')
    expect(check(entry(declared, { address: MULTICALL3.toLowerCase() }))).toBe('pinned-contract')
  })

  it('refuses ENS\'s registry and NameWrapper, the Universal Resolver and a price feed', () => {
    for (const address of [
      '0x00000000000c2e074ec69a0dfb2997ba6c7d2e1e', '0xd4416b13d2b3a9abae7acd5d6c2bbdbe25686401', '0xeeeeeeee14d718c2b47d9923deab1335e144eeee',
      '0x5f4ec3df9cbd43714fe2740f5e3616155c5b8419'
    ]) expect(check(entry(declared, { address })), address).toBe('pinned-contract')
  })

  it('refuses a mainnet pin on another chain, since the same address is often deployed on several', () => {
    expect(check(entry(declared, { chainId: 11155111, address: [...TOKEN_CONTRACTS][0] as string }))).toBe('pinned-contract')
  })

  it('refuses a pinned address as the implementation of a proxy', () => {
    expect(check(entry(declared, { implementation: { address: PERMIT2.toLowerCase(), codeHash: HASH } }))).toBe('pinned-contract')
  })

  it('refuses the zero address', () => {
    expect(check(entry(declared, { address: `0x${'00'.repeat(20)}` }))).toBe('pinned-contract')
  })
})

describe('a contract another integration declares is refused, naming the first', () => {
  it('refuses the same address on the same chain', () => {
    const result = checkNameCallContract(entry(), SERVED, [{ chainId: 1, address: ADDRESS, by: 'first-integration' }], CHAINS)
    expect(result).toEqual({ ok: false, reason: 'claimed-by-another', by: 'first-integration' })
  })

  it('compares the address without regard to case and takes the same address on another chain', () => {
    expect(check(entry(EVERY_SHAPE, { address: LETTERS }), [{ chainId: 1, address: `0x${LETTERS.slice(2).toUpperCase()}`, by: 'a' }])).toBe('claimed-by-another')
    expect(check(entry(), [{ chainId: 11155111, address: ADDRESS, by: 'a' }])).toBe('ok')
    expect(check(entry(), [{ chainId: 1, address: SECOND, by: 'a' }])).toBe('ok')
  })

  it("refuses another integration's contract as the implementation", () => {
    expect(check(entry(EVERY_SHAPE, { implementation: { address: SECOND, codeHash: HASH } }), [{ chainId: 1, address: SECOND, by: 'a' }])).toBe('claimed-by-another')
  })
})

describe('an argument must have exactly one role the browser can draw', () => {
  it('refuses a parameter with no role entry, an empty entry, a role the browser does not have and one that is not an object', () => {
    for (const args of [[LABEL], [LABEL, {}], [LABEL, { role: 'amount' }], [LABEL, null], [LABEL, 'account'], [LABEL, { role: 5 }]]) {
      expect(checkOne(bad(fn('give2(bytes32,address)', 'give-name', args as NameCallArg[], HOLDER))), JSON.stringify(args)).toBe('arg-without-role')
    }
  })

  it('refuses more roles than parameters', () => {
    expect(checkOne(fn('claim2(bytes32)', 'give-name', [LABEL, ACCOUNT], HOLDER))).toBe('extra-arg')
  })

  it('refuses a function with an argument that has no role, whatever its shape would be', () => {
    expect(checkOne(fn('setThing(bytes32,uint256)', 'claim-name', [LABEL], HOLDER))).toBe('arg-without-role')
  })

  it('refuses a role used twice', () => {
    expect(checkOne(fn('swap2(bytes32,bytes32)', 'claim-name', [LABEL, LABEL], HOLDER))).toBe('role-used-twice')
    expect(checkOne(fn('swap3(address,address)', 'set-manager', [ACCOUNT, ACCOUNT], HOLDER))).toBe('role-used-twice')
    expect(checkOne(fn('swap4(string,string,bytes32)', 'set-record', [KEY, KEY, LABEL], RECORD))).toBe('role-used-twice')
  })

  it.each([
    ['a name as bytes32 on a string', 'f(string)', [LABEL]],
    ['a dns name on a string', 'f(string)', [DNS]],
    ['a string name on bytes', 'f(bytes)', [STRING_NAME]],
    ['an account on bytes32', 'f(bytes32,bytes32)', [LABEL, ACCOUNT]],
    ['an account on an address array', 'f(address[])', [ACCOUNT]],
    ['a token on a smaller integer', 'f(uint128)', [TOKEN]],
    ['a token on a signed integer', 'f(int256)', [TOKEN]],
    ['a key on bytes', 'f(bytes32,bytes)', [LABEL, KEY]],
    ['a text value on bytes', 'f(bytes32,bytes)', [LABEL, TEXT]],
    ['an address value on a string', 'f(bytes32,string)', [LABEL, { role: 'value', as: 'address' }]],
    ['a bytes32 value on bytes16', 'f(bytes32,bytes16)', [LABEL, { role: 'value', as: 'bytes32' }]],
    ['an array', 'f(bytes32[])', [LABEL]],
    ['a fixed array', 'f(bytes32[2])', [LABEL]],
    ['a tuple', 'f((bytes32,address))', [LABEL]],
    ['a bool', 'f(bytes32,bool)', [LABEL, ACCOUNT]]
  ] as Array<[string, string, NameCallArg[]]>)('refuses %s', (_what, signature, args) => {
    expect(checkOne(fn(signature.replace('f(', 'role('), 'claim-name', args, HOLDER))).toBe('role-type')
  })

  it('refuses a role with an unknown way of reading it', () => {
    expect(checkOne(fn('f1(bytes32)', 'claim-name', [{ role: 'name', as: 'utf8' } as unknown as NameCallArg], HOLDER))).toBe('role-type')
    expect(checkOne(fn('f2(bytes32,address)', 'give-name', [LABEL, { role: 'value', as: 'label-bytes32' } as unknown as NameCallArg], HOLDER))).toBe('role-type')
    expect(checkOne(fn('f3(bytes32,string)', 'set-record', [LABEL, { role: 'value' } as unknown as NameCallArg], RECORD))).toBe('role-type')
  })

  it('takes a name given as its hash on a bytes32 and on nothing else', () => {
    expect(checkOne(fn('f4(bytes32)', 'claim-name', [NAMEHASH], HOLDER))).toBe('ok')
    for (const [signature, type] of [['f5(bytes)', 'bytes'], ['f6(string)', 'string'], ['f7(address)', 'address'], ['f8(uint256)', 'uint256'], ['f9(bytes16)', 'bytes16']] as const) {
      expect(checkOne(fn(signature, 'claim-name', [NAMEHASH], HOLDER)), type).toBe('role-type')
    }
  })

  it('refuses the spelling `node`, which is not a way of reading a name', () => {
    expect(checkOne(fn('f10(bytes32)', 'claim-name', [{ role: 'name', as: 'node' } as unknown as NameCallArg], HOLDER))).toBe('role-type')
  })
})

describe('a function must fit its shape and name the reads the shape needs', () => {
  it('refuses a shape the browser does not have', () => {
    expect(checkOne(fn('moveFunds(bytes32,address)', 'transfer-token' as NameCallShape, [LABEL, ACCOUNT], HOLDER))).toBe('unknown-shape')
    expect(checkOne(fn('moveFunds2(bytes32,address)', undefined as unknown as NameCallShape, [LABEL, ACCOUNT], HOLDER))).toBe('unknown-shape')
  })

  it.each([
    ['give-name with a name only', fn('f1(bytes32)', 'give-name', [LABEL], HOLDER)],
    ['claim-name with an account too', fn('f2(bytes32,address)', 'claim-name', [LABEL, ACCOUNT], HOLDER)],
    ['set-record with no value', fn('f3(bytes32,string)', 'set-record', [LABEL, KEY], RECORD)],
    ['set-record with no name', fn('f4(string,string)', 'set-record', [KEY, TEXT], RECORD)],
    ['clear-primary with an argument', fn('f5(bytes32)', 'clear-primary', [LABEL], read('primaryOf(address)', ['signer'], 'name-string'))],
    ['unwrap with a name', fn('f6(bytes32)', 'unwrap', [LABEL], undefined, read('nameOfToken(uint256)', ['token'], 'dns-name'))],
    ['set-manager with no account', fn('f7(bytes32)', 'set-manager', [LABEL], HOLDER)],
    ['wrap with a token', fn('f8(uint256)', 'wrap', [TOKEN])]
  ])('refuses %s', (_what, declared) => {
    expect(checkOne(declared)).toBe('shape-misfit')
  })

  it('refuses a shape that needs a read when it has none, and a read a shape does not take', () => {
    expect(checkOne(fn('f9(bytes32)', 'claim-name', [LABEL]))).toBe('read-missing')
    expect(checkOne(fn('f10(uint256)', 'unwrap', [TOKEN]))).toBe('read-missing')
    expect(checkOne(fn('f11(uint256)', 'unwrap', [TOKEN], HOLDER, read('nameOfToken(uint256)', ['token'], 'dns-name')))).toBe('read-unneeded')
    expect(checkOne(fn('f12(bytes32)', 'wrap', [LABEL], HOLDER))).toBe('read-unneeded')
    expect(checkOne(fn('f13(bytes32)', 'prepare-wrap', [LABEL], undefined, HOLDER))).toBe('read-unneeded')
    expect(checkOne(fn('f14(bytes32)', 'claim-name', [LABEL], HOLDER, HOLDER))).toBe('read-unneeded')
  })

  it.each([
    ['a record read that leaves out the key the function has', fn('f1(bytes32,string)', 'clear-record', [LABEL, KEY], read('addrOf(bytes32)', ['name'], 'address'))],
    ['a read of the signer where the shape reads a name', fn('f2(bytes32)', 'claim-name', [LABEL], read('holderOf(address)', ['signer'], 'address'))],
    ['a read that asks for a key the function does not have', fn('f3(bytes32)', 'clear-record', [LABEL], RECORD)],
    ['a holder read that answers text', fn('f4(bytes32,address)', 'give-name', [LABEL, ACCOUNT], read('holderOf(bytes32)', ['name'], 'text'))],
    ['a record read that answers another kind than the value', fn('f5(bytes32,address)', 'set-record', [LABEL, { role: 'value', as: 'address' }], read('record(bytes32)', ['name'], 'text'))],
    ['a primary read of a name', fn('f6(bytes32)', 'set-primary', [LABEL], read('primaryOf(bytes32)', ['name'], 'label-bytes32'))],
    ['a primary read that answers an address', fn('f7(bytes32)', 'set-primary', [LABEL], read('primaryOf(address)', ['signer'], 'address'))],
    ['a read with a parameter the shape does not pass', fn('f8(bytes32)', 'claim-name', [LABEL], read('holderOf(bytes32,string)', ['name', 'key'], 'address'))],
    ['a read with a name used twice', fn('f9(bytes32)', 'claim-name', [LABEL], read('holderOf(bytes32,bytes32)', ['name', 'name'], 'address'))],
    ['a read whose parameter count is not its signature', fn('f10(bytes32)', 'claim-name', [LABEL], read('holderOf(bytes32,bytes32)', ['name'], 'address'))],
    ['a read that takes the name as another type than the function does', fn('f11(bytes32)', 'claim-name', [LABEL], read('holderOf(string)', ['name'], 'address'))],
    ['a read that takes the key as an integer', fn('f12(bytes32,string)', 'clear-record', [LABEL, KEY], read('record(bytes32,uint256)', ['name', 'key'], 'text'))],
    ['a read of an unwrapped token as the signer', fn('f13(uint256)', 'unwrap', [TOKEN], undefined, read('nameOfToken(address)', ['signer'], 'dns-name'))],
    ['a read that answers a value instead of a name', fn('f14(uint256)', 'unwrap', [TOKEN], undefined, read('nameOfToken(uint256)', ['token'], 'text'))],
    ['a read with a role the browser has no argument for', fn('f15(bytes32)', 'claim-name', [LABEL], read('holderOf(bytes32)', ['owner'] as unknown as NameCallRead['args'], 'address'))],
    ['a read that is not an object', fn('f16(bytes32)', 'claim-name', [LABEL], 'holderOf(bytes32)' as unknown as NameCallRead)]
  ])('refuses %s', (_what, declared) => {
    expect(checkOne(declared)).toBe('read-misfit')
  })

  it('refuses a read whose signature is not canonical', () => {
    for (const signature of ['holderOf(bytes32 name)', 'holderOf( bytes32)', 'holderOf(uint)', 'holderOf', '']) {
      expect(checkOne(fn('f1(bytes32)', 'claim-name', [LABEL], read(signature, ['name'], 'address'))), signature).toBe('read-not-canonical')
    }
  })
})

describe('a signature must be canonical and distinct', () => {
  it('refuses a signature with a space, a parameter name, an alias, a leading digit or no list', () => {
    for (const signature of ['claim(bytes32 name)', 'claim( bytes32)', 'claim(uint)', '1claim(bytes32)', 'claim', 'claim(bytes32', 'claim(bytes32))', '', 'claim(bytes32,)', 'claim(bytes33)', 'clâim(bytes32)']) {
      expect(checkOne(fn(signature, 'claim-name', [LABEL], HOLDER)), signature).toBe('signature-not-canonical')
    }
    expect(checkOne(fn(5 as unknown as string, 'claim-name', [LABEL], HOLDER))).toBe('signature-not-canonical')
  })

  it('refuses two functions of one contract with one selector', () => {
    const twice = entry([fn('claim(bytes32)', 'claim-name', [LABEL], HOLDER), fn('claim(bytes32)', 'claim-name', [LABEL], HOLDER)])
    expect(check(twice)).toBe('duplicate-selector')
  })

  it('tells the function a refusal is about, by its place in the list', () => {
    const result = checkNameCallContract(entry([EVERY_SHAPE[0] as NameCallFunction, fn('transfer(address,uint256)', 'claim-name', [], HOLDER)]), SERVED, [], CHAINS)
    expect(result).toEqual({ ok: false, reason: 'claimed-selector', function: 1 })
  })
})

describe('a namespace must be one the integration serves, and never *', () => {
  it('refuses a namespace the integration does not serve', () => {
    expect(check(entry(EVERY_SHAPE, { namespace: '.elsewhere' }))).toBe('namespace-not-served')
    expect(check(entry(EVERY_SHAPE, { namespace: 'demo' }))).toBe('namespace-not-served')
    expect(check(entry(EVERY_SHAPE, { namespace: '' }))).toBe('namespace-not-served')
  })

  it('refuses *, even for an integration that serves it', () => {
    expect(checkNameCallContract(entry(EVERY_SHAPE, { namespace: '*' }), ['*', '.demo'], [], CHAINS)).toEqual({ ok: false, reason: 'namespace-wildcard' })
  })

  it('refuses a namespace that is not plain ASCII even when the integration serves it', () => {
    for (const namespace of ['.démo', '.DEMO', '.de mo', '.demo.sub', '.', '.-demo', '.xn--demo​']) {
      expect(checkNameCallContract(entry(EVERY_SHAPE, { namespace }), [namespace], [], CHAINS), namespace).toMatchObject({ ok: false, reason: 'namespace-not-ascii' })
    }
  })

  it('refuses a namespace that is not a string', () => {
    expect(check(entry(EVERY_SHAPE, { namespace: 5 as unknown as string }))).toBe('namespace-not-served')
  })
})

describe('the chain, the address and the hashes must be well formed', () => {
  it('refuses a chain the browser runs no node for', () => {
    expect(check(entry(EVERY_SHAPE, { chainId: 137 }))).toBe('unsupported-chain')
    expect(check(entry(EVERY_SHAPE, { chainId: 1.5 }))).toBe('unsupported-chain')
    expect(check(entry(EVERY_SHAPE, { chainId: '1' as unknown as number }))).toBe('unsupported-chain')
    expect(checkNameCallContract(entry(), SERVED, [], [])).toEqual({ ok: false, reason: 'unsupported-chain' })
  })

  it('refuses an address that is not 0x and 40 lower-case digits', () => {
    for (const address of [`0x${LETTERS.slice(2).toUpperCase()}`, `0x${'aB'.repeat(20)}`, ADDRESS.slice(0, -1), `${ADDRESS}0`, ADDRESS.slice(2), `0x${'zz'.repeat(20)}`, '', ` ${ADDRESS}`, 5 as unknown as string]) {
      expect(check(entry(EVERY_SHAPE, { address })), String(address)).toBe('bad-address')
    }
  })

  it('refuses a code hash that is not 0x and 64 lower-case digits', () => {
    for (const codeHash of [`0x${'AA'.repeat(32)}`, HASH.slice(0, -1), HASH.slice(2), '0x', '', 5 as unknown as string]) {
      expect(check(entry(EVERY_SHAPE, { codeHash })), String(codeHash)).toBe('bad-code-hash')
    }
  })

  it('refuses an implementation that is malformed, points at the contract itself or carries another key', () => {
    for (const implementation of [
      { address: ADDRESS, codeHash: HASH }, { address: IMPLEMENTATION.slice(0, -1), codeHash: HASH }, { address: IMPLEMENTATION, codeHash: 'x' },
      { address: IMPLEMENTATION }, 'proxy', null, []
    ]) expect(check(entry(EVERY_SHAPE, { implementation: implementation as never })), JSON.stringify(implementation)).toBe('bad-implementation')
    expect(check(entry(EVERY_SHAPE, { implementation: { address: IMPLEMENTATION, codeHash: HASH, beacon: SECOND } as never }))).toBe('malformed')
  })
})

describe('the bounds', () => {
  const many = (count: number): NameCallFunction[] => Array.from({ length: count }, (_, index) => fn(`claim${String(index)}(bytes32)`, 'claim-name', [LABEL], HOLDER))
  const contractAt = (index: number): NameCallContract => entry([fn('claim(bytes32)', 'claim-name', [LABEL], HOLDER)], { address: `0x${String(index + 1).repeat(40)}` })

  it('says 4 contracts and 16 functions', () => {
    expect(NAME_CALL_LIMITS).toEqual({ contracts: 4, functionsPerContract: 16 })
  })

  it('takes 16 functions and refuses 17', () => {
    expect(check(entry(many(16)))).toBe('ok')
    expect(check(entry(many(17)))).toBe('too-many-functions')
  })

  it('refuses a contract with no function', () => {
    expect(check(entry([]))).toBe('no-functions')
  })

  it('takes 4 contracts and refuses 5', () => {
    const four = [0, 1, 2, 3].map(contractAt)
    expect(checkNameCallContracts(four, SERVED, [], CHAINS)).toEqual({ ok: true })
    expect(checkNameCallContracts([...four, contractAt(4)], SERVED, [], CHAINS)).toEqual({ ok: false, reason: 'too-many-contracts' })
  })

  it('refuses one address declared twice, and says which contract of the list it is about', () => {
    expect(checkNameCallContracts([contractAt(0), contractAt(1), contractAt(0)], SERVED, [], CHAINS)).toEqual({ ok: false, reason: 'duplicate-contract', contract: 2 })
    expect(checkNameCallContracts([contractAt(0), entry(EVERY_SHAPE, { namespace: '.nope', address: SECOND })], SERVED, [], CHAINS)).toEqual({ ok: false, reason: 'namespace-not-served', contract: 1 })
  })

  it('checks the list as well as each member, against the other integrations too', () => {
    expect(checkNameCallContracts([contractAt(0)], SERVED, [{ chainId: 1, address: contractAt(0).address, by: 'first' }], CHAINS)).toEqual({ ok: false, reason: 'claimed-by-another', by: 'first', contract: 0 })
    expect(checkNameCallContracts([], SERVED, [], CHAINS)).toEqual({ ok: true })
    expect(checkNameCallContracts('x' as never, SERVED, [], CHAINS)).toEqual({ ok: false, reason: 'malformed' })
  })
})

describe('a declaration that is not what the type says fails closed', () => {
  it('refuses anything that is not an object, and an object with a key the browser does not know, at every level', () => {
    for (const value of [null, undefined, 5, 'x', [], true]) expect(check(value), String(value)).toBe('malformed')
    expect(check({ ...entry(), risk: 'low' })).toBe('malformed')
    expect(check(entry([bad({ ...EVERY_SHAPE[0], risk: 'low' })]))).toBe('malformed')
    expect(checkOne(fn('f1(bytes32)', 'claim-name', [{ ...LABEL, hint: 'x' } as NameCallArg], HOLDER))).toBe('malformed')
    expect(checkOne(fn('f2(bytes32)', 'claim-name', [LABEL], { ...HOLDER, note: 'x' } as NameCallRead))).toBe('malformed')
  })

  it('refuses a declaration that lacks a key, whatever else it holds', () => {
    for (const key of ['chainId', 'address', 'codeHash', 'namespace', 'functions']) {
      const lacking: Record<string, unknown> = { ...entry() }
      delete lacking[key]
      expect(check(lacking), key).toBe('malformed')
    }
    for (const key of ['signature', 'shape', 'args']) {
      const lacking: Record<string, unknown> = { ...EVERY_SHAPE[0] }
      delete lacking[key]
      expect(checkOne(lacking), key).toBe('malformed')
    }
    expect(checkOne({ signature: 'f(bytes32)', shape: 'claim-name', args: [{ as: 'label-bytes32' }], now: HOLDER })).toBe('arg-without-role')
  })

  it('refuses a list of functions or of roles that is not a list, and a function that is not an object', () => {
    expect(check(entry('claim' as never))).toBe('malformed')
    expect(checkOne(bad({ signature: 'f(bytes32)', shape: 'claim-name', args: 'name', now: HOLDER }))).toBe('malformed')
    expect(checkOne(bad('claim(bytes32)'))).toBe('malformed')
    expect(checkOne(bad(null))).toBe('malformed')
  })

  it('refuses an own key called __proto__ and never throws', () => {
    const hostile = JSON.parse('{"chainId":1,"address":"' + ADDRESS + '","codeHash":"' + HASH + '","namespace":".demo","functions":[],"__proto__":{"x":1}}') as unknown
    expect(check(hostile)).toBe('malformed')
    for (const value of [Object.create(null), new Proxy({}, { ownKeys: () => { throw new Error('trap') } })]) expect(check(value)).toBe('malformed')
  })
})
