import { afterEach, describe, expect, it } from 'vitest'
import { BUILTIN_ADDRESSES } from '../../../protocols/builtin.js'
import { creditsUnknownResolver, isFromHost, isHostReplyValue, isNameRecord } from '../host-messages.js'
import { MAX_CROSS_CHECK_DIFFERED, MAX_CROSS_CHECK_PATH, MAX_CROSS_CHECKS, MAX_SOURCE_ID, MAX_SOURCE_MESSAGE, MAX_SOURCE_NAME } from '../../../protocols/verifier-host/protocol.js'
import { clampServedFrom } from '../../../protocols/verifier-host/provenance-limits.js'

describe('isFromHost name-scheme', () => {
  it.each([
    ['swarm.eth', 'bzz'], ['sub.name.eth', 'ipfs'], ['record.eth', 'web3'],
    ['another.eth', 'yggdrasil'], ['server.eth', 'https'], ['forgotten.eth', '']
  ])('accepts %s under %s', (host, scheme) => {
    expect(isFromHost({ type: 'name-scheme', host, scheme })).toBe(true)
  })

  it.each([
    ['not a .eth name', { host: 'example.com', scheme: 'bzz' }],
    ['an address host', { host: 'bafy.bzz.orivon', scheme: 'bzz' }],
    ['a name spelled in capitals', { host: 'Swarm.eth', scheme: 'bzz' }],
    ['a trailing dot', { host: 'swarm.eth.', scheme: 'bzz' }],
    ['a scheme the browser keeps', { host: 'swarm.eth', scheme: 'gopher' }],
    ['a scheme the shell opens its own pages by', { host: 'swarm.eth', scheme: 'orivon' }],
    ['a word that could not be a scheme', { host: 'swarm.eth', scheme: 'Not A Scheme' }],
    ['a scheme with its separator', { host: 'swarm.eth', scheme: 'bzz://' }],
    ['no scheme', { host: 'swarm.eth' }],
    ['an empty scheme for an address host', { host: 'bafy.bzz.orivon', scheme: '' }],
    ['an empty scheme for a name that is not a .eth name', { host: 'example.com', scheme: '' }],
    ['a host that is not a string', { host: 5, scheme: 'bzz' }]
  ])('refuses %s', (_what, fields) => {
    expect(isFromHost({ type: 'name-scheme', ...fields })).toBe(false)
  })
})

describe('isFromHost source-held', () => {
  const held = { type: 'source-held', host: 'server.eth', row: 'https', server: 'server.example.org:8443', navigation: true }

  it.each([
    ['a held https row', held],
    ['a held http row, for a page load or a file', { ...held, row: 'http', navigation: false }],
    ['no server named', { type: 'source-held', host: 'server.eth', row: 'https', navigation: true }],
    ['a node named', { type: 'source-held', host: 'server.eth', row: 'ipfs-node', node: 'dRPC', navigation: true }],
    ['an installed resolver named', { type: 'source-held', host: 'server.eth', row: 'ipfs-node', node: 'Fixture names', resolver: true, navigation: true }]
  ])('accepts %s', (_what, message) => {
    expect(isFromHost(message)).toBe(true)
  })

  it.each([
    ['a host that is not a name the host serves', { host: 'example.com' }],
    ['an address host', { host: 'bafy.bzz.orivon' }],
    ['a name spelled in capitals', { host: 'Server.eth' }],
    ['a host that is not a string', { host: 5 }],
    ['a row the table does not have', { row: 'elsewhere' }],
    ['a row that is not a string', { row: 5 }],
    ['a server with a control character in it', { server: 'a\u202eb.example' }],
    ['a server that is empty', { server: '' }],
    ['a server longer than a host and port can be', { server: 'a'.repeat(300) }],
    ['a server that is not a string', { server: 5 }],
    ['no word on whether it was a page load', { navigation: undefined }],
    ['a page-load flag that is not a boolean', { navigation: 'yes' }],
    ['a resolver with no name', { resolver: true }],
    ['a resolver flag that is not true', { node: 'Fixture names', resolver: 'yes' }],
    ['a resolver flag of false', { node: 'Fixture names', resolver: false }]
  ])('refuses %s', (_what, fields) => {
    expect(isFromHost({ ...held, ...fields })).toBe(false)
  })
})

describe('isFromHost source-held for a page of a claimed scheme', () => {
  afterEach(() => { BUILTIN_ADDRESSES.claimSchemes([]) })
  const claim = (): void => { BUILTIN_ADDRESSES.claimSchemes([{ scheme: 'fixproto', followsNames: false, by: { row: 'p0123456789ab', name: 'Fixture protocol' } }]) }
  const held = { type: 'source-held', host: 'hello.fixproto.orivon', row: 'p0123456789ab', server: 'Fixture protocol', navigation: true }

  it('accepts the handle of the row that claims the scheme, for a name the integration serves', () => {
    claim()
    expect(isFromHost(held)).toBe(true)
    expect(isFromHost({ ...held, server: undefined })).toBe(true)
    expect(isFromHost({ ...held, navigation: false })).toBe(true)
  })

  it.each([
    ['the handle of another row', { row: 'p000000000000' }],
    ['a row of the load order, which no claimed page is read through', { row: 'https' }],
    ['the scheme\'s endpoint, which serves no page', { host: 'fixproto.orivon' }],
    ['a host of a scheme nobody claims', { host: 'hello.other.orivon' }],
    ['a name with a capital', { host: 'Hello.fixproto.orivon' }],
    ['a server with a control character in it', { server: 'a\u202eb' }],
    ['a node, which only an Ethereum name is held for', { node: 'dRPC' }]
  ])('refuses %s', (_what, fields) => {
    claim()
    expect(isFromHost({ ...held, ...fields })).toBe(false)
  })

  it('refuses it once the scheme is no longer claimed', () => {
    expect(isFromHost(held)).toBe(false)
  })
})

describe('isFromHost code-wait', () => {
  const wait = { type: 'code-wait', id: 3, code: 'ETH_NET_0_1_READONLY', onBehalfOf: 'load of bisq.eth', state: 'start' }

  it.each(['start', 'end'])('accepts a %s', (state) => {
    expect(isFromHost({ ...wait, state })).toBe(true)
  })

  it.each([
    ['a code the host does not wait on', { code: 'IPFS_0_1' }],
    ['a party that is not a load', { onBehalfOf: 'the page at https://evil.example' }],
    ['a fetch for a host with a capital or a slash', { onBehalfOf: 'fetch for Evil.example/x' }],
    ['a fetch for no host', { onBehalfOf: 'fetch for ' }],
    ['a fetch for a host past 253 characters', { onBehalfOf: `fetch for ${'a'.repeat(254)}` }],
    ['a load of a name with a space', { onBehalfOf: 'load of a b.eth' }],
    ['a load of nothing', { onBehalfOf: 'load of ' }],
    ['a load of a name with a bidi override', { onBehalfOf: 'load of a\u202eb.eth' }],
    ['a load of a name outside the punycode spelling', { onBehalfOf: 'load of Bisq.eth' }],
    ['a name past the longest a host name may be', { onBehalfOf: `load of ${'a'.repeat(254)}` }],
    ['a state that is neither', { state: 'middle' }],
    ['an id that is not a count', { id: -1 }],
    ['an id that is not a number', { id: '3' }]
  ])('refuses %s', (_what, fields) => {
    expect(isFromHost({ ...wait, ...fields })).toBe(false)
  })
})

