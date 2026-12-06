// What the shell takes from the host about the scheme a name was found under and the source that held a page: the shape of each message, and the names it may carry.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { isFromHost } from '../host-messages.js'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'

// A `.eth` name is the browser's own while a name resolver of `.eth` is on the integration path.
beforeEach(() => { routeDomains('eth') })
afterEach(() => { routeNothing() })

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
    ['a held row an integration brought, named by its id in the order', { type: 'source-held', host: 'held.eth', row: 'https://reader.example#reader@web3', server: 'the integration web3:// on Ethereum', navigation: true }],
    ['a held http row, for a page load or a file', { ...held, row: 'http', navigation: false }],
    ['no server named', { type: 'source-held', host: 'server.eth', row: 'https', navigation: true }],
    ['a node named', { type: 'source-held', host: 'server.eth', row: 'https://fixture-node.example#ipfs', node: 'dRPC', navigation: true }],
    ['an installed resolver named', { type: 'source-held', host: 'server.eth', row: 'https://fixture-node.example#ipfs', node: 'Fixture names', resolver: true, navigation: true }],
    ['a resolver and the nodes its reads went through', { type: 'source-held', host: 'server.eth', row: 'https://fixture-node.example#ipfs', node: 'Fixture names', resolver: true, resolverRow: 'rabcdef012345', readThrough: ['nabcdef012345'], navigation: true }]
  ])('accepts %s', (_what, message) => {
    expect(isFromHost(message)).toBe(true)
  })

  it.each([
    ['a host that is not a name the host serves', { host: 'example.com' }],
    ['an address host', { host: 'bafy.bzz.orivon' }],
    ['a name spelled in capitals', { host: 'Server.eth' }],
    ['a host that is not a string', { host: 5 }],
    ['a row the table does not have', { row: 'elsewhere' }],
    ['a row of an installed integration that is not spelled as one is', { row: 'https://fixture-node.example' }],
    ['a row that is not a string', { row: 5 }],
    ['a row of an installed integration with a line break in it', { row: 'https://fixture-node.example\n[verifier] x#ipfs' }],
    ['a row of an installed integration with a terminal escape in it', { row: 'https://fixture-node.example\u001b[2J#ipfs' }],
    ['a row of an installed integration with a right-to-left override in it', { row: 'https://fixture\u202enode.example#ipfs' }],
    ['a server with a control character in it', { server: 'a\u202eb.example' }],
    ['a server that is empty', { server: '' }],
    ['a server longer than a host and port can be', { server: 'a'.repeat(300) }],
    ['a server that is not a string', { server: 5 }],
    ['no word on whether it was a page load', { navigation: undefined }],
    ['a page-load flag that is not a boolean', { navigation: 'yes' }],
    ['a resolver with no name', { resolver: true }],
    ['a resolver flag that is not true', { node: 'Fixture names', resolver: 'yes' }],
    ['a resolver flag of false', { node: 'Fixture names', resolver: false }],
    ['a resolver row with no resolver', { resolverRow: 'rabcdef012345' }],
    ['a resolver row that is not a handle', { node: 'Fixture names', resolver: true, resolverRow: 'https://x.example#x' }],
    ['nodes with no resolver', { readThrough: ['nabcdef012345'] }],
    ['nodes that are not handles', { node: 'Fixture names', resolver: true, readThrough: ['Chain node'] }]
  ])('refuses %s', (_what, fields) => {
    expect(isFromHost({ ...held, ...fields })).toBe(false)
  })
})
