import { describe, expect, it } from 'vitest'
import { argumentLines, wordsOf } from '../call-words.js'
import { callViewOf } from '../call-view.js'
import { decodeIpfsStore } from '../decoders/ipfs-store.js'
import { decodeSwarmPublish } from '../decoders/swarm-publish.js'
import { payloadOfCall } from '../decoders/call-payloads.js'
import { createOfficialRegistry } from '../official/index.js'

const registry = createOfficialRegistry()
const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'

describe('callViewOf', () => {
  it('names the module, the words of the group, the section and what the core needs of an agent', () => {
    const view = callViewOf(registry, 'IPFS_0_1', 'add')
    expect(view).toMatchObject({ moduleCode: 'IPFS_0_1', fn: 'add', group: 'store', section: 'write', floor: 'gate', groupWords: 'Keep files on this computer through IPFS' })
    expect(view?.decoder).toEqual({ kind: 'builtin', id: 'ipfs-store' })
    expect(callViewOf(registry, 'IPFS_0_1', 'get')?.floor).toBe('free')
    expect(callViewOf(registry, 'ETH_NET_0_1', 'sendRawTransaction')).toMatchObject({ floor: 'gate', section: 'write' })
    expect(callViewOf(registry, 'ETH_NET_0_1', 'getBalance')?.floor).toBe('free')
    expect(callViewOf(registry, 'ETH_0_1', 'signMessage')?.floor).toBe('own-sheet')
  })

  it('is null for a code nobody defines, a function it does not have and a function outside the profile', () => {
    expect(callViewOf(registry, 'NOPE_0_1', 'add')).toBeNull()
    expect(callViewOf(registry, 'IPFS_0_1', 'nothing')).toBeNull()
    expect(callViewOf(registry, 'ETH_NET_0_1_READONLY', 'sendRawTransaction')).toBeNull()
    expect(callViewOf(registry, 'ETH_NET_0_1_READONLY', 'getBalance')?.floor).toBe('free')
  })

  it('does not follow a name that reaches a prototype', () => {
    expect(callViewOf(registry, 'IPFS_0_1', 'constructor')).toBeNull()
    expect(callViewOf(registry, 'IPFS_0_1', '__proto__')).toBeNull()
  })
})

describe('payloadOfCall', () => {
  it('makes the payload the ipfs-store decoder reads from the arguments of add, pin and unpin', () => {
    const add = payloadOfCall('ipfs-store', 'add', [new Uint8Array(812), 'note.txt'])
    expect(add === null ? null : decodeIpfsStore(add)).toBe('Keep "note.txt" (812 bytes) on this computer (IPFS)')
    const bare = payloadOfCall('ipfs-store', 'add', [new Uint8Array(3)])
    expect(bare === null ? null : decodeIpfsStore(bare)).toBe('Keep 3 bytes on this computer (IPFS)')
    const pin = payloadOfCall('ipfs-store', 'pin', [CID])
    expect(pin === null ? null : decodeIpfsStore(pin)).toBe('Keep the files of bafybeig...5fbzdi on this computer (IPFS)')
    const unpin = payloadOfCall('ipfs-store', 'unpin', [CID])
    expect(unpin === null ? null : decodeIpfsStore(unpin)).toBe('Stop keeping the files of bafybeig...5fbzdi on this computer (IPFS)')
  })

  it('makes the payload of a feed the browser is asked to make, and none for what only the browser knows', () => {
    const make = payloadOfCall('swarm-publish', 'feedCreate', ['site-feed'])
    expect(make === null ? null : decodeSwarmPublish(make)).toBe('Make a feed named "site-feed" for this site on Swarm')
    expect(payloadOfCall('swarm-publish', 'upload', [CID])).toBeNull()
    expect(payloadOfCall('swarm-publish', 'feedUpdate', ['site-feed', 'aa'])).toBeNull()
  })

  it('makes none for an argument of the wrong shape, a function it does not know or a decoder it does not know', () => {
    expect(payloadOfCall('ipfs-store', 'add', ['not bytes'])).toBeNull()
    expect(payloadOfCall('ipfs-store', 'add', [new Uint8Array(1), 7])).toBeNull()
    expect(payloadOfCall('ipfs-store', 'pin', [7])).toBeNull()
    expect(payloadOfCall('ipfs-store', 'importBegin', ['x', 1])).toBeNull()
    expect(payloadOfCall('btc-0-1', 'add', [new Uint8Array(1)])).toBeNull()
  })
})

describe('the arguments in words', () => {
  it('says each argument as it will be sent, and an optional one left out as not given', () => {
    const view = callViewOf(registry, 'IPFS_0_1', 'add')
    expect(argumentLines(view?.args ?? [], [new Uint8Array(1500), 'note.txt'])).toEqual([{ label: 'bytes', value: '1500 bytes' }, { label: 'name', value: '"note.txt"' }])
    expect(argumentLines(view?.args ?? [], [new Uint8Array(1)])).toEqual([{ label: 'bytes', value: '1 byte: 0x00' }, { label: 'name', value: 'not given' }])
  })

  it('leaves nothing out of long text, a long list or a nested record', () => {
    expect(wordsOf('x'.repeat(200), { kind: 'string', maxLength: 300 })).toBe(`"${'x'.repeat(200)}"`)
    expect(wordsOf([1, 2, 3, 4, 5, 6], { kind: 'array', items: { kind: 'integer', min: 0, max: 9 }, maxItems: 9 })).toBe('6 items: 1, 2, 3, 4, 5, 6')
    const amount = { kind: 'object' as const, fields: { value: { kind: 'string' as const, maxLength: 9 } }, optional: [] }
    const payment = { kind: 'object' as const, fields: { outputs: { kind: 'array' as const, items: { kind: 'object' as const, fields: { to: { kind: 'string' as const, maxLength: 9 }, amount }, optional: [] }, maxItems: 9 } }, optional: [] }
    expect(wordsOf({ outputs: [{ to: 'ab', amount: { value: '7' } }] }, payment)).toBe('outputs 1 item: [to "ab"; amount [value "7"]]')
    expect(wordsOf({ to: '0xab', value: '0x1' }, { kind: 'object', fields: { to: { kind: 'string', maxLength: 42 }, value: { kind: 'string', maxLength: 66 }, data: { kind: 'string', maxLength: 99 } }, optional: ['data'] })).toBe('to "0xab"; value "0x1"')
    expect(wordsOf(null, { kind: 'nullable', of: { kind: 'boolean' } })).toBe('none')
  })
})