describe('isFromHost code-call, for the lane a call serves', () => {
  const call = { type: 'code-call', id: 3, code: 'ETH_NET_0_1_READONLY', fn: 'getBlock', args: ['latest'], deadlineMs: 20_000, onBehalfOf: 'load of bisq.eth', provider: 'a1b2c3' }

  it('accepts a call with no lane, as it always was, and a call in the page lane', () => {
    expect(isFromHost(call)).toBe(true)
    expect(isFromHost({ ...call, lane: 'page' })).toBe(true)
    expect(isFromHost({ ...call, code: 'NAMES_0_1', fn: 'resolve', args: ['site.fixturens'], onBehalfOf: 'load of site.fixturens', lane: 'page', deadlineMs: 5_000 })).toBe(true)
  })

  it.each([
    ['another word', 'urgent'],
    ['the word in another case', 'Page'],
    ['a number', 1],
    ['true', true],
    ['null', null],
    ['an object', { lane: 'page' }]
  ])('refuses a lane that is %s', (_what, lane) => {
    expect(isFromHost({ ...call, lane })).toBe(false)
  })
})

describe('isFromHost code-call, for the tunnel a name resolver\'s call serves', () => {
  const asked = { type: 'code-call', id: 4, code: 'NAMES_0_1', fn: 'resolve', args: ['site.fixturens'], deadlineMs: 5_000, onBehalfOf: 'load of site.fixturens', provider: 'r1a2b3c' }

  it.each(['nym', 'socks5', 'integration'])('accepts a call that serves a website in the %s tunnel', (route) => {
    expect(isFromHost({ ...asked, route })).toBe(true)
  })

  it('accepts a call with no tunnel, as it always was', () => {
    expect(isFromHost(asked)).toBe(true)
    expect(isFromHost({ ...asked, route: undefined })).toBe(true)
  })

  it.each([
    ['another word', 'tor'],
    ['the direct route, which a call names by leaving the tunnel out', 'direct'],
    ['a word in another case', 'Nym'],
    ['a number', 1],
    ['null', null],
    ['an object', { kind: 'nym' }]
  ])('refuses a tunnel that is %s', (_what, route) => {
    expect(isFromHost({ ...asked, route })).toBe(false)
  })

  it('refuses a tunnel on a call to an Ethereum node, which the host routes itself: only a name resolver\'s call is a call that serves a website', () => {
    const node = { type: 'code-call', id: 3, code: 'ETH_NET_0_1_READONLY', fn: 'getBlock', args: ['latest'], deadlineMs: 20_000, onBehalfOf: 'load of bisq.eth', provider: 'a1b2c3' }
    expect(isFromHost(node)).toBe(true)
    expect(isFromHost({ ...node, route: 'nym' })).toBe(false)
  })
})

describe('isFromHost gather-call', () => {
  const KEY = 'k'.repeat(43)
  const ask = (call: Record<string, unknown>, over: Record<string, unknown> = {}): Record<string, unknown> =>
    ({ type: 'gather-call', id: 4, row: 'https://source.example#arw', onBehalfOf: 'load of bisq.eth', partition: KEY, deadlineMs: 5_000, call, ...over })
  const mount = { fn: 'mount', recordType: 'arw', value: 'A'.repeat(43), partition: KEY }
  const read = { fn: 'read', mountId: 'm1', path: '/index.html', offset: 0, length: 1024 }

  it.each([
    ['a mount', mount],
    ['a read', read],
    ['a read of the largest range', { ...read, length: 1024 * 1024 }],
    ['a report', { fn: 'report', mountId: 'm1' }]
  ])('accepts %s', (_what, call) => {
    expect(isFromHost(ask(call))).toBe(true)
  })

  it.each([
    ['a mount of a record type no source is asked for', { ...mount, recordType: 'https' }],
    ['a mount of an IPFS record, whose blocks the host checks and a page would only claim to have', { ...mount, recordType: 'ipfs' }],
    ['a mount of a Swarm record', { ...mount, recordType: 'bzz' }],
    ['a mount whose value is not text', { ...mount, value: 5 }],
    ['a mount whose value is empty', { ...mount, value: '' }],
    ['a mount whose value is past the longest a record holds', { ...mount, value: 'a'.repeat(2049) }],
    ['a mount whose space is not the one of the call', { ...mount, partition: 'j'.repeat(43) }],
    ['a read of a path that is not absolute', { ...read, path: 'index.html' }],
    ['a read of a path past 1024 characters', { ...read, path: `/${'a'.repeat(1024)}` }],
    ['a read of no bytes', { ...read, length: 0 }],
    ['a read past the largest range', { ...read, length: 1024 * 1024 + 1 }],
    ['a read at a negative offset', { ...read, offset: -1 }],
    ['a read of a mount id with a space', { ...read, mountId: 'm 1' }],
    ['a read of a mount id past 64 characters', { ...read, mountId: 'm'.repeat(65) }],
    ['a report of no mount', { fn: 'report' }],
    ['a call of another function', { fn: 'fetch', recordType: 'arw', value: 'A'.repeat(43) }],
    ['no call', undefined]
  ])('refuses %s', (_what, call) => {
    expect(isFromHost(ask(call as Record<string, unknown>))).toBe(false)
  })

  it.each([
    ['a row that is not a row of the load order', { row: 'not a row' }],
    ['a party that is not a load', { onBehalfOf: 'the page at https://evil.example' }],
    ['a space that is not a key', { partition: 'https://bisq.eth' }],
    ['a space past 64 characters', { partition: 'k'.repeat(65) }],
    ['no time to answer in', { deadlineMs: 0 }],
    ['more time than a call may take', { deadlineMs: 60_001 }],
    ['an id that is not a count', { id: -1 }]
  ])('refuses %s', (_what, fields) => {
    expect(isFromHost(ask(read, fields))).toBe(false)
  })

  it('accepts the calls made for a page\'s fetch, whose party names the page\'s host', () => {
    for (const call of [mount, read, { fn: 'report', mountId: 'm1' }]) expect(isFromHost(ask(call, { onBehalfOf: 'fetch for app.example' }))).toBe(true)
  })

  it('accepts the cancel of a call, and refuses one without an id', () => {
    expect(isFromHost({ type: 'gather-cancel', id: 4 })).toBe(true)
    expect(isFromHost({ type: 'gather-cancel' })).toBe(false)
  })
})

describe('isHostReplyValue, for where a site was served from', () => {
  const provenance = { host: 'a.eth', resolver: 'ens', root: { kind: 'ipfs', cid: 'bafy' }, pointers: [], ddoc: { status: 'met', refusals: [] }, mountedAt: 1 }

  it.each([undefined, {}, { source: 'ipfs-node' }, { source: 'ipfs-gateways', reason: 'a proxy is configured' }, { source: 'web3', via: { id: 'p0123456789ab', name: 'web3:// on Ethereum' } }, { source: 'web3', via: { id: 'p0123456789ab', name: 'web3:// on Ethereum', spelling: `0x${'a'.repeat(40)}:eth` } }])('accepts %j', (servedFrom) => {
    expect(isHostReplyValue('mount', { ...provenance, ...(servedFrom === undefined ? {} : { servedFrom }) })).toBe(true)
  })

  it.each([{ source: 5 }, { source: 'ipfs-node', reason: 5 }, 'node', null, { via: 'p0123456789ab' }, { via: { id: 'p0123456789ab' } }, { via: { id: 5, name: 'x' } }, { via: { id: 'p0123456789ab', name: 'a\u202eb' } }, { via: { id: 'p0123456789ab', name: 'x'.repeat(121) } }, { via: { id: 'p0123456789ab', name: 'web3:// on Ethereum', spelling: 5 } }, { via: { id: 'p0123456789ab', name: 'web3:// on Ethereum', spelling: 'x'.repeat(81) } }, { via: { id: 'p0123456789ab', name: 'web3:// on Ethereum', spelling: '' } }])('refuses %j', (servedFrom) => {
    expect(isHostReplyValue('mount', { ...provenance, servedFrom })).toBe(false)
  })
})

