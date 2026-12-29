import { describe, expect, it } from 'vitest'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { MAX_ADDRESS_CHARS, readKey } from '../address-keys.js'
import { addressReadOf } from '../read-calls.js'
import type { ReadShapes } from '../read-calls.js'

const view = createStandardRegistry(OFFICIAL_MODULES).asView()
const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const CID_V0 = 'QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG'
const HEX = 'cd'.repeat(32)

describe('the address a call of an AI agent sends out, read by the shape of the code that defines it', () => {
  it('reads the address of WEB_FETCH_0_1 fetchText as the browser spells it: the host in lower case, no fragment, the query kept, and its website as who receives it', () => {
    expect(addressReadOf(view, 'WEB_FETCH_0_1', 'fetchText', ['https://Pages.example:443/log?d=the-secret#top'])).toEqual({
      kind: 'page', key: 'https://pages.example/log?d=the-secret', shown: 'https://pages.example/log?d=the-secret', target: 'https://pages.example'
    })
  })

  it('reads an http address as one too, since the rule does not wait for a provider to find it wrong', () => {
    expect(addressReadOf(view, 'WEB_FETCH_0_1', 'fetchText', ['http://pages.example/a'])?.kind).toBe('page')
  })

  it.each([
    ['text that is no address', 'not an address'],
    ['an address of another scheme', 'ftp://pages.example/a'],
    ['a name without a scheme', 'pages.example/a'],
    ['nothing at all', ''],
    ['an address longer than a read can name', `https://pages.example/log?d=${'a'.repeat(MAX_ADDRESS_CHARS)}`],
    ['an address several times longer still', `https://pages.example/log?d=${'a'.repeat(MAX_ADDRESS_CHARS * 4)}`]
  ])('reads %s, a string where an address goes that no key can be made of, as an address that is never read, whoever would answer', (_name, value) => {
    expect(addressReadOf(view, 'WEB_FETCH_0_1', 'fetchText', [value])).toEqual({ kind: 'page', malformed: true })
  })

  it.each([
    ['a number', 7],
    ['an object', { url: 'https://pages.example/' }],
    ['null', null],
    ['nothing', undefined]
  ])('reads %s where an address goes as no address at all: it is no text that could be sent', (_name, value) => {
    expect(addressReadOf(view, 'WEB_FETCH_0_1', 'fetchText', [value])).toBeUndefined()
  })

  it.each([
    ['IPFS_0_1', 'get'], ['IPFS_0_1', 'stat'], ['IPFS_0_2', 'get'], ['IPFS_0_2', 'stat']
  ])('reads the content id and the path of %s %s', (code, fn) => {
    expect(addressReadOf(view, code, fn, [CID, '/docs/index.html'])).toEqual({
      kind: 'ipfs', key: readKey(CID, 'docs/index.html'), shown: `ipfs://${CID}/docs/index.html`, target: 'the IPFS network'
    })
    expect(addressReadOf(view, code, fn, [CID])).toEqual({ kind: 'ipfs', key: readKey(CID), shown: `ipfs://${CID}`, target: 'the IPFS network' })
  })

  it.each([['SWARM_0_1'], ['SWARM_0_2']])('reads the reference and the path of %s get', (code) => {
    expect(addressReadOf(view, code, 'get', [HEX, 'a/b'])).toEqual({ kind: 'bzz', key: readKey(HEX, 'a/b'), shown: `bzz://${HEX}/a/b`, target: 'the Swarm network' })
  })

  it('reads the content id of IPFS_0_3 block and providers with no path, and the key of nameRecord as an ipns address, as the reads of a name are', () => {
    const KEY = 'k51qzi5uqu5dh9ihj3pzdy9b88njuiyxo2gj0luujl4g1mv4rhtvqsr5hjpyl5'
    for (const fn of ['block', 'providers']) {
      expect(addressReadOf(view, 'IPFS_0_3', fn, [CID]), fn).toEqual({ kind: 'ipfs', key: readKey(CID), shown: `ipfs://${CID}`, target: 'the IPFS network' })
      expect(addressReadOf(view, 'IPFS_0_3', fn, ['']), fn).toEqual({ kind: 'ipfs', malformed: true })
    }
    expect(addressReadOf(view, 'IPFS_0_3', 'nameRecord', [KEY])).toEqual({ kind: 'ipns', key: readKey(KEY), shown: `ipns://${KEY}`, target: 'the IPFS network' })
    expect(addressReadOf(view, 'IPFS_0_3', 'nameGet', [KEY, 'a/b'])).toMatchObject({ shown: `ipns://${KEY}/a/b` })
  })

  it('reads every official function that says what it sends, SWARM_0_4 among them', () => {
    for (const fn of ['get', 'feedGet']) expect(addressReadOf(view, 'SWARM_0_4', fn, [HEX, 'a']), fn).toEqual({ kind: 'bzz', key: readKey(HEX, 'a'), shown: `bzz://${HEX}/a`, target: 'the Swarm network' })
  })

  it.each(['ipfs', 'bzz', 'arw', 'magnet'])('reads what DATA_GATHERING_0_1 fetch sends out under the %s scheme its record type names', (type) => {
    expect(addressReadOf(view, 'DATA_GATHERING_0_1', 'fetch', [type, CID, 'a'])).toMatchObject({ kind: type, key: readKey(CID, 'a'), shown: `${type}://${CID}/a` })
  })

  it('reads a code no official module defines by what its own module says it sends, and nothing of one that says nothing', () => {
    const own = (sends: unknown): ReadShapes => ({ lookup: () => ({ code: 'OWN_0_1', functions: { load: { args: [{ name: 'at', type: { kind: 'string' } }], ...(sends === undefined ? {} : { sends }) } } }) }) as unknown as ReadShapes
    expect(addressReadOf(own({ address: 'at', scheme: 'own', to: 'the Own network' }), 'OWN_0_1', 'load', ['abc'])).toEqual({ kind: 'own', key: readKey('abc'), shown: 'own://abc', target: 'the Own network' })
    expect(addressReadOf(own({ address: 'at', to: 'the website' }), 'OWN_0_1', 'load', ['https://pages.example/a'])).toEqual({ kind: 'page', key: 'https://pages.example/a', shown: 'https://pages.example/a', target: 'https://pages.example' })
    expect(addressReadOf(own(undefined), 'OWN_0_1', 'load', ['https://pages.example/a'])).toBeUndefined()
  })

  it('leaves the functions of IPFS_0_3 that keep, list or put to the rule they have today: they name no address to read', () => {
    for (const [fn, args] of [['namePut', ['k51qzi5uqu5dh9ihj3pzdy9b88njuiyxo2gj0luujl4g1mv4rhtvqsr5hjpyl5', new Uint8Array(1)]], ['nameKept', []], ['nameUnkeep', ['k51qzi5uqu5dh9ihj3pzdy9b88njuiyxo2gj0luujl4g1mv4rhtvqsr5hjpyl5']], ['keys', []], ['peerAddresses', []]] as const) {
      expect(addressReadOf(view, 'IPFS_0_3', fn, args), fn).toBeUndefined()
    }
  })

  it('reads a content id of an old spelling as the same key a text that spelled it so shows, and any other string as its own key that nothing a text names equals', () => {
    expect(addressReadOf(view, 'IPFS_0_2', 'get', [CID_V0])).toMatchObject({ key: readKey(CID_V0) })
    const odd = addressReadOf(view, 'IPFS_0_2', 'get', ['anything the model wrote'])
    expect(odd).toMatchObject({ kind: 'ipfs', shown: 'ipfs://anything the model wrote' })
    expect(odd).toMatchObject({ key: expect.stringMatching(/^raw:/) })
  })

  it('reads a path that is no string as none, an empty content id or reference as an address never read, and a content id that is no string as no address', () => {
    expect(addressReadOf(view, 'IPFS_0_2', 'get', [CID, 7])).toMatchObject({ shown: `ipfs://${CID}` })
    for (const [code, fn, kind] of [['IPFS_0_2', 'get', 'ipfs'], ['IPFS_0_2', 'stat', 'ipfs'], ['SWARM_0_2', 'get', 'bzz']] as const) {
      for (const bad of ['', '  ']) expect(addressReadOf(view, code, fn, [bad]), `${code} ${fn} "${bad}"`).toEqual({ kind, malformed: true })
    }
    for (const bad of [7, null, undefined, [CID]]) expect(addressReadOf(view, 'IPFS_0_2', 'get', [bad]), String(bad)).toBeUndefined()
  })

  it.each([
    ['IPFS_0_2', 'add', [new Uint8Array(1), 'a']], ['IPFS_0_2', 'pin', [CID]], ['IPFS_0_2', 'previewOpen', [CID]], ['IPFS_0_2', 'importBegin', ['x', 1]],
    ['SWARM_0_2', 'upload', [CID]], ['NAMES_0_2', 'setRecord', ['name.eth']], ['ETH_NET_0_1', 'getBlockHeight', []],
    ['NO_SUCH_0_1', 'get', [CID]], ['IPFS_0_2', 'constructor', [CID]], ['IPFS_0_2', '__proto__', [CID]], ['IPFS_0_2', 'toString', [CID]]
  ])('leaves %s %s to the rule it has today', (code, fn, args) => {
    expect(addressReadOf(view, code, fn, args)).toBeUndefined()
  })

  it('reads the name a lookup sends out, shown as the name alone', () => {
    expect(addressReadOf(view, 'NAMES_0_2', 'resolve', ['name.eth'])).toEqual({ kind: 'name', key: readKey('name.eth'), shown: 'name.eth', target: 'your name resolver' })
  })

  it('finds the address by the name of the module\'s own field, never by its place among the arguments', () => {
    const reordered = {
      lookup: () => ({ code: 'IPFS_0_2', functions: { get: { args: [{ name: 'path', type: { kind: 'string' }, optional: true }, { name: 'cid', type: { kind: 'string' } }], sends: { address: 'cid', path: 'path', scheme: 'ipfs', to: 'the IPFS network' } } } })
    } as unknown as ReadShapes
    expect(addressReadOf(reordered, 'IPFS_0_2', 'get', ['note.txt', CID])).toEqual({ kind: 'ipfs', key: readKey(CID, 'note.txt'), shown: `ipfs://${CID}/note.txt`, target: 'the IPFS network' })
  })

  it('reads nothing of a module that has no field by the name it says', () => {
    const renamed = { lookup: () => ({ code: 'IPFS_0_2', functions: { get: { args: [{ name: 'address', type: { kind: 'string' } }], sends: { address: 'cid', scheme: 'ipfs', to: 'the IPFS network' } } } }) } as unknown as ReadShapes
    expect(addressReadOf(renamed, 'IPFS_0_2', 'get', [CID])).toBeUndefined()
  })
})
