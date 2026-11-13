import { describe, expect, it } from 'vitest'
import type {
  NameCallArg,
  NameCallContract,
  NameCallFunction,
  NameCallRead,
  NameCallShape,
  NameResolutionIntegration,
  TunnelIntegration
} from '../integrations.js'

// What a name-resolution integration may declare about the contracts of its name system. Most claims here are
// compile-time: `npm run typecheck` fails when the types stop accepting a declaration a browser reads, and
// fails again, as an unused `@ts-expect-error`, when they start accepting one the browser must never read.

const SHAPES = [
  'claim-name', 'give-name', 'set-record', 'clear-record', 'set-manager', 'clear-manager',
  'set-primary', 'clear-primary', 'prepare-wrap', 'wrap', 'unwrap'
] as const satisfies readonly NameCallShape[]

// Fails to compile when a shape is added to `NameCallShape` and not to this list, or the reverse.
const everyShapeIsListed: Exclude<NameCallShape, typeof SHAPES[number]> extends never ? true : false = true

const holderOfName: NameCallRead = { signature: 'holderOf(bytes32)', args: ['name'], returns: 'address' }
const recordOfName: NameCallRead = { signature: 'record(bytes32,string)', args: ['name', 'key'], returns: 'text' }
const nameOfToken: NameCallRead = { signature: 'nameOf(uint256)', args: ['token'], returns: 'label-bytes32' }
const primaryOfSigner: NameCallRead = { signature: 'primaryOf(address)', args: ['signer'], returns: 'name-string' }

const label: NameCallArg = { role: 'name', as: 'label-bytes32' }
const dnsName: NameCallArg = { role: 'name', as: 'dns-name' }
const nameString: NameCallArg = { role: 'name', as: 'name-string' }
const textValue: NameCallArg = { role: 'value', as: 'text' }

const setRecord: NameCallFunction = {
  signature: 'setRecord(bytes32,string,string)',
  shape: 'set-record',
  args: [label, { role: 'key' }, textValue],
  now: recordOfName
}
const give: NameCallFunction = {
  signature: 'give(bytes32,address)',
  shape: 'give-name',
  args: [label, { role: 'account' }],
  now: holderOfName
}
const unwrap: NameCallFunction = {
  signature: 'unwrap(uint256)',
  shape: 'unwrap',
  args: [{ role: 'token' }],
  nameOf: nameOfToken
}
const setPrimary: NameCallFunction = {
  signature: 'setPrimary(string)',
  shape: 'set-primary',
  args: [nameString],
  now: primaryOfSigner
}
const clearPrimary: NameCallFunction = { signature: 'clearPrimary()', shape: 'clear-primary', args: [], now: primaryOfSigner }
const wrap: NameCallFunction = { signature: 'wrap(bytes)', shape: 'wrap', args: [dnsName] }

const registry: NameCallContract = {
  chainId: 1,
  address: `0x${'11'.repeat(20)}`,
  codeHash: `0x${'22'.repeat(32)}`,
  namespace: '.names',
  functions: [give, setPrimary, clearPrimary]
}

const behindProxy: NameCallContract = {
  chainId: 1,
  address: `0x${'33'.repeat(20)}`,
  codeHash: `0x${'44'.repeat(32)}`,
  implementation: { address: `0x${'55'.repeat(20)}`, codeHash: `0x${'66'.repeat(32)}` },
  namespace: '.names',
  functions: [setRecord, unwrap, wrap]
}

const resolver: NameResolutionIntegration = {
  type: 'name-resolution',
  id: 'example-names',
  name: 'Example names',
  namespaces: ['.names'],
  contracts: [registry, behindProxy]
}

const withoutContracts: NameResolutionIntegration = { type: 'name-resolution', id: 'plain', name: 'Plain', namespaces: ['.names'] }

describe('a name-resolution integration that declares its contracts', () => {
  it('lists every shape the browser words, and no other', () => {
    expect(everyShapeIsListed).toBe(true)
    expect(SHAPES).toHaveLength(11)
    expect(new Set(SHAPES).size).toBe(11)
  })

  it('is plain JSON, so the declaration a manifest carries is the declaration the browser hashes', () => {
    expect(JSON.parse(JSON.stringify(resolver))).toEqual(resolver)
  })

  it('may declare none: the member is optional and the other types are unchanged', () => {
    expect(withoutContracts.contracts).toBeUndefined()
  })
})

describe('what a declaration may not say, checked by the compiler', () => {
  it('names no shape outside the closed list', () => {
    // @ts-expect-error a shape is the browser's own wording, so only the listed ones exist
    const shape: NameCallShape = 'transfer-token'
    expect(shape).toBe('transfer-token')
  })

  it('gives every name argument the way the browser reads it', () => {
    // @ts-expect-error a name argument says whether it is a label, a DNS name or a full name
    const noWay: NameCallArg = { role: 'name' }
    expect(noWay.role).toBe('name')
  })

  it('types a value as one of four kinds, and only a value', () => {
    // @ts-expect-error a label is how a name is written, not a kind of value
    const labelValue: NameCallArg = { role: 'value', as: 'label-bytes32' }
    // @ts-expect-error a key, an account and a token carry no `as`
    const keyAs: NameCallArg = { role: 'key', as: 'text' }
    // @ts-expect-error a role outside the closed set
    const amount: NameCallArg = { role: 'amount' }
    expect([labelValue.role, keyAs.role, amount.role]).toEqual(['value', 'key', 'amount'])
  })

  it('reads a view function from arguments the call itself supplies', () => {
    // @ts-expect-error an argument of a read is the name, the key, the signer or the token, nothing else
    const owner: NameCallRead = { signature: 'owner()', args: ['owner'], returns: 'address' }
    // @ts-expect-error an integer is not a kind the browser draws
    const amount: NameCallRead = { signature: 'size(bytes32)', args: ['name'], returns: 'uint256' }
    expect([owner.args, amount.returns]).toEqual([['owner'], 'uint256'])
  })

  it('pins an implementation by address and code hash both', () => {
    // @ts-expect-error an implementation without the hash of its code is not checkable
    const unhashed: NameCallContract['implementation'] = { address: `0x${'55'.repeat(20)}` }
    expect(unhashed?.address).toHaveLength(42)
  })

  it('belongs to a name-resolution integration and to no other type', () => {
    // @ts-expect-error no other type declares contracts
    const tunnel: TunnelIntegration = { type: 'tunnel', id: 'tun', name: 'Tun', kinds: ['tcp'], contracts: [registry] }
    expect(tunnel.type).toBe('tunnel')
  })

  it('is read-only once written', () => {
    const copy: NameResolutionIntegration = { ...resolver }
    // @ts-expect-error a declaration is not edited after it is read
    copy.contracts = []
    expect(copy.contracts).toEqual([])
  })
})