describe('isHostReplyValue, for the source a site was loaded through', () => {
  const provenance = { host: 'a.eth', resolver: 'ens', root: { kind: 'ipfs', cid: 'bafy' }, pointers: [], ddoc: { status: 'met', refusals: [] }, mountedAt: 1 }

  it.each([undefined, { id: 'ipfs-node', name: 'IPFS node' }, { id: 'pinning@ipfs', name: 'Pinning gateway' }])('accepts %j', (source) => {
    expect(isHostReplyValue('mount', { ...provenance, ...(source === undefined ? {} : { source }) })).toBe(true)
  })

  it.each([
    ['a name past the cap', { id: 'ipfs-node', name: 'n'.repeat(MAX_SOURCE_NAME + 1) }],
    ['a name with a control character', { id: 'ipfs-node', name: 'IPFS\u202e node' }],
    ['a name that is not text', { id: 'ipfs-node', name: 5 }],
    ['no id', { name: 'IPFS node' }],
    ['a bare string', 'ipfs-node']
  ])('refuses %s', (_what, source) => {
    expect(isHostReplyValue('mount', { ...provenance, source })).toBe(false)
  })
})

describe('isHostReplyValue, for a served-from the host clamped', () => {
  const failed = [{ source: 'ipfs-node', record: 'ipfs' as const, failure: 'unavailable' as const, sourceFault: false, message: 'm'.repeat(MAX_SOURCE_MESSAGE * 3) }]
  const reply = (servedFrom: unknown): unknown => ({ host: 'a.eth', resolver: 'ens', pointers: [], ddoc: { status: 'unchecked', refusals: [] }, mountedAt: 1, servedFrom })

  it('refuses a message past the cap, and accepts it once the host clamps it', () => {
    expect(isHostReplyValue('mount', reply({ failed }))).toBe(false)
    expect(isHostReplyValue('mount', reply(clampServedFrom({ failed })))).toBe(true)
  })
})

describe('isHostReplyValue, for the widened record model', () => {
  const base = { host: 'a.eth', resolver: 'ens', root: { kind: 'ipfs', cid: 'bafy' }, pointers: [], ddoc: { status: 'met', refusals: [] }, mountedAt: 1 }
  const onChain = { via: 'chain', block: 5, offchain: false, answeredBy: { id: 'helios', provider: 'Helios', proven: true } }
  const mount = (fields: Record<string, unknown>): boolean => isHostReplyValue('mount', { ...base, ...fields })
  const stepWith = (pointer: unknown, extra: Record<string, unknown> = {}): unknown => ({ step: 'contenthash', name: 'a.eth', pointer, provenance: onChain, ...extra })

  it.each([
    { kind: 'url', scheme: 'https', url: 'https://example.com/site' },
    { kind: 'url', scheme: 'http', url: 'http://example.com/' },
    { kind: 'arweave', id: `${'abc_def-1'.repeat(4)}abc_def` },
    { kind: 'magnet', infohash: 'a'.repeat(40), version: 1 },
    { kind: 'magnet', infohash: 'b'.repeat(64), version: 2 },
    { kind: 'ethfs', pointer: `0x${'d'.repeat(40)}` },
    { kind: 'web3', address: `0x${'d'.repeat(40)}`, chain: 'eth' },
    { kind: 'web3', address: `0x${'d'.repeat(40)}`, chain: 'es-m' },
    { kind: 'web3', address: `0x${'d'.repeat(40)}`, chain: 'oeth' },
    { kind: 'ddoc-root', bundleHash: `sha256:${'c'.repeat(64)}` },
    { kind: 'link', url: 'https://example.com/about' }
  ])('accepts the pointer %j', (pointer) => {
    expect(mount({ pointers: [stepWith(pointer)] })).toBe(true)
  })

  it.each([
    { kind: 'url', scheme: 'ftp', url: 'ftp://example.com/' },
    { kind: 'url', scheme: 'https', url: '' },
    { kind: 'url', scheme: 'https', url: `https://example.com/${'a'.repeat(2100)}` },
    { kind: 'url', scheme: 'https' },
    { kind: 'arweave', id: 5 },
    { kind: 'arweave', id: 'a'.repeat(129) },
    { kind: 'arweave', id: 'a'.repeat(42) },
    { kind: 'url', scheme: 'https', url: 'http://example.com/' },
    { kind: 'url', scheme: 'https', url: 'not a url' },
    { kind: 'link', url: 'javascript:alert(1)' },
    { kind: 'magnet', infohash: 'a'.repeat(64), version: 1 },
    { kind: 'magnet', infohash: 'A'.repeat(40), version: 1 },
    { kind: 'magnet', infohash: 'a'.repeat(40), version: 3 },
    { kind: 'magnet', infohash: 'a'.repeat(40) },
    { kind: 'ethfs', pointer: 'd'.repeat(40) },
    { kind: 'ethfs', pointer: `0x${'D'.repeat(40)}` },
    { kind: 'ethfs', pointer: `0x${'d'.repeat(39)}` },
    { kind: 'ethfs', pointer: `0x${'d'.repeat(41)}` },
    { kind: 'ethfs' },
    { kind: 'web3', address: `0x${'D'.repeat(40)}`, chain: 'eth' },
    { kind: 'web3', address: `0x${'d'.repeat(39)}`, chain: 'eth' },
    { kind: 'web3', address: `0x${'d'.repeat(40)}`, chain: 'OETH' },
    { kind: 'web3', address: `0x${'d'.repeat(40)}`, chain: '' },
    { kind: 'web3', address: `0x${'d'.repeat(40)}`, chain: 'a'.repeat(33) },
    { kind: 'web3', address: `0x${'d'.repeat(40)}` },
    { kind: 'web3', chain: 'eth' },
    ...[5, null].map((pointer) => ({ kind: 'ethfs', pointer })),
    { kind: 'ddoc-root', bundleHash: '' },
    { kind: 'ddoc-root', bundleHash: 'c'.repeat(64) },
    { kind: 'ddoc-root', bundleHash: `sha256:${'c'.repeat(129)}` },
    { kind: 'link', url: 7 },
    { kind: 'link' }
  ])('refuses the malformed or oversize pointer %j', (pointer) => {
    expect(mount({ pointers: [stepWith(pointer)] })).toBe(false)
  })

  it.each([
    { kind: 'dnslink', domain: 'docs.example' },
    { kind: 'dnslink', domain: 'docs.example', target: '/ipfs/bafy' },
    { kind: 'dnslink', domain: 'docs.example', target: `/ipns/${'a'.repeat(2042)}` },
    { kind: 'dnslink', domain: 'docs.example', target: '/arw/abc' }
  ])('accepts the DNSLink pointer %j', (pointer) => {
    expect(mount({ pointers: [stepWith(pointer)] })).toBe(true)
  })

  it.each([
    ['not starting with a slash', 'ipfs/bafy'],
    ['empty', ''],
    ['past 2048 characters', `/ipns/${'a'.repeat(2043)}`],
    ['with a space', '/ipfs/a b'],
    ['with a bidi override', '/ipfs/a\u202eb'],
    ['not a string', 5]
  ])('refuses a DNSLink target %s', (_what, target) => {
    expect(mount({ pointers: [stepWith({ kind: 'dnslink', domain: 'docs.example', target })] })).toBe(false)
  })

  it('accepts the name of the source that followed a mutable hop, and refuses one that cannot be shown or is not a string', () => {
    const hop = { step: 'ipns-record', key: 'k51abc', sequence: 7n, target: '/ipfs/bafy' }
    expect(mount({ pointers: [stepWith({ kind: 'ipfs', cid: 'bafy' }), { ...hop, viaSource: 'Arweave example' }] })).toBe(true)
    expect(mount({ pointers: [stepWith({ kind: 'ipfs', cid: 'bafy' }), { step: 'dnslink', domain: 'docs.example', target: '/ipfs/bafy', viaSource: 'Arweave example' }] })).toBe(true)
    for (const viaSource of ['', 5, 'a'.repeat(200), 'a\u202eb']) {
      expect(mount({ pointers: [stepWith({ kind: 'ipfs', cid: 'bafy' }), { ...hop, viaSource }] }), String(viaSource).slice(0, 8)).toBe(false)
    }
  })

  it('accepts a step that names its record type, and refuses an unknown one', () => {
    expect(mount({ pointers: [stepWith({ kind: 'ipfs', cid: 'bafy' }, { record: 'ipfs' })] })).toBe(true)
    expect(mount({ pointers: [stepWith({ kind: 'ipfs', cid: 'bafy' }, { record: 'torrent' })] })).toBe(false)
  })

  it('accepts a DDOC bundle root and no root, and refuses a malformed root', () => {
    expect(mount({ root: { kind: 'ddoc', bundleHash: `sha256:${'d'.repeat(64)}` } })).toBe(true)
    expect(mount({ root: { kind: 'ddoc', bundleHash: 'd'.repeat(64) } })).toBe(false)
    expect(mount({ root: { kind: 'ddoc' } })).toBe(false)
    expect(mount({ root: { kind: 'ftp', cid: 'x' } })).toBe(false)
    const { root: _root, ...withoutRoot } = base
    expect(isHostReplyValue('mount', withoutRoot)).toBe(true)
  })

  it('accepts a reported identity as the root, and refuses an empty, oversize, mistyped or doubled one', () => {
    expect(mount({ root: { identity: `btih:${'0a'.repeat(20)}` } })).toBe(true)
    expect(mount({ root: { identity: 'a'.repeat(128) } })).toBe(true)
    expect(mount({ root: { identity: '' } })).toBe(false)
    expect(mount({ root: { identity: 'a'.repeat(129) } })).toBe(false)
    expect(mount({ root: { identity: 7 } })).toBe(false)
    for (const bad of ['btih: x', 'btih:a\nb', 'btih:\u00e9', 'btih:a\u0007b', 'btih:a\rb']) expect(mount({ root: { identity: bad } })).toBe(false)
    expect(mount({ root: { identity: `btih:${'0a'.repeat(20)}`, kind: 'ipfs', cid: 'bafy' } })).toBe(false)
  })

  it('accepts an unchecked report, and refuses one without its refusals', () => {
    expect(mount({ ddoc: { status: 'unchecked', refusals: [] } })).toBe(true)
    expect(mount({ ddoc: { status: 'unchecked' } })).toBe(false)
  })

  it('accepts a served-from that names a row, and refuses a malformed one', () => {
    const failed = { source: 'ipfs-node', record: 'contenthash', failure: 'unavailable', sourceFault: false, message: 'no peers' }
    expect(mount({ servedFrom: { source: 'https', record: 'https', checks: 'unchecked', failed: [failed] } })).toBe(true)
    expect(mount({ servedFrom: { source: 'owner', record: 'contenthash', checks: 'verified' } })).toBe(true)
    expect(mount({ servedFrom: { source: 'https', checks: 'trusted' } })).toBe(false)
    expect(mount({ servedFrom: { source: 'https', record: 'carrier-pigeon' } })).toBe(false)
    expect(mount({ servedFrom: { source: 5 } })).toBe(false)
    expect(mount({ servedFrom: { failed: [{ ...failed, failure: 'exploded' }] } })).toBe(false)
    expect(mount({ servedFrom: { failed: [{ ...failed, sourceFault: 'yes' }] } })).toBe(false)
    expect(mount({ servedFrom: { failed: [{ ...failed, message: 'x'.repeat(2000) }] } })).toBe(false)
    expect(mount({ servedFrom: { failed: 'none' } })).toBe(false)
  })

  it('accepts rows, and refuses a malformed one', () => {
    expect(mount({ rows: [{ row: 'owner', record: 'contenthash' }, { row: 'ipfs-gateways', record: 'ipfs' }] })).toBe(true)
    expect(mount({ rows: [{ row: 'owner' }] })).toBe(false)
    expect(mount({ rows: [{ row: 'owner', record: 'nope' }] })).toBe(false)
    expect(mount({ rows: 'owner' })).toBe(false)
  })

  it('accepts the report of a cross-check, within its caps, and refuses a malformed one', () => {
    expect(mount({ crossCheck: { compared: 0, differed: [] } })).toBe(true)
    expect(mount({ crossCheck: { with: 'swarm-node', compared: 12, differed: [{ path: '/app.js' }], failed: 'it has no /x.js' } })).toBe(true)
    expect(mount({ crossCheck: { with: 'swarm-node', compared: MAX_CROSS_CHECKS, differed: Array.from({ length: MAX_CROSS_CHECK_DIFFERED }, (_, i) => ({ path: `/f${String(i)}` })) } })).toBe(true)
    expect(mount({ crossCheck: 'swarm-node' })).toBe(false)
    expect(mount({ crossCheck: { compared: 0 } })).toBe(false)
    expect(mount({ crossCheck: { compared: 1.5, differed: [] } })).toBe(false)
    expect(mount({ crossCheck: { compared: -1, differed: [] } })).toBe(false)
    expect(mount({ crossCheck: { compared: MAX_CROSS_CHECKS + 1, differed: [] } })).toBe(false)
    expect(mount({ crossCheck: { with: '', compared: 0, differed: [] } })).toBe(false)
    expect(mount({ crossCheck: { with: 'r'.repeat(MAX_SOURCE_ID + 1), compared: 0, differed: [] } })).toBe(false)
    expect(mount({ crossCheck: { compared: 1, differed: Array.from({ length: MAX_CROSS_CHECK_DIFFERED + 1 }, (_, i) => ({ path: `/f${String(i)}` })) } })).toBe(false)
    expect(mount({ crossCheck: { compared: 1, differed: [{ path: '' }] } })).toBe(false)
    expect(mount({ crossCheck: { compared: 1, differed: [{ path: `/${'a'.repeat(MAX_CROSS_CHECK_PATH)}` }] } })).toBe(false)
    expect(mount({ crossCheck: { compared: 1, differed: [{ path: '/a\u202eb' }] } })).toBe(false)
    expect(mount({ crossCheck: { compared: 1, differed: ['/app.js'] } })).toBe(false)
    expect(mount({ crossCheck: { compared: 0, differed: [], failed: 'x'.repeat(MAX_SOURCE_MESSAGE + 1) } })).toBe(false)
    expect(mount({ crossCheck: { compared: 0, differed: [], failed: 5 } })).toBe(false)
  })
})

describe('isNameRecord', () => {
  const record = { type: 'ipfs', key: 'content.ipfs', pointer: { kind: 'ipfs', cid: 'bafy' }, provenance: { via: 'chain', block: 5, offchain: false, answeredBy: { id: 'helios', provider: 'Helios', proven: true } } }

  it('accepts a record with and without a key', () => {
    expect(isNameRecord(record)).toBe(true)
    const { key: _key, ...withoutKey } = record
    expect(isNameRecord({ ...withoutKey, type: 'contenthash' })).toBe(true)
  })

  it('accepts a DNSLink value record and the DDOC record of the domain itself', () => {
    const provenance = { via: 'address' }
    expect(isNameRecord({ type: 'ipfs', key: 'dnslink', pointer: { kind: 'dnslink', domain: 'docs.example', target: '/ipfs/bafy' }, provenance })).toBe(true)
    expect(isNameRecord({ type: 'ddoc', key: 'ddoc-txt', pointer: { kind: 'ddoc-root', bundleHash: `sha256:${'c'.repeat(64)}` }, provenance: { via: 'dns', domain: 'docs.example' } })).toBe(true)
  })

  it('accepts a key of 64 characters and refuses one of 65', () => {
    expect(isNameRecord({ ...record, key: 'k'.repeat(64) })).toBe(true)
    expect(isNameRecord({ ...record, key: 'k'.repeat(65) })).toBe(false)
  })

  it('accepts a node that cannot prove its answers, named as the person sees it', () => {
    expect(isNameRecord({ ...record, provenance: { via: 'chain', block: 5, offchain: false, answeredBy: { id: 'drpc', provider: 'dRPC', proven: false } } })).toBe(true)
  })

  it.each([
    ['no node', { via: 'chain', block: 5, offchain: false }],
    ['a node with no name', { via: 'chain', block: 5, offchain: false, answeredBy: { id: 'drpc', provider: '', proven: true } }],
    ['a node name past 64 characters', { via: 'chain', block: 5, offchain: false, answeredBy: { id: 'drpc', provider: 'n'.repeat(65), proven: true } }],
    ['a node name with a zero-width character', { via: 'chain', block: 5, offchain: false, answeredBy: { id: 'drpc', provider: 'dR\u200bPC', proven: true } }],
    ['a node name with a bidi override', { via: 'chain', block: 5, offchain: false, answeredBy: { id: 'drpc', provider: 'dRPC\u202e', proven: true } }],
    ['a node with no id', { via: 'chain', block: 5, offchain: false, answeredBy: { provider: 'dRPC', proven: true } }],
    ['a node name with a control character', { via: 'chain', block: 5, offchain: false, answeredBy: { id: 'drpc', provider: 'dRPC\n', proven: true } }],
    ['a node whose level is not a boolean', { via: 'chain', block: 5, offchain: false, answeredBy: { id: 'drpc', provider: 'dRPC', proven: 'yes' } }]
  ])('refuses a chain record with %s', (_what, provenance) => {
    expect(isNameRecord({ ...record, provenance })).toBe(false)
  })

  it.each([{ type: 'torrent' }, { key: 5 }, { pointer: { kind: 'nothing' } }, { provenance: { via: 'rumour' } }])('refuses %j', (fields) => {
    expect(isNameRecord({ ...record, ...fields })).toBe(false)
  })
})

describe('isHostReplyValue, for an Ethereum read', () => {
  const answered = { ok: true, result: '0xde0b6b3a7640000', answeredBy: { provider: 'helios', proven: true, block: 256 } }
  const reply = (fields: Record<string, unknown>): boolean => isHostReplyValue('eth-rpc', { ...answered, ...fields })

  it('accepts an answer, with or without the block, and a lookup that was not followed', () => {
    expect(isHostReplyValue('eth-rpc', answered)).toBe(true)
    expect(reply({ answeredBy: { provider: 'fixture', proven: false } })).toBe(true)
    expect(reply({ answeredBy: { provider: 'helios', proven: true, block: 9, network: 'sepolia' } })).toBe(true)
    expect(reply({ answeredBy: { provider: 'fixture', proven: false, network: 'hoodi' } })).toBe(true)
    expect(reply({ result: null, offchainLookup: '0x556f1830' })).toBe(true)
    expect(reply({ result: { number: '0x1', transactions: [{ hash: '0x2' }], gasUsedRatio: [0.5] } })).toBe(true)
  })

  it('accepts a failure of each kind, with the data of a revert', () => {
    for (const failure of ['refused', 'unavailable', 'unverifiable', 'reverted', 'failed', 'rejected', 'undetermined']) expect(isHostReplyValue('eth-rpc', { ok: false, failure, reason: 'why' })).toBe(true)
    expect(isHostReplyValue('eth-rpc', { ok: false, failure: 'reverted', reason: 'why', data: '0x08c379a0' })).toBe(true)
  })

  it.each([
    ['a flag that is not one', { ok: 'yes' }],
    ['an unknown provider', { answeredBy: { provider: 'infura', proven: true } }],
    ['a proven flag that is not one', { answeredBy: { provider: 'helios', proven: 'yes' } }],
    ['a negative block', { answeredBy: { provider: 'helios', proven: true, block: -1 } }],
    ['a network that is not a test network', { answeredBy: { provider: 'helios', proven: true, network: 'goerli' } }],
    ['mainnet named, which an answer leaves out', { answeredBy: { provider: 'helios', proven: true, network: 'mainnet' } }],
    ['no answeredBy', { answeredBy: undefined }],
    ['a lookup that is not hex', { offchainLookup: 'not hex' }],
    ['a lookup that is not text', { offchainLookup: 7 }],
    ['no result', { result: undefined }],
    ['a function as the result', { result: () => 1 }],
    ['a bigint as the result', { result: 10n }],
    ['NaN as the result', { result: Number.NaN }],
    ['a Map as the result', { result: new Map() }]
  ])('refuses %s', (_what, fields) => {
    expect(reply(fields)).toBe(false)
  })

  it('refuses a failure with an unknown kind, a reason past the limit, or data that is not hex', () => {
    expect(isHostReplyValue('eth-rpc', { ok: false, failure: 'weird', reason: 'why' })).toBe(false)
    expect(isHostReplyValue('eth-rpc', { ok: false, failure: 'failed', reason: 'x'.repeat(1025) })).toBe(false)
    expect(isHostReplyValue('eth-rpc', { ok: false, failure: 'reverted', reason: 'why', data: 'nope' })).toBe(false)
    expect(isHostReplyValue('eth-rpc', null)).toBe(false)
  })

  it('refuses an answer nested deeper than a reply may be, or holding more nodes', () => {
    let deep: unknown = 'x'
    for (let i = 0; i < 20; i++) deep = [deep]
    expect(reply({ result: deep })).toBe(false)
    expect(reply({ result: Array.from({ length: 100_001 }, () => 1) })).toBe(false)
    expect(reply({ result: Array.from({ length: 1000 }, () => 1) })).toBe(true)
  })

  it('does not take an Ethereum answer for any other kind of reply', () => {
    expect(isHostReplyValue('mount', answered)).toBe(false)
    expect(isHostReplyValue('status', answered)).toBe(false)
  })
})

describe('isHostReplyValue, for a read or a keep for a principal\'s code', () => {
  const cid = `b${'a'.repeat(58)}`
  const failed = { ok: false, failure: 'unverifiable', reason: 'a block failed its hash' }

  it('accepts the bytes of a file within the limit, and a failure of each kind', () => {
    for (const kind of ['ipfs-get', 'swarm-get'] as const) {
      expect(isHostReplyValue(kind, { ok: true, bytes: new Uint8Array(4) })).toBe(true)
      expect(isHostReplyValue(kind, failed)).toBe(true)
    }
    for (const failure of ['refused', 'unavailable', 'unverifiable', 'not-found', 'limit']) expect(isHostReplyValue('ipfs-get', { ok: false, failure, reason: 'why' })).toBe(true)
  })

  it('accepts the typed entries of a folder and a file with none, and refuses entries past the limits or shaped wrong', () => {
    const entry = { name: 'a.txt', kind: 'file', size: 3 }
    expect(isHostReplyValue('ipfs-folder', { ok: true, kind: 'folder', entries: [entry, { name: 'docs', kind: 'folder', size: 0 }, { name: 'x', kind: 'other', size: 0 }], more: false })).toBe(true)
    expect(isHostReplyValue('ipfs-folder', { ok: true, kind: 'file', entries: [], more: false })).toBe(true)
    expect(isHostReplyValue('ipfs-folder', failed)).toBe(true)
    expect(isHostReplyValue('ipfs-folder', { ok: true, kind: 'folder', entries: Array.from({ length: 1001 }, () => entry), more: true })).toBe(false)
    expect(isHostReplyValue('ipfs-folder', { ok: true, kind: 'folder', entries: [{ ...entry, name: 'n'.repeat(1025) }], more: false })).toBe(false)
    expect(isHostReplyValue('ipfs-folder', { ok: true, kind: 'folder', entries: [{ ...entry, kind: 'link' }], more: false })).toBe(false)
    expect(isHostReplyValue('ipfs-folder', { ok: true, kind: 'folder', entries: [{ ...entry, size: -1 }], more: false })).toBe(false)
    expect(isHostReplyValue('ipfs-folder', { ok: true, kind: 'folder', entries: 'all', more: false })).toBe(false)
    expect(isHostReplyValue('ipfs-folder', { ok: true, kind: 'folder', entries: [] })).toBe(false)
  })

  it('accepts what a fetch of a record answers: the bytes, a content type a page may be told, and the identity', () => {
    const fetched = { ok: true, bytes: new Uint8Array(4), identity: `arw:${'A'.repeat(43)}` }
    expect(isHostReplyValue('record-fetch', fetched)).toBe(true)
    expect(isHostReplyValue('record-fetch', { ...fetched, contentType: 'text/plain' })).toBe(true)
    expect(isHostReplyValue('record-fetch', { ...fetched, servedBy: 'Arweave example' })).toBe(true)
    expect(isHostReplyValue('record-fetch', failed)).toBe(true)
  })

  it('refuses a fetch\'s answer without its identity, with a content type a page must not be told, or with bytes past the limit', () => {
    const fetched = { ok: true, bytes: new Uint8Array(4), identity: `cid:${cid}` }
    expect(isHostReplyValue('record-fetch', { ok: true, bytes: new Uint8Array(4) })).toBe(false)
    expect(isHostReplyValue('record-fetch', { ...fetched, identity: 'has a space' })).toBe(false)
    expect(isHostReplyValue('record-fetch', { ...fetched, identity: 'x'.repeat(129) })).toBe(false)
    for (const contentType of ['', 'text/\nplain', 'a'.repeat(129), 5]) expect(isHostReplyValue('record-fetch', { ...fetched, contentType }), String(contentType)).toBe(false)
    expect(isHostReplyValue('record-fetch', { ...fetched, bytes: new Uint8Array(4 * 1024 * 1024 + 1) })).toBe(false)
    for (const servedBy of ['', 'two\nlines', 'a'.repeat(121), 5]) expect(isHostReplyValue('record-fetch', { ...fetched, servedBy }), String(servedBy)).toBe(false)
  })

  it('refuses bytes past the limit, bytes that are not bytes, and a failure with an unknown kind or a reason past the limit', () => {
    expect(isHostReplyValue('ipfs-get', { ok: true, bytes: new Uint8Array(4 * 1024 * 1024 + 1) })).toBe(false)
    expect(isHostReplyValue('ipfs-get', { ok: true, bytes: 'abc' })).toBe(false)
    expect(isHostReplyValue('ipfs-get', { ok: true })).toBe(false)
    expect(isHostReplyValue('ipfs-get', { ok: false, failure: 'weird', reason: 'why' })).toBe(false)
    expect(isHostReplyValue('ipfs-get', { ok: false, failure: 'limit', reason: 'x'.repeat(1025) })).toBe(false)
    expect(isHostReplyValue('ipfs-get', null)).toBe(false)
  })

  it('accepts a CID the host hands out and refuses any other text', () => {
    expect(isHostReplyValue('ipfs-add', { ok: true, cid })).toBe(true)
    expect(isHostReplyValue('ipfs-add', { ok: true, cid: 'QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG' })).toBe(false)
    expect(isHostReplyValue('ipfs-add', { ok: true, cid: `${cid}/../x` })).toBe(false)
    expect(isHostReplyValue('ipfs-add', failed)).toBe(true)
  })

  it('accepts a pin with its counts and a list of pins, and refuses a malformed one', () => {
    expect(isHostReplyValue('ipfs-pin', { ok: true, pin: { cid, blocks: 3, bytes: 900 } })).toBe(true)
    expect(isHostReplyValue('ipfs-pin', { ok: true, pin: { cid } })).toBe(true)
    expect(isHostReplyValue('ipfs-pin', { ok: true, pin: { cid, blocks: -1 } })).toBe(false)
    expect(isHostReplyValue('ipfs-pin', { ok: true, pin: { cid: 'x' } })).toBe(false)
    expect(isHostReplyValue('ipfs-pins', { ok: true, pins: [{ cid }, { cid, bytes: 5 }] })).toBe(true)
    expect(isHostReplyValue('ipfs-pins', { ok: true, pins: Array.from({ length: 1001 }, () => ({ cid })) })).toBe(false)
    expect(isHostReplyValue('ipfs-pins', { ok: true, pins: 'all' })).toBe(false)
  })

  it('accepts what the node answers to an announce and a name, each shape within its bounds, and refuses a malformed one', () => {
    const name = 'k51qzi5uqu5dlvj2baxnqndepeb86cbk3ng7n3i46uzyxzyqj2xjonzllnv0v8'
    const published = (answer: unknown): unknown => ({ ok: true, published: answer })
    expect(isHostReplyValue('ipfs-publish', published({ op: 'provide', cid, blocks: 3, bytes: 900 }))).toBe(true)
    expect(isHostReplyValue('ipfs-publish', published({ op: 'provide', cid, blocks: 3 }))).toBe(false)
    expect(isHostReplyValue('ipfs-publish', published({ op: 'provide', cid: 'x', blocks: 3, bytes: 9 }))).toBe(false)
    expect(isHostReplyValue('ipfs-publish', published({ op: 'unprovide', cid }))).toBe(true)
    expect(isHostReplyValue('ipfs-publish', published({ op: 'provided', reachable: true, provided: [{ cid, announced: null }, { cid, announced: 5 }] }))).toBe(true)
    expect(isHostReplyValue('ipfs-publish', published({ op: 'provided', reachable: 'yes', provided: [] }))).toBe(false)
    expect(isHostReplyValue('ipfs-publish', published({ op: 'provided', reachable: true, provided: Array.from({ length: 1025 }, () => ({ cid, announced: null })) }))).toBe(false)
    for (const punch of ['checking', 'ready', 'symmetric-nat', 'no-public-relay']) expect(isHostReplyValue('ipfs-publish', published({ op: 'provided', reachable: true, provided: [], punch })), punch).toBe(true)
    for (const punch of ['punched', 'off ', 3, null, {}]) expect(isHostReplyValue('ipfs-publish', published({ op: 'provided', reachable: true, provided: [], punch })), JSON.stringify(punch)).toBe(false)
    expect(isHostReplyValue('ipfs-publish', published({ op: 'key-create', label: 'site', name }))).toBe(true)
    expect(isHostReplyValue('ipfs-publish', published({ op: 'key-create', label: 'a label', name }))).toBe(false)
    expect(isHostReplyValue('ipfs-publish', published({ op: 'key-create', label: 'site', name: 'not a name' }))).toBe(false)
    expect(isHostReplyValue('ipfs-publish', published({ op: 'keys', keys: [{ label: 'site', name, cid: null, sequence: null, published: null }, { label: 'b', name, cid, sequence: 2, published: 9 }] }))).toBe(true)
    expect(isHostReplyValue('ipfs-publish', published({ op: 'keys', keys: [{ label: 'site', name }] }))).toBe(false)
    expect(isHostReplyValue('ipfs-publish', published({ op: 'name-publish', name, cid, sequence: 1, peers: 2 }))).toBe(true)
    expect(isHostReplyValue('ipfs-publish', published({ op: 'name-publish', name, cid, sequence: -1, peers: 2 }))).toBe(false)
    const publishing = { op: 'publishing', keys: 'sealed', plainLeft: false, roots: 2, names: 1, republishes: { ok: 4, 'no-peer': 1, failed: 0, skipped: 2 } }
    for (const keys of ['sealed', 'memory', 'locked']) expect(isHostReplyValue('ipfs-publish', published({ ...publishing, keys }))).toBe(true)
    const punching = { state: 'ready', relaysKnown: 4, relaysHeld: 2, punched: 1, failed: 0 }
    expect(isHostReplyValue('ipfs-publish', published({ ...publishing, punch: punching }))).toBe(true)
    for (const bad of [{ ...punching, state: 'punched' }, { ...punching, punched: -1 }, { ...punching, failed: 0.5 }, { ...punching, relaysKnown: '4' }, { state: 'ready' }, 'ready', null]) expect(isHostReplyValue('ipfs-publish', published({ ...publishing, punch: bad })), JSON.stringify(bad)).toBe(false)
    expect(isHostReplyValue('ipfs-publish', published({ ...publishing, keys: 'plain' }))).toBe(false)
    expect(isHostReplyValue('ipfs-publish', published({ ...publishing, keys: undefined }))).toBe(false)
    expect(isHostReplyValue('ipfs-publish', published({ ...publishing, plainLeft: 'false' }))).toBe(false)
    expect(isHostReplyValue('ipfs-publish', published({ ...publishing, roots: -1 }))).toBe(false)
    expect(isHostReplyValue('ipfs-publish', published({ ...publishing, names: 0.5 }))).toBe(false)
    expect(isHostReplyValue('ipfs-publish', published({ ...publishing, roots: Number.MAX_SAFE_INTEGER + 1 }))).toBe(false)
    expect(isHostReplyValue('ipfs-publish', published({ ...publishing, republishes: undefined }))).toBe(false)
    expect(isHostReplyValue('ipfs-publish', published({ ...publishing, republishes: { ok: 1, 'no-peer': 0, failed: 0 } }))).toBe(false)
    expect(isHostReplyValue('ipfs-publish', published({ ...publishing, republishes: { ok: 1, 'no-peer': -1, failed: 0, skipped: 0 } }))).toBe(false)
    expect(isHostReplyValue('ipfs-publish', published({ op: 'something-else' }))).toBe(false)
    expect(isHostReplyValue('ipfs-publish', published('done'))).toBe(false)
    expect(isHostReplyValue('ipfs-publish', failed)).toBe(true)
  })
})

describe('isFromHost status, for how far the computer\'s clock is behind or ahead', () => {
  const synced = { state: 'synced', block: 1, at: 2 }

  it.each([undefined, 0, 90_000, -90_000])('accepts a lead of %j', (clockLeadMs) => {
    expect(isFromHost({ type: 'status', status: { ...synced, ...(clockLeadMs === undefined ? {} : { clockLeadMs }) } })).toBe(true)
  })

  it.each(['x', Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, null])('refuses a lead of %j', (clockLeadMs) => {
    expect(isFromHost({ type: 'status', status: { ...synced, clockLeadMs } })).toBe(false)
  })
})

describe('isFromHost status, for a failure caused by a missing bootstrap', () => {
  const failed = { state: 'failed', reason: 'x', retryAt: 1 }

  it.each([undefined, true])('accepts bootstrapMissing %j', (bootstrapMissing) => {
    expect(isFromHost({ type: 'status', status: { ...failed, ...(bootstrapMissing === undefined ? {} : { bootstrapMissing }) } })).toBe(true)
  })

  it.each([false, 'yes', 1, null])('refuses bootstrapMissing %j', (bootstrapMissing) => {
    expect(isFromHost({ type: 'status', status: { ...failed, bootstrapMissing } })).toBe(false)
  })
})

describe('isFromHost status, for a failure that is the person\'s servers\'', () => {
  const failed = { state: 'failed', reason: 'x', retryAt: 1 }

  it.each([undefined, true])('accepts ownServersFailed %j', (ownServersFailed) => {
    expect(isFromHost({ type: 'status', status: { ...failed, ...(ownServersFailed === undefined ? {} : { ownServersFailed }) } })).toBe(true)
  })

  it.each([false, 'yes', 1, null])('refuses ownServersFailed %j', (ownServersFailed) => {
    expect(isFromHost({ type: 'status', status: { ...failed, ownServersFailed } })).toBe(false)
  })
})

describe('isNameRecord, for a record an installed resolver said', () => {
  const said = (provenance: unknown): unknown => ({ type: 'contenthash', pointer: { kind: 'ipfs', cid: 'bafy' }, provenance })

  it('accepts the provenance of a resolver under its own name, proven or not as it said, and at a block that is a whole number', () => {
    for (const proof of [{ proven: false }, { proven: true }, { proven: true, block: 18_000_000 }]) expect(isNameRecord(said({ via: 'integration', provider: 'Fixture names', ...proof }))).toBe(true)
  })

  it.each<[string, unknown]>([
    ['with no word on proof', { via: 'integration', provider: 'Fixture names' }],
    ['with a word on proof that is not a boolean', { via: 'integration', provider: 'Fixture names', proven: 'true' }],
    ...[1.5, -1, '5', 2 ** 53].map((block): [string, unknown] => [`at a block that is no safe whole number (${String(block)})`, { via: 'integration', provider: 'Fixture names', proven: true, block }]),
    ['proven under the name of the light client', { via: 'integration', provider: 'Helios', proven: true }],
    ['under the name of the light client', { via: 'integration', provider: 'Helios', proven: false }],
    ['under a spaced name of the light client', { via: 'integration', provider: 'H e l i o s', proven: false }],
    ['with no name', { via: 'integration', proven: false }],
    ['with an empty name', { via: 'integration', provider: '', proven: false }],
    ['with a name too long to show', { via: 'integration', provider: 'x'.repeat(65), proven: false }],
    ['with a bidi override in the name', { via: 'integration', provider: 'Fixture\u202e names', proven: false }]
  ])('refuses a provenance %s', (_what, provenance) => {
    expect(isNameRecord(said(provenance))).toBe(false)
  })
})

describe('isNameRecord, for a record read from an Ethereum node', () => {
  const read = (answeredBy: unknown): unknown => ({ type: 'contenthash', pointer: { kind: 'ipfs', cid: 'bafy' }, provenance: { via: 'chain', block: 5, offchain: false, answeredBy } })

  it('accepts the light client under its own id and a node under its own name', () => {
    expect(isNameRecord(read({ id: 'helios', provider: 'Helios', proven: true }))).toBe(true)
    expect(isNameRecord(read({ id: 'n0123456789ab', provider: 'dRPC', proven: false }))).toBe(true)
  })

  it.each([
    ['the light client', 'Helios'],
    ['a spaced spelling of the light client', 'H e l i o s'],
    ['Orivon', 'Orivon']
  ])('refuses a node that does not prove its answers under the name of %s', (_what, provider) => {
    expect(isNameRecord(read({ id: 'n0123456789ab', provider, proven: false }))).toBe(false)
  })
})

describe('creditsUnknownResolver, for a site a host says an installed resolver answered', () => {
  const site = (provider: string): unknown => ({ host: 'site.fixturens', resolver: 'name-resolver', pointers: [{ step: 'contenthash', name: 'site.fixturens', pointer: { kind: 'ipfs', cid: 'bafy' }, provenance: { via: 'integration', provider, proven: false } }] })
  const known = new Set(['Fixture names'])

  it('lets a resolver on the list through, and a site no resolver was credited for', () => {
    expect(creditsUnknownResolver('mount', site('Fixture names'), known)).toBe(false)
    expect(creditsUnknownResolver('provenance', null, known)).toBe(false)
    expect(creditsUnknownResolver('mount', { host: 'a.eth', resolver: 'ens', pointers: [{ step: 'contenthash', provenance: { via: 'chain' } }] }, known)).toBe(false)
  })

  it.each(['mount', 'provenance'] as const)('refuses a %s credited to a name main did not give', (kind) => {
    expect(creditsUnknownResolver(kind, site('As Ledger said'), known)).toBe(true)
    expect(creditsUnknownResolver(kind, site('Fixture names'), new Set())).toBe(true)
  })
})

describe('isHostReplyValue, for a forget of kept Swarm chunks', () => {
  it('is a count of the rows deleted', () => {
    expect(isHostReplyValue('swarm-forget', { removed: 0 })).toBe(true)
    expect(isHostReplyValue('swarm-forget', { removed: 12 })).toBe(true)
    for (const bad of [{}, { removed: -1 }, { removed: 1.5 }, { removed: '3' }, null, 3, { ok: true }]) expect(isHostReplyValue('swarm-forget', bad), JSON.stringify(bad)).toBe(false)
  })
})

describe('isFromHost gnosis-status', () => {
  it.each([
    [{ state: 'off' }],
    [{ state: 'starting' }],
    [{ state: 'syncing', since: 5 }],
    [{ state: 'synced', block: 1, at: 2, clockLeadMs: -90_000 }],
    [{ state: 'failed', reason: 'no recent Gnosis Chain checkpoint could be fetched', retryAt: 9 }]
  ])('accepts the state %j', (status) => {
    expect(isFromHost({ type: 'gnosis-status', status })).toBe(true)
  })

  it.each([
    ['a state that is not one', { state: 'running' }],
    ['a synced state with no block', { state: 'synced', at: 2 }],
    ['a failure with no reason', { state: 'failed', retryAt: 9 }],
    ['a clock lead that is not a number', { state: 'synced', block: 1, at: 2, clockLeadMs: 'x' }],
    ['no state at all', null]
  ])('refuses %s', (_what, status) => {
    expect(isFromHost({ type: 'gnosis-status', status })).toBe(false)
  })
})

describe('isFromHost checkpoint-wanted', () => {
  const wanted = { type: 'checkpoint-wanted', id: 3, network: 'sepolia' }

  it.each(['sepolia', 'hoodi', 'gnosis'])('accepts a question for %s', (network) => {
    expect(isFromHost({ ...wanted, network })).toBe(true)
  })

  it.each([
    ['mainnet, whose client is never given a checkpoint this way', { network: 'mainnet' }],
    ['a network that is not one', { network: 'goerli' }],
    ['no network', { network: undefined }],
    ['an id that is not a count', { id: -1 }],
    ['an id that is not a number', { id: '3' }]
  ])('refuses %s', (_what, fields) => {
    expect(isFromHost({ ...wanted, ...fields })).toBe(false)
  })
})

describe('isFromHost, for a request the host hands the shell', () => {
  const request = { type: 'relay-request', id: 3, method: 'GET', url: 'https://kept.example/app.js', headers: [['range', 'bytes=0-1']] }

  it('accepts a request, an abort and an acknowledgement', () => {
    expect(isFromHost(request)).toBe(true)
    expect(isFromHost({ type: 'relay-abort', id: 3 })).toBe(true)
    expect(isFromHost({ type: 'relay-wrote', id: 3, bytes: 4096 })).toBe(true)
    expect(isFromHost({ type: 'shell-serves-applied', seq: 2 })).toBe(true)
  })

  it.each([
    ['an id that is not a count', { id: -1 }],
    ['an id that is fractional', { id: 1.5 }],
    ['a method that is not text', { method: 5 }],
    ['a method that is far too long', { method: 'G'.repeat(100) }],
    ['an address that is not text', { url: 7 }],
    ['an address far too long', { url: `https://kept.example/${'a'.repeat(20_000)}` }],
    ['headers that are not a list', { headers: 'range: bytes=0-1' }],
    ['a header that is not a pair', { headers: [['range']] }],
    ['a header value that is not text', { headers: [['range', 1]] }],
    ['a header far too long', { headers: [['x-big', 'a'.repeat(20_000)]] }],
    ['far too many headers', { headers: Array.from({ length: 300 }, (_, index) => [`x-${String(index)}`, 'a']) }]
  ])('refuses a request with %s', (_what, fields) => {
    expect(isFromHost({ ...request, ...fields })).toBe(false)
  })

  it('refuses an acknowledgement of bytes that are not a count', () => {
    expect(isFromHost({ type: 'relay-wrote', id: 3, bytes: -1 })).toBe(false)
    expect(isFromHost({ type: 'relay-wrote', id: 3 })).toBe(false)
    expect(isFromHost({ type: 'relay-abort' })).toBe(false)
    expect(isFromHost({ type: 'shell-serves-applied' })).toBe(false)
    expect(isFromHost({ type: 'shell-serves-applied', seq: -1 })).toBe(false)
    expect(isFromHost({ type: 'shell-serves-applied', seq: '2' })).toBe(false)
  })
})

describe('isFromHost, for a question about the addresses of a name', () => {
  it('accepts a name and a number', () => {
    expect(isFromHost({ type: 'address-lookup', id: 3, host: 'gateway.example' })).toBe(true)
  })

  it.each([
    ['an id that is not a count', { id: -1 }],
    ['an id that is missing', { id: undefined }],
    ['a host that is not text', { host: 5 }],
    ['an empty host', { host: '' }],
    ['a host longer than any name', { host: `${'a'.repeat(254)}` }]
  ])('refuses a question with %s', (_what, fields) => {
    expect(isFromHost({ type: 'address-lookup', id: 3, host: 'gateway.example', ...fields })).toBe(false)
  })
})
